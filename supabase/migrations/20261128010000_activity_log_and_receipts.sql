-- Activity Log ("Who Changed What") + Private Receipt Storage for Keeper
-- Run in Keeper's Supabase project (sccjanowsmwbgsxszcpx).

-- 1. Household Activity Logs (immutable audit trail per household)
create table if not exists public.household_activity_logs (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  actor_name text not null,
  action text not null,
  entity_type text not null,
  summary text not null,
  details jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_household_activity_logs_house_created
  on public.household_activity_logs (household_id, created_at desc);

alter table public.household_activity_logs enable row level security;

drop policy if exists "Household members can view activity logs"
  on public.household_activity_logs;
create policy "Household members can view activity logs"
  on public.household_activity_logs
  for select
  using (
    exists (
      select 1
      from public.household_members hm
      where hm.household_id = household_activity_logs.household_id
        and hm.user_id = auth.uid()
    )
  );

drop policy if exists "Household members can insert activity logs"
  on public.household_activity_logs;
create policy "Household members can insert activity logs"
  on public.household_activity_logs
  for insert
  with check (
    actor_id = auth.uid()
    and exists (
      select 1
      from public.household_members hm
      where hm.household_id = household_activity_logs.household_id
        and hm.user_id = auth.uid()
    )
  );

-- 2. Receipt proof path on transactions
alter table public.transactions
  add column if not exists receipt_path text;

-- 3. Private Storage bucket for household receipt photos (household-locked RLS)
insert into storage.buckets (id, name, public)
values ('receipts', 'receipts', false)
on conflict (id) do update set public = false;

drop policy if exists "Household members can read receipts" on storage.objects;
create policy "Household members can read receipts"
  on storage.objects
  for select
  using (
    bucket_id = 'receipts'
    and exists (
      select 1
      from public.household_members hm
      where hm.household_id::text = (storage.foldername(name))[1]
        and hm.user_id = auth.uid()
    )
  );

drop policy if exists "Household members can upload receipts" on storage.objects;
create policy "Household members can upload receipts"
  on storage.objects
  for insert
  with check (
    bucket_id = 'receipts'
    and exists (
      select 1
      from public.household_members hm
      where hm.household_id::text = (storage.foldername(name))[1]
        and hm.user_id = auth.uid()
    )
  );

drop policy if exists "Household members can delete receipts" on storage.objects;
create policy "Household members can delete receipts"
  on storage.objects
  for delete
  using (
    bucket_id = 'receipts'
    and exists (
      select 1
      from public.household_members hm
      where hm.household_id::text = (storage.foldername(name))[1]
        and hm.user_id = auth.uid()
    )
  );
