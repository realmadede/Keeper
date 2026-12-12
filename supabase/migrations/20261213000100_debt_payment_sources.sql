alter table public.debt_payments
  add column if not exists bill_id uuid references public.recurring_bills(id) on delete cascade,
  add column if not exists need_id uuid references public.household_needs(id) on delete cascade,
  add column if not exists source_date date;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.debt_payments'::regclass
      and conname = 'debt_payments_one_source_check'
  ) then
    alter table public.debt_payments
      add constraint debt_payments_one_source_check
      check (bill_id is null or need_id is null);
  end if;
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.debt_payments'::regclass
      and conname = 'debt_payments_source_date_check'
  ) then
    alter table public.debt_payments
      add constraint debt_payments_source_date_check
      check ((bill_id is null and need_id is null) or source_date is not null);
  end if;
end;
$$;

create index if not exists idx_debt_payments_household_bill
  on public.debt_payments (household_id, bill_id)
  where bill_id is not null;

create index if not exists idx_debt_payments_household_need
  on public.debt_payments (household_id, need_id)
  where need_id is not null;

drop policy if exists "Creditor can record debt payment" on public.debt_payments;
create policy "Creditor can record debt payment"
  on public.debt_payments
  for insert
  to authenticated
  with check (
    public.is_household_member(household_id)
    and to_user_id = (select auth.uid())
    and recorded_by = (select auth.uid())
    and from_user_id <> to_user_id
    and amount > 0
    and exists (
      select 1
      from public.household_members hm
      where hm.household_id = debt_payments.household_id
        and hm.user_id = debt_payments.from_user_id
    )
    and (
      (bill_id is null and need_id is null)
      or (
        bill_id is not null
        and exists (
          select 1
          from public.recurring_bills b
          where b.id = debt_payments.bill_id
            and b.household_id = debt_payments.household_id
            and b.paid_mode = 'single'
            and b.paid_by = debt_payments.to_user_id
            and debt_payments.source_date = to_date(b.last_paid_month || '-01', 'YYYY-MM-DD')
            and not (debt_payments.from_user_id = any(coalesce(b.settled_by, '{}'::uuid[])))
        )
      )
      or (
        need_id is not null
        and exists (
          select 1
          from public.household_needs n
          where n.id = debt_payments.need_id
            and n.household_id = debt_payments.household_id
            and n.is_bought
            and n.paid_mode = 'single'
            and n.paid_by = debt_payments.to_user_id
            and debt_payments.source_date = coalesce(n.bought_at::date, n.created_at::date)
            and not (debt_payments.from_user_id = any(coalesce(n.settled_by, '{}'::uuid[])))
        )
      )
    )
  );

create temporary table debt_payment_source_backfill_targets (
  household_id uuid not null,
  from_user_id uuid not null,
  to_user_id uuid not null,
  source_kind text not null,
  source_id uuid not null,
  source_date date not null,
  remaining integer not null,
  sort_at timestamptz not null,
  primary key (household_id, from_user_id, to_user_id, source_kind, source_id)
);

insert into debt_payment_source_backfill_targets (
  household_id,
  from_user_id,
  to_user_id,
  source_kind,
  source_id,
  source_date,
  remaining,
  sort_at
)
select
  b.household_id,
  hm.user_id,
  b.paid_by,
  'bill',
  b.id,
  to_date(b.last_paid_month || '-01', 'YYYY-MM-DD'),
  round(
    greatest(
      0,
      b.amount - least(b.amount, greatest(coalesce(b.pool_amount_used, 0), 0))
    )::numeric / member_count.total
  )::integer,
  to_date(b.last_paid_month || '-01', 'YYYY-MM-DD')::timestamptz
from public.recurring_bills b
join public.household_members hm on hm.household_id = b.household_id
cross join lateral (
  select count(*)::numeric as total
  from public.household_members
  where household_id = b.household_id
) member_count
where b.last_paid_month is not null
  and b.paid_mode = 'single'
  and b.paid_by is not null
  and hm.user_id <> b.paid_by
  and not (hm.user_id = any(coalesce(b.settled_by, '{}'::uuid[])))
  and member_count.total > 0
  and round(
    greatest(
      0,
      b.amount - least(b.amount, greatest(coalesce(b.pool_amount_used, 0), 0))
    )::numeric / member_count.total
  ) > 0;

insert into debt_payment_source_backfill_targets (
  household_id,
  from_user_id,
  to_user_id,
  source_kind,
  source_id,
  source_date,
  remaining,
  sort_at
)
select
  n.household_id,
  hm.user_id,
  n.paid_by,
  'need',
  n.id,
  coalesce(n.bought_at::date, n.created_at::date),
  round(
    greatest(
      0,
      coalesce(n.actual_amount, n.estimated_amount, 0)
        - least(
          coalesce(n.actual_amount, n.estimated_amount, 0),
          greatest(coalesce(n.pool_amount_used, 0), 0)
        )
    )::numeric / member_count.total
  )::integer,
  coalesce(n.bought_at, n.created_at)
