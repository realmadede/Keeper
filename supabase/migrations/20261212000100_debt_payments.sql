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
