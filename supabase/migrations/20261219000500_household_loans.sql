create table if not exists public.household_loans (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  source text not null check (source in ('pool', 'member')),
  borrower_user_id uuid not null references public.profiles(id) on delete cascade,
  lender_user_id uuid references public.profiles(id) on delete cascade,
  amount bigint not null check (amount between 1 and 10000000000),
  purpose text not null check (char_length(btrim(purpose)) between 1 and 200),
  status text not null default 'pending'
    check (status in ('pending', 'active', 'rejected', 'settled')),
  decided_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint household_loans_distinct_users check (
    lender_user_id is null or lender_user_id <> borrower_user_id
  ),
  constraint household_loans_source_lender_check check (
    (source = 'pool' and lender_user_id is null)
    or (source = 'member' and lender_user_id is not null)
  )
);

create index if not exists household_loans_household_created_idx
  on public.household_loans (household_id, created_at desc);
create index if not exists household_loans_borrower_status_idx
  on public.household_loans (borrower_user_id, status);

create table if not exists public.household_loan_repayments (
  id uuid primary key default gen_random_uuid(),
  loan_id uuid not null references public.household_loans(id) on delete cascade,
  amount bigint not null check (amount between 1 and 10000000000),
  note text check (note is null or char_length(btrim(note)) <= 200),
  status text not null default 'pending'
    check (status in ('pending', 'confirmed', 'rejected', 'cancelled')),
  recorded_by uuid not null references public.profiles(id) on delete cascade,
  confirmed_by uuid references public.profiles(id) on delete set null,
  decided_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists household_loan_repayments_loan_created_idx
  on public.household_loan_repayments (loan_id, created_at desc);

alter table public.household_loans enable row level security;
alter table public.household_loan_repayments enable row level security;

revoke all on public.household_loans from public, anon, authenticated;
revoke all on public.household_loan_repayments from public, anon, authenticated;
grant select on public.household_loans, public.household_loan_repayments to authenticated;

drop policy if exists "Household members can view loans" on public.household_loans;
create policy "Household members can view loans"
  on public.household_loans
  for select
  to authenticated
  using (
    public.is_household_member(household_id)
    and (
      source = 'pool'
      or borrower_user_id = (select auth.uid())
      or lender_user_id = (select auth.uid())
    )
  );

drop policy if exists "Household members can view loan repayments"
  on public.household_loan_repayments;
create policy "Household members can view loan repayments"
  on public.household_loan_repayments
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.household_loans loan
      where loan.id = household_loan_repayments.loan_id
        and public.is_household_member(loan.household_id)
        and (
          loan.source = 'pool'
          or loan.borrower_user_id = (select auth.uid())
          or loan.lender_user_id = (select auth.uid())
        )
    )
  );

