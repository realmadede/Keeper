-- Household Activity Log ("Who Changed What") for Keeper
-- Run in Keeper's Supabase project (sccjanowsmwbgsxszcpx).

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
