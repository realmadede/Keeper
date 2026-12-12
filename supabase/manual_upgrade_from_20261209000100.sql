-- Manual Supabase SQL Editor bundle.
-- Target baseline: migrations through 20261209000100.
-- Includes funding_source, debt payments + app_config 1.5.7, and secure financial records.
-- Do not add this file to the Supabase CLI migration history; the source migrations remain in supabase/migrations/.
begin;

-- Source: 20261209000200_add_transaction_funding_source.sql
-- Single-entry funding source for household expenses.
-- 'pool': deducted from Cash on hand (default, preserves all legacy records).
-- 'own_pocket': paid by a roommate out of pocket and credited toward their weekly share,
--               leaving physical Cash on hand unchanged without creating a second row.

alter table public.transactions
  add column if not exists funding_source text not null default 'pool'
    check (funding_source in ('pool', 'own_pocket'));

-- Source: 20261212000100_debt_payments.sql
-- Pairwise partial debt payments ("Who owes whom" partial paybacks)

create table if not exists public.debt_payments (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  from_user_id uuid not null references public.profiles(id) on delete cascade,
  to_user_id uuid not null references public.profiles(id) on delete cascade,
  amount integer not null check (amount > 0),
  note text,
  recorded_by uuid not null references public.profiles(id) on delete cascade,
  settled_at timestamptz,
  created_at timestamptz not null default now(),
  constraint debt_payments_distinct_users check (from_user_id <> to_user_id)
);

create index if not exists idx_debt_payments_household_created
  on public.debt_payments (household_id, created_at desc);

alter table public.debt_payments enable row level security;

revoke update on public.debt_payments from authenticated;
grant update (settled_at) on public.debt_payments to authenticated;

drop policy if exists "Members can view household debt payments" on public.debt_payments;
create policy "Members can view household debt payments"
  on public.debt_payments
  for select
  to authenticated
  using (public.is_household_member(household_id));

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
  );

drop policy if exists "Creditor can mark debt payments settled" on public.debt_payments;
create policy "Creditor can mark debt payments settled"
  on public.debt_payments
  for update
  to authenticated
  using (
    public.is_household_member(household_id)
    and to_user_id = (select auth.uid())
  )
  with check (
    public.is_household_member(household_id)
    and to_user_id = (select auth.uid())
  );

do $$
begin
  alter publication supabase_realtime add table public.debt_payments;
exception when duplicate_object then
  null;
end $$;

insert into public.app_config (
  id,
  min_app_version,
  update_message,
  download_url,
  updated_at
)
values (
  1,
  '1.5.7',
  'Keeper 1.5.7 adds partial debt payments. Update to continue using Keeper.',
  'https://github.com/realmadede/Keeper/releases/latest/download/Keeper.apk',
  now()
)
on conflict (id) do update
set min_app_version = excluded.min_app_version,
    update_message = excluded.update_message,
    download_url = excluded.download_url,
    updated_at = excluded.updated_at;

-- Source: 20261212000200_secure_financial_records.sql
-- Protect active single-payer debt records and derive statement receipts from live ledger rows.

create or replace function private.guard_debt_authorization_changes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_payer uuid;
  v_has_active_debt boolean := false;
  v_sensitive_changed boolean := false;
  v_debt_fully_settled boolean := false;
  v_new_bill_period boolean := false;
begin
  if v_uid is null then
    return new;
  end if;

  if old.household_id is distinct from new.household_id then
    raise exception 'A financial record cannot be moved to another household.';
  end if;

  if tg_table_name = 'household_needs' then
    v_has_active_debt :=
      coalesce(old.is_bought, false)
      and coalesce(old.paid_mode, 'all') = 'single';
    v_payer := old.paid_by;
    v_sensitive_changed :=
      old.is_bought is distinct from new.is_bought
      or old.paid_mode is distinct from new.paid_mode
      or old.paid_by is distinct from new.paid_by
      or old.actual_amount is distinct from new.actual_amount
      or old.pool_amount_used is distinct from new.pool_amount_used;
  elsif tg_table_name = 'recurring_bills' then
    v_has_active_debt :=
      old.last_paid_month is not null
      and coalesce(old.paid_mode, 'all') = 'single';
    v_new_bill_period :=
      old.last_paid_month is not null
      and new.last_paid_month > old.last_paid_month;
    v_payer := old.paid_by;
    v_sensitive_changed :=
      old.last_paid_month is distinct from new.last_paid_month
      or old.paid_mode is distinct from new.paid_mode
      or old.paid_by is distinct from new.paid_by
      or old.amount is distinct from new.amount
      or old.pool_amount_used is distinct from new.pool_amount_used;
  end if;

  if v_has_active_debt and v_sensitive_changed then
    v_debt_fully_settled :=
      v_payer is not null
      and not exists (
        select 1
        from public.household_members hm
        where hm.household_id = old.household_id
          and hm.user_id <> v_payer
          and not (hm.user_id = any(coalesce(old.settled_by, '{}'::uuid[])))
      );

    if v_uid is distinct from v_payer
       and not public.is_household_admin(old.household_id)
       and not (v_new_bill_period and v_debt_fully_settled) then
      raise exception 'Only the payer or a household admin can change an active single-payer debt.';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function private.guard_debt_authorization_changes() from public, anon, authenticated;

drop trigger if exists trg_guard_need_debt_authorization on public.household_needs;
create trigger trg_guard_need_debt_authorization
  before update on public.household_needs
  for each row execute function private.guard_debt_authorization_changes();