create or replace function public.request_household_loan(
  p_household_id uuid,
  p_source text,
  p_lender_user_id uuid,
  p_amount bigint,
  p_purpose text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_loan_id uuid;
begin
  if v_uid is null or not public.is_household_member(p_household_id) then
    raise exception 'You are not a member of this household.' using errcode = '42501';
  end if;
  if p_amount < 1 or p_amount > 10000000000 then
    raise exception 'Enter a valid loan amount.';
  end if;
  if char_length(btrim(coalesce(p_purpose, ''))) not between 1 and 200 then
    raise exception 'Enter a reason of 1 to 200 characters.';
  end if;
  if p_source = 'pool' then
    if p_lender_user_id is not null then
      raise exception 'A pool loan cannot name an individual lender.';
    end if;
  elsif p_source = 'member' then
    if p_lender_user_id is null or p_lender_user_id = v_uid
      or not exists (
        select 1 from public.household_members hm
        where hm.household_id = p_household_id
          and hm.user_id = p_lender_user_id
      ) then
      raise exception 'Choose another member of this household as the lender.';
    end if;
  else
    raise exception 'Choose the household pool or a household member.';
  end if;

  insert into public.household_loans (
    household_id, source, borrower_user_id, lender_user_id, amount, purpose
  )
  values (
    p_household_id, p_source, v_uid, p_lender_user_id, p_amount, btrim(p_purpose)
  )
  returning id into v_loan_id;

  return v_loan_id;
end;
$$;

create or replace function public.decide_household_loan(
  p_loan_id uuid,
  p_approve boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_household_id uuid;
  v_loan public.household_loans%rowtype;
  v_cash bigint;
  v_outstanding_pool_loans bigint;
begin
  select loan.household_id into v_household_id
  from public.household_loans loan
  where loan.id = p_loan_id;
  if not found then
    raise exception 'Loan request not found.';
  end if;

  perform 1 from public.households h
  where h.id = v_household_id
  for update;

  select * into v_loan
  from public.household_loans loan
  where loan.id = p_loan_id
  for update;
  if v_loan.status <> 'pending' then
    raise exception 'This loan request has already been decided.';
  end if;
  if v_loan.source = 'pool' then
    if not public.is_household_admin(v_household_id) then
      raise exception 'Only a household admin can decide a pool loan.' using errcode = '42501';
    end if;
  elsif v_loan.lender_user_id is distinct from v_uid then
    raise exception 'Only the requested lender can decide this loan.' using errcode = '42501';
  end if;

  if p_approve and v_loan.source = 'pool' then
    select coalesce(sum(
      case
        when tx.type = 'contribution' then tx.amount
        when tx.type = 'expense' and coalesce(tx.funding_source, 'pool') <> 'own_pocket'
          then -tx.amount
        else 0
      end
    ), 0)::bigint
    into v_cash
    from public.transactions tx
    where tx.household_id = v_household_id;

    select coalesce(sum(loan.amount - coalesce(paid.amount, 0)), 0)::bigint
    into v_outstanding_pool_loans
    from public.household_loans loan
    left join lateral (
      select sum(repayment.amount)::bigint as amount
      from public.household_loan_repayments repayment
      where repayment.loan_id = loan.id
        and repayment.status = 'confirmed'
    ) paid on true
    where loan.household_id = v_household_id
      and loan.source = 'pool'
      and loan.status = 'active';

    if v_cash - v_outstanding_pool_loans < v_loan.amount then
      raise exception 'The household pool does not have enough available cash.';
    end if;
  end if;

  update public.household_loans
  set status = case when p_approve then 'active' else 'rejected' end,
      decided_by = v_uid,
      updated_at = now()
  where id = p_loan_id;
end;
$$;

create or replace function public.request_household_loan_repayment(
  p_loan_id uuid,
  p_amount bigint,
  p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_loan public.household_loans%rowtype;
  v_paid bigint;
  v_pending bigint;
  v_repayment_id uuid;
begin
  select * into v_loan
  from public.household_loans loan
  where loan.id = p_loan_id
  for update;
  if not found then
    raise exception 'Loan not found.';
  end if;
  if v_loan.borrower_user_id <> v_uid then
    raise exception 'Only the borrower can record a repayment.' using errcode = '42501';
  end if;
  if v_loan.status <> 'active' then
    raise exception 'This loan is not open for repayment.';
  end if;
  if p_amount < 1 or p_amount > 10000000000
    or char_length(btrim(coalesce(p_note, ''))) > 200 then
    raise exception 'Enter a valid amount and optional note.';
  end if;

  select
    coalesce(sum(repayment.amount) filter (where repayment.status = 'confirmed'), 0)::bigint,
    coalesce(sum(repayment.amount) filter (where repayment.status = 'pending'), 0)::bigint
  into v_paid, v_pending
  from public.household_loan_repayments repayment
  where repayment.loan_id = p_loan_id;

  if p_amount > v_loan.amount - v_paid - v_pending then
    raise exception 'This amount is more than the remaining amount available to repay.';
  end if;

  insert into public.household_loan_repayments (
    loan_id, amount, note, recorded_by
  )
  values (
    p_loan_id, p_amount, nullif(btrim(coalesce(p_note, '')), ''), v_uid
  )
  returning id into v_repayment_id;

  return v_repayment_id;
end;
$$;

create or replace function public.decide_household_loan_repayment(
  p_repayment_id uuid,
  p_confirm boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_loan_id uuid;
  v_loan public.household_loans%rowtype;
  v_repayment public.household_loan_repayments%rowtype;
  v_paid bigint;
begin
  select repayment.loan_id into v_loan_id
  from public.household_loan_repayments repayment
  where repayment.id = p_repayment_id;
  if not found then
    raise exception 'Repayment not found.';
  end if;

  select * into v_loan
  from public.household_loans loan
  where loan.id = v_loan_id
  for update;
  select * into v_repayment
  from public.household_loan_repayments repayment
  where repayment.id = p_repayment_id
  for update;
  if v_repayment.status <> 'pending' then
    raise exception 'This repayment has already been decided.';
  end if;
  if v_loan.source = 'pool' then
    if not public.is_household_admin(v_loan.household_id) then
      raise exception 'Only a household admin can confirm a pool repayment.' using errcode = '42501';
    end if;
  elsif v_loan.lender_user_id is distinct from v_uid then
    raise exception 'Only the lender can confirm this repayment.' using errcode = '42501';
  end if;

  update public.household_loan_repayments
  set status = case when p_confirm then 'confirmed' else 'rejected' end,
      confirmed_by = case when p_confirm then v_uid else null end,
      decided_by = v_uid,
      updated_at = now()
  where id = p_repayment_id;

  if p_confirm then
    select coalesce(sum(repayment.amount), 0)::bigint into v_paid
    from public.household_loan_repayments repayment
    where repayment.loan_id = v_loan_id
      and repayment.status = 'confirmed';
    if v_paid >= v_loan.amount then
      update public.household_loans
      set status = 'settled', updated_at = now()
      where id = v_loan_id;
    end if;
  end if;
end;
$$;

create or replace function public.cancel_household_loan_repayment(
  p_repayment_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_loan_id uuid;
begin
  select repayment.loan_id into v_loan_id
  from public.household_loan_repayments repayment
  where repayment.id = p_repayment_id;
  if not found then
    raise exception 'Repayment not found.';
  end if;

  perform 1 from public.household_loans loan
  where loan.id = v_loan_id
  for update;
  update public.household_loan_repayments
  set status = 'cancelled', decided_by = v_uid, updated_at = now()
  where id = p_repayment_id
    and recorded_by = v_uid
    and status = 'pending';
  if not found then
    raise exception 'Only the borrower can cancel a pending repayment.';
  end if;
end;
$$;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to postgres, service_role;

create or replace function private.dispatch_household_loan_push()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
  v_actor_id uuid;
  v_household_id uuid;
  v_recipient_ids uuid[];
  v_record jsonb;
  v_source text;
  v_borrower_id uuid;
  v_lender_id uuid;
  v_loan_amount bigint;
  v_purpose text;
begin
  if tg_table_name = 'household_loans' then
    v_household_id := new.household_id;
    if tg_op = 'INSERT' then
      v_actor_id := new.borrower_user_id;
      if new.source = 'pool' then
        select coalesce(array_agg(hm.user_id), array[]::uuid[])
        into v_recipient_ids
        from public.household_members hm
        where hm.household_id = new.household_id and hm.role = 'admin';
      else
        v_recipient_ids := array[new.lender_user_id];
      end if;
    elsif old.status is distinct from new.status then
      v_actor_id := new.decided_by;
      v_recipient_ids := array[new.borrower_user_id];
    else
      return new;
    end if;
    v_record := to_jsonb(new);
  elsif tg_table_name = 'household_loan_repayments' then
    select loan.household_id, loan.source, loan.borrower_user_id, loan.lender_user_id,
      loan.amount, loan.purpose
    into v_household_id, v_source, v_borrower_id, v_lender_id, v_loan_amount, v_purpose
    from public.household_loans loan
    where loan.id = new.loan_id;
    if not found then
      return new;
    end if;

    if tg_op = 'INSERT' then
      v_actor_id := new.recorded_by;
      if v_source = 'pool' then
        select coalesce(array_agg(hm.user_id), array[]::uuid[])
        into v_recipient_ids
        from public.household_members hm
        where hm.household_id = v_household_id and hm.role = 'admin';
      else
        v_recipient_ids := array[v_lender_id];
      end if;
    elsif old.status is distinct from new.status then
      v_actor_id := new.decided_by;
      if new.status = 'cancelled' then
        if v_source = 'pool' then
          select coalesce(array_agg(hm.user_id), array[]::uuid[])
          into v_recipient_ids
          from public.household_members hm
          where hm.household_id = v_household_id and hm.role = 'admin';
        else
          v_recipient_ids := array[v_lender_id];
        end if;
      else
        v_recipient_ids := array[v_borrower_id];
      end if;
    else
      return new;
    end if;

    v_record := to_jsonb(new) || jsonb_build_object(
      'household_id', v_household_id,
      'source', v_source,
      'borrower_user_id', v_borrower_id,
      'lender_user_id', v_lender_id,
      'loan_amount', v_loan_amount,
      'purpose', v_purpose
    );
  else
    return new;
  end if;

  if coalesce(cardinality(v_recipient_ids), 0) = 0 then
    return new;
  end if;

  select config.project_url, config.hook_secret
  into v_url, v_secret
  from public.push_dispatch_config config
  where config.id = 1;
  if v_url is null or v_secret is null then
    return new;
  end if;

  begin
    perform net.http_post(
      url := v_url || '/functions/v1/send-household-push',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-keeper-push-secret', v_secret
      ),
      body := jsonb_build_object(
        'table', tg_table_name,
        'event', tg_op,
        'actor_id', v_actor_id,
        'recipient_ids', to_jsonb(v_recipient_ids),
        'record', v_record,
        'old_record', case when tg_op = 'UPDATE' then to_jsonb(old) else null end
      )
    );
  exception when others then
    null;
  end;
  return new;
end;
$$;

revoke all on function private.dispatch_household_loan_push() from public, anon, authenticated;

drop trigger if exists trg_push_household_loans on public.household_loans;
create trigger trg_push_household_loans
  after insert or update on public.household_loans
  for each row execute function private.dispatch_household_loan_push();

drop trigger if exists trg_push_household_loan_repayments on public.household_loan_repayments;
create trigger trg_push_household_loan_repayments
  after insert or update on public.household_loan_repayments
  for each row execute function private.dispatch_household_loan_push();

revoke all on function public.request_household_loan(uuid, text, uuid, bigint, text)
  from public, anon, authenticated;
revoke all on function public.decide_household_loan(uuid, boolean)
  from public, anon, authenticated;
revoke all on function public.request_household_loan_repayment(uuid, bigint, text)
  from public, anon, authenticated;
revoke all on function public.decide_household_loan_repayment(uuid, boolean)
  from public, anon, authenticated;
revoke all on function public.cancel_household_loan_repayment(uuid)
  from public, anon, authenticated;

grant execute on function public.request_household_loan(uuid, text, uuid, bigint, text)
  to authenticated;
grant execute on function public.decide_household_loan(uuid, boolean)
  to authenticated;
grant execute on function public.request_household_loan_repayment(uuid, bigint, text)
  to authenticated;
grant execute on function public.decide_household_loan_repayment(uuid, boolean)
  to authenticated;
grant execute on function public.cancel_household_loan_repayment(uuid)
  to authenticated;

do $$
begin
  alter publication supabase_realtime add table public.household_loans;
exception when duplicate_object then
  null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.household_loan_repayments;
exception when duplicate_object then
  null;
end $$;