from public.household_needs n
join public.household_members hm on hm.household_id = n.household_id
cross join lateral (
  select count(*)::numeric as total
  from public.household_members
  where household_id = n.household_id
) member_count
where n.is_bought
  and n.paid_mode = 'single'
  and n.paid_by is not null
  and hm.user_id <> n.paid_by
  and not (hm.user_id = any(coalesce(n.settled_by, '{}'::uuid[])))
  and member_count.total > 0
  and round(
    greatest(
      0,
      coalesce(n.actual_amount, n.estimated_amount, 0)
        - least(
          coalesce(n.actual_amount, n.estimated_amount, 0),
          greatest(coalesce(n.pool_amount_used, 0), 0)
        )
    )::numeric / member_count.total
  ) > 0;

do $$
declare
  v_payment record;
  v_target record;
  v_remaining integer;
  v_applied integer;
  v_first_allocation boolean;
begin
  for v_payment in
    select *
    from public.debt_payments
    where settled_at is null
      and bill_id is null
      and need_id is null
    order by created_at, id
  loop
    v_remaining := v_payment.amount;
    v_first_allocation := true;

    for v_target in
      select *
      from debt_payment_source_backfill_targets
      where household_id = v_payment.household_id
        and from_user_id = v_payment.from_user_id
        and to_user_id = v_payment.to_user_id
        and remaining > 0
      order by sort_at, source_kind, source_id
    loop
      exit when v_remaining <= 0;
      v_applied := least(v_remaining, v_target.remaining);

      if v_first_allocation then
        update public.debt_payments
        set amount = v_applied,
            bill_id = case when v_target.source_kind = 'bill' then v_target.source_id end,
            need_id = case when v_target.source_kind = 'need' then v_target.source_id end,
            source_date = v_target.source_date
        where id = v_payment.id;
        v_first_allocation := false;
      else
        insert into public.debt_payments (
          household_id,
          from_user_id,
          to_user_id,
          amount,
          bill_id,
          need_id,
          source_date,
          note,
          recorded_by,
          settled_at,
          created_at
        )
        values (
          v_payment.household_id,
          v_payment.from_user_id,
          v_payment.to_user_id,
          v_applied,
          case when v_target.source_kind = 'bill' then v_target.source_id end,
          case when v_target.source_kind = 'need' then v_target.source_id end,
          v_target.source_date,
          v_payment.note,
          v_payment.recorded_by,
          null,
          v_payment.created_at
        );
      end if;

      update debt_payment_source_backfill_targets
      set remaining = remaining - v_applied
      where household_id = v_target.household_id
        and from_user_id = v_target.from_user_id
        and to_user_id = v_target.to_user_id
        and source_kind = v_target.source_kind
        and source_id = v_target.source_id;

      v_remaining := v_remaining - v_applied;
    end loop;

    if not v_first_allocation and v_remaining > 0 then
      insert into public.debt_payments (
        household_id,
        from_user_id,
        to_user_id,
        amount,
        note,
        recorded_by,
        settled_at,
        created_at
      )
      values (
        v_payment.household_id,
        v_payment.from_user_id,
        v_payment.to_user_id,
        v_remaining,
        v_payment.note,
        v_payment.recorded_by,
        null,
        v_payment.created_at
      );
    end if;
  end loop;
end;
$$;

with completed_bill_debts as (
  select source_id as bill_id, array_agg(distinct from_user_id) as debtor_ids
  from debt_payment_source_backfill_targets
  where source_kind = 'bill' and remaining = 0
  group by source_id
)
update public.recurring_bills b
set settled_by = array(
  select distinct debtor_id
  from unnest(coalesce(b.settled_by, '{}'::uuid[]) || completed.debtor_ids) as debtors(debtor_id)
  order by debtor_id
)
from completed_bill_debts completed
where b.id = completed.bill_id;

with completed_need_debts as (
  select source_id as need_id, array_agg(distinct from_user_id) as debtor_ids
  from debt_payment_source_backfill_targets
  where source_kind = 'need' and remaining = 0
  group by source_id
)
update public.household_needs n
set settled_by = array(
  select distinct debtor_id
  from unnest(coalesce(n.settled_by, '{}'::uuid[]) || completed.debtor_ids) as debtors(debtor_id)
  order by debtor_id
)
from completed_need_debts completed
where n.id = completed.need_id;

update public.debt_payments p
set settled_at = now()
from debt_payment_source_backfill_targets target
where target.remaining = 0
  and p.settled_at is null
  and p.household_id = target.household_id
  and p.from_user_id = target.from_user_id
  and p.to_user_id = target.to_user_id
  and (
    (
      target.source_kind = 'bill'
      and p.bill_id = target.source_id
      and p.source_date = target.source_date
    )
    or (
      target.source_kind = 'need'
      and p.need_id = target.source_id
      and p.source_date = target.source_date
    )
  );

drop table debt_payment_source_backfill_targets;