drop trigger if exists trg_guard_bill_debt_authorization on public.recurring_bills;
create trigger trg_guard_bill_debt_authorization
  before update on public.recurring_bills
  for each row execute function private.guard_debt_authorization_changes();

alter table public.statement_verifications
  add column if not exists server_verified_at timestamptz;

drop policy if exists "statement_verifications_insert_members" on public.statement_verifications;
revoke insert on public.statement_verifications from public, anon, authenticated;

create or replace function private.statement_content_hash(
  target_household_id uuid,
  target_transaction_ids text[]
)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  with selected as (
    select
      tx.id::text as id,
      tx.transaction_date::text as transaction_date,
      tx.type,
      tx.category,
      tx.amount::text as amount,
      btrim(tx.description) as description,
      coalesce(tx.paid_by, tx.recorded_by)::text as payer,
      coalesce(
        to_char(tx.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
        ''
      ) as updated_at
    from public.transactions tx
    where tx.household_id = target_household_id
      and tx.id::text = any(coalesce(target_transaction_ids, array[]::text[]))
  )
  select pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'version', 'keeper-statement-v1',
          'household_id', target_household_id::text,
          'transactions', coalesce(
            pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_array(
                id,
                transaction_date,
                type,
                category,
                amount,
                description,
                payer,
                updated_at
              )
              order by id
            ),
            '[]'::jsonb
          )
        )::text,
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  )
  from selected;
$$;

revoke all on function private.statement_content_hash(uuid, text[]) from public, anon, authenticated;

create or replace function public.create_statement_verification(
  p_household_id uuid,
  p_code text,
  p_transaction_ids text[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_name text;
  v_entry_count integer;
  v_total_contributed bigint;
  v_total_spent bigint;
  v_transaction_ids text[];
  v_content_hash text;
begin
  if v_uid is null then
    raise exception 'Not authenticated.' using errcode = '42501';
  end if;
  if not public.is_household_member(p_household_id) then
    raise exception 'You are not a member of this household.' using errcode = '42501';
  end if;
  if p_code !~ '^KPR-[A-Z0-9]{4}-[A-Z0-9]{4}$' then
    raise exception 'Invalid statement code.';
  end if;
  if coalesce(cardinality(p_transaction_ids), 0) = 0 then
    raise exception 'A statement must include at least one ledger entry.';
  end if;

  perform tx.id
  from public.transactions tx
  where tx.household_id = p_household_id
    and tx.id::text = any(p_transaction_ids)
  for share;

  select
    count(*)::integer,
    coalesce(
      sum(
        case
          when tx.type = 'contribution'
            or (tx.type = 'expense' and tx.funding_source = 'own_pocket')
          then tx.amount
          else 0
        end
      ),
      0
    )::bigint,
    coalesce(sum(case when tx.type <> 'contribution' then tx.amount else 0 end), 0)::bigint,
    array_agg(tx.id::text order by tx.id::text)
  into v_entry_count, v_total_contributed, v_total_spent, v_transaction_ids
  from public.transactions tx
  where tx.household_id = p_household_id
    and tx.id::text = any(p_transaction_ids);

  if v_entry_count <> cardinality(p_transaction_ids) then
    raise exception 'The statement contains entries that are missing, duplicated, or outside this household.';
  end if;

  select p.full_name
  into v_name
  from public.profiles p
  where p.id = v_uid;

  if v_name is null then
    raise exception 'The current profile is unavailable.';
  end if;

  v_content_hash := private.statement_content_hash(p_household_id, v_transaction_ids);

  insert into public.statement_verifications (
    code,
    household_id,
    generated_by,
    generated_by_name,
    filter_label,
    entry_count,
    total_contributed,
    total_spent,
    net_balance,
    content_hash,
    transaction_ids,
    server_verified_at
  )
  values (
    p_code,
    p_household_id,
    v_uid,
    v_name,
    'Selected ledger entries',
    v_entry_count,
    v_total_contributed,
    v_total_spent,
    v_total_contributed - v_total_spent,
    v_content_hash,
    v_transaction_ids,
    now()
  );

  return jsonb_build_object(
    'code', p_code,
    'content_hash', v_content_hash,
    'filter_label', 'Selected ledger entries'
  );
end;
$$;

revoke all on function public.create_statement_verification(uuid, text, text[]) from public, anon, authenticated;
grant execute on function public.create_statement_verification(uuid, text, text[]) to authenticated;

create or replace function public.verify_statement_verification(
  p_household_id uuid,
  p_code text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_transaction_ids text[];
  v_content_hash text;
  v_server_verified_at timestamptz;
begin
  if not public.is_household_member(p_household_id) then
    raise exception 'You are not a member of this household.' using errcode = '42501';
  end if;

  select sv.transaction_ids, sv.content_hash, sv.server_verified_at
  into v_transaction_ids, v_content_hash, v_server_verified_at
  from public.statement_verifications sv
  where sv.household_id = p_household_id
    and sv.code = p_code;

  if not found then
    return 'not_found';
  end if;
  if v_server_verified_at is null then
    return 'untrusted';
  end if;

  return case
    when private.statement_content_hash(p_household_id, v_transaction_ids) = v_content_hash
      then 'matches'
    else 'changed'
  end;
end;
$$;

revoke all on function public.verify_statement_verification(uuid, text) from public, anon, authenticated;
grant execute on function public.verify_statement_verification(uuid, text) to authenticated;

commit;
