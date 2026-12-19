-- Keeper — Final Hardened Supabase PostgreSQL Schema, RLS Policies, Triggers & Realtime
-- Safe to run once on a fresh Supabase project (and idempotent on upgrades) in SQL Editor.

create extension if not exists pgcrypto;

-- Helper: cryptographically random 8-character unambiguous invite code (32^8 ~ 1.1T combinations)
create or replace function public.generate_invite_code()
returns text
language plpgsql
volatile
set search_path = public, extensions
as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  raw_bytes bytea := gen_random_bytes(8);
  result text := '';
  i int;
begin
  for i in 0..7 loop
    result := result || substr(alphabet, (get_byte(raw_bytes, i) % length(alphabet)) + 1, 1);
  end loop;
  return result;
end;
$$;

-- 1. Profiles (automatically created on user signup)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null check (char_length(trim(full_name)) between 1 and 80),
  email text not null,
  avatar_color text not null default '#BFA377' check (avatar_color ~ '^#[0-9A-Fa-f]{6}$'),
  accepted_terms_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.profiles
  add column if not exists accepted_terms_at timestamptz;

-- 2. Households (one household, one shared weekly budget in TZS)
create table if not exists public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 80),
  currency text not null default 'TZS' check (currency = 'TZS'),
  weekly_budget_target bigint not null default 200000 check (weekly_budget_target between 0 and 10000000000),
  member_weekly_share bigint not null default 50000 check (member_weekly_share between 0 and 10000000000),
  invite_code text not null unique default public.generate_invite_code(),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.households
  alter column invite_code set default public.generate_invite_code();

-- 3. Household Members
create table if not exists public.household_members (
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'member' check (role in ('admin', 'member')),
  joined_at timestamptz not null default now(),
  primary key (household_id, user_id)
);

-- 4. Shared Transactions (contributions + household expenses)
create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  recorded_by uuid references public.profiles(id) on delete set null,
  paid_by uuid references public.profiles(id) on delete set null,
  type text not null check (type in ('contribution', 'expense')),
  amount bigint not null check (amount > 0 and amount <= 10000000000),
  category text not null check (
    category in (
      'contribution',
      'food',
      'electricity_water',
      'rent',
      'security_internet',
      'wifi_internet',
      'supplies',
      'transport'
    )
  ),
  description text not null check (char_length(trim(description)) between 1 and 200),
  transaction_date date not null default current_date,
  created_at timestamptz not null default now(),
  updated_at timestamptz
);

-- Safe additive columns if upgrading an existing database
alter table public.transactions
  add column if not exists paid_by uuid references public.profiles(id) on delete set null;
alter table public.transactions
  add column if not exists updated_at timestamptz;

create index if not exists idx_transactions_household_date
  on public.transactions (household_id, transaction_date desc, created_at desc);

create index if not exists idx_transactions_recorder_created
  on public.transactions (recorded_by, created_at desc);

-- 5. Internal rate-limit log for failed invite-code guesses (no direct client access)
create table if not exists public.invite_join_attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  attempted_at timestamptz not null default now()
);

create index if not exists idx_invite_attempts_user_time
  on public.invite_join_attempts (user_id, attempted_at desc);

-- 6. Shared Household Restock / Needs List
create table if not exists public.household_needs (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  added_by uuid references public.profiles(id) on delete set null,
  title text not null check (char_length(trim(title)) between 1 and 120),
  quantity text check (quantity is null or char_length(trim(quantity)) <= 40),
  estimated_amount bigint check (estimated_amount is null or (estimated_amount > 0 and estimated_amount <= 10000000000)),
  actual_amount bigint check (actual_amount is null or (actual_amount > 0 and actual_amount <= 10000000000)),
  paid_mode text not null default 'all' check (paid_mode in ('all', 'single')),
  paid_by uuid references public.profiles(id) on delete set null,
  settled_by uuid[] not null default '{}',
  pool_amount_used bigint not null default 0 check (pool_amount_used >= 0 and pool_amount_used <= 10000000000),
  category text not null default 'food' check (
    category in ('food', 'electricity_water', 'rent', 'security_internet', 'wifi_internet', 'supplies', 'transport')
  ),
  is_bought boolean not null default false,
  bought_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.household_needs
  add column if not exists quantity text check (quantity is null or char_length(trim(quantity)) <= 40);
alter table public.household_needs
  add column if not exists estimated_amount bigint check (estimated_amount is null or (estimated_amount > 0 and estimated_amount <= 10000000000));
alter table public.household_needs
  add column if not exists actual_amount bigint check (actual_amount is null or (actual_amount > 0 and actual_amount <= 10000000000));
alter table public.household_needs
  add column if not exists paid_mode text not null default 'all' check (paid_mode in ('all', 'single'));
alter table public.household_needs
  add column if not exists paid_by uuid references public.profiles(id) on delete set null;
alter table public.household_needs
  add column if not exists settled_by uuid[] not null default '{}';
alter table public.household_needs
  add column if not exists pool_amount_used bigint not null default 0 check (pool_amount_used >= 0 and pool_amount_used <= 10000000000);

create index if not exists idx_household_needs_household
  on public.household_needs (household_id, is_bought, created_at desc);

-- 7. Recurring Monthly Household Bills & Due-Date Reminders
create table if not exists public.recurring_bills (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  created_by uuid references public.profiles(id) on delete set null,
  title text not null check (char_length(trim(title)) between 1 and 80),
  amount bigint not null check (amount > 0 and amount <= 10000000000),
  category text not null check (
    category in ('food', 'electricity_water', 'rent', 'security_internet', 'wifi_internet', 'supplies', 'transport')
  ),
  due_day int not null check (due_day between 1 and 31),
  interval_months int not null default 1 check (interval_months between 1 and 60),
  last_paid_month text check (last_paid_month is null or last_paid_month ~ '^[0-9]{4}-[0-9]{2}$'),
  paid_mode text not null default 'all' check (paid_mode in ('all', 'single')),
  paid_by uuid references public.profiles(id) on delete set null,
  settled_by uuid[] not null default '{}',
  pool_amount_used bigint not null default 0 check (pool_amount_used >= 0 and pool_amount_used <= 10000000000),
  created_at timestamptz not null default now()
);

alter table public.recurring_bills
  add column if not exists interval_months int not null default 1 check (interval_months between 1 and 60);
alter table public.recurring_bills
  add column if not exists paid_mode text not null default 'all' check (paid_mode in ('all', 'single'));
alter table public.recurring_bills
  add column if not exists paid_by uuid references public.profiles(id) on delete set null;
alter table public.recurring_bills
  add column if not exists settled_by uuid[] not null default '{}';
alter table public.recurring_bills
  add column if not exists pool_amount_used bigint not null default 0 check (pool_amount_used >= 0 and pool_amount_used <= 10000000000);

create index if not exists idx_recurring_bills_household
  on public.recurring_bills (household_id, due_day asc);

-- 8. In-App Ratings, Bug Reports & Feature Requests
create table if not exists public.app_feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null default 'rating' check (kind in ('rating', 'bug', 'feature')),
  rating int check (rating is null or rating between 1 and 5),
  comment text not null default '' check (char_length(comment) <= 1000),
  platform text not null default 'web' check (char_length(platform) <= 32),
  app_version text not null default '1.0.0' check (char_length(app_version) <= 32),
  created_at timestamptz not null default now()
);

create index if not exists idx_app_feedback_user_created
  on public.app_feedback (user_id, created_at desc);

alter table public.app_feedback enable row level security;

drop policy if exists "Users can insert own feedback" on public.app_feedback;
create policy "Users can insert own feedback"
  on public.app_feedback
  for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can read own feedback" on public.app_feedback;
create policy "Users can read own feedback"
  on public.app_feedback
  for select
  using (auth.uid() = user_id);

-- 9. Remote Minimum App Version Gate
create table if not exists public.app_config (
  id int primary key default 1 check (id = 1),
  min_app_version text not null default '1.0.0',
  update_message text not null default 'A newer version of Keeper is required. Please download the latest update to continue.',
  download_url text not null default 'https://github.com/realmadede/Keeper/releases/latest/download/Keeper.apk',
  updated_at timestamptz not null default now()
);

insert into public.app_config (id, min_app_version)
values (1, '1.0.0')
on conflict (id) do nothing;

alter table public.app_config enable row level security;

drop policy if exists "Anyone can read app config" on public.app_config;
create policy "Anyone can read app config"
  on public.app_config
  for select
  using (true);

-- 10. Recurring Bill Payment History Log
create table if not exists public.bill_payments (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  bill_id uuid not null references public.recurring_bills(id) on delete cascade,
  bill_title text not null check (char_length(trim(bill_title)) between 1 and 80),
  amount bigint not null check (amount > 0 and amount <= 10000000000),
  pool_amount_used bigint not null default 0 check (pool_amount_used >= 0 and pool_amount_used <= 10000000000),
  paid_date date not null default current_date,
  paid_mode text not null default 'all' check (paid_mode in ('all', 'single')),
  paid_by uuid references public.profiles(id) on delete set null,
  recorded_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_bill_payments_household_date
  on public.bill_payments (household_id, paid_date desc, created_at desc);

alter table public.bill_payments enable row level security;

drop policy if exists "Members can view household bill payments" on public.bill_payments;
create policy "Members can view household bill payments"
  on public.bill_payments
  for select
  using (public.is_household_member(household_id));

drop policy if exists "Members can insert household bill payments" on public.bill_payments;
create policy "Members can insert household bill payments"
  on public.bill_payments
  for insert
  with check (public.is_household_member(household_id) and auth.uid() = recorded_by);

drop policy if exists "Members can delete household bill payments" on public.bill_payments;
create policy "Members can delete household bill payments"
  on public.bill_payments
  for delete
  using (public.is_household_member(household_id));

-- Auto-create profile when a new user signs up
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  colors text[] := array['#BFA377', '#3B82F6', '#10B981', '#F97316', '#8B5CF6', '#EC4899'];
  chosen_color text := colors[1 + floor(random() * array_length(colors, 1))::int];
  safe_name text := left(
    coalesce(
      nullif(trim(new.raw_user_meta_data->>'full_name'), ''),
      nullif(trim(new.raw_user_meta_data->>'name'), ''),
      split_part(new.email, '@', 1)
    ),
    80
  );
  terms_ts timestamptz := case
    when coalesce((new.raw_user_meta_data->>'accepted_terms')::boolean, false)
      or coalesce(new.raw_app_meta_data->>'provider', '') = 'google'
    then now()
    else null
  end;
begin
  insert into public.profiles (id, full_name, email, avatar_color, accepted_terms_at)
  values (new.id, safe_name, new.email, chosen_color, terms_ts)
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Integrity triggers: lock protected/audit columns and enforce DB write rate limit
create or replace function public.guard_profile_update()
returns trigger
language plpgsql
as $$
begin
  new.id := old.id;
  new.email := old.email;
  new.created_at := old.created_at;
  new.accepted_terms_at := old.accepted_terms_at;
  new.full_name := left(trim(new.full_name), 80);
  return new;
end;
$$;

drop trigger if exists trg_guard_profile_update on public.profiles;
create trigger trg_guard_profile_update
  before update on public.profiles
  for each row execute function public.guard_profile_update();

create or replace function public.guard_household_update()
returns trigger
language plpgsql
as $$
begin
  new.id := old.id;
  new.created_by := old.created_by;
  new.currency := old.currency;
  new.created_at := old.created_at;
  if coalesce(current_setting('keeper.allow_invite_rotation', true), '') <> 'true' then
    new.invite_code := old.invite_code;
  end if;
  if coalesce(current_setting('keeper.allow_household_rename', true), '') <> 'true' then
    new.name := old.name;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_household_update on public.households;
create trigger trg_guard_household_update
  before update on public.households
  for each row execute function public.guard_household_update();

create or replace function public.guard_transaction_insert()
returns trigger
language plpgsql
as $$
declare
  recent_count int;
begin
  -- DB-side write rate limit: max 30 transactions per user in 10 minutes
  select count(*) into recent_count
  from public.transactions
  where recorded_by = new.recorded_by
    and created_at > now() - interval '10 minutes';

  if recent_count >= 30 then
    raise exception 'Rate limit exceeded. Please wait a few minutes before recording more entries.';
  end if;

  new.description := left(trim(new.description), 200);
  new.created_at := now();
  new.updated_at := null;
  if new.type = 'expense' then
    new.paid_by := new.recorded_by;
  elsif new.paid_by is null then
    new.paid_by := new.recorded_by;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_transaction_insert on public.transactions;
create trigger trg_guard_transaction_insert
  before insert on public.transactions
  for each row execute function public.guard_transaction_insert();

create or replace function public.guard_transaction_update()
returns trigger
language plpgsql
as $$
begin
  -- Server-side immutable audit fields: edits can never hide updated_at or change ownership
  new.id := old.id;
  new.household_id := old.household_id;
  new.recorded_by := old.recorded_by;
  new.created_at := old.created_at;
  new.updated_at := now();
  new.description := left(trim(new.description), 200);
  if new.type = 'expense' then
    new.paid_by := old.recorded_by;
  elsif new.paid_by is null then
    new.paid_by := old.recorded_by;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_transaction_update on public.transactions;
create trigger trg_guard_transaction_update
  before update on public.transactions
  for each row execute function public.guard_transaction_update();

-- Membership helpers (avoid recursive RLS lookups)
create or replace function public.is_household_member(target_household_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1
    from public.household_members
    where household_id = target_household_id
      and user_id = auth.uid()
  );
$$;

create or replace function public.is_user_in_household(target_household_id uuid, target_user_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1
    from public.household_members
    where household_id = target_household_id
      and user_id = target_user_id
  );
$$;

-- Atomic RPC: Create a household and enroll creator as admin
create or replace function public.create_household(
  household_name text,
  budget_target bigint default 200000,
  member_share bigint default 50000
)
returns public.households
language plpgsql
security definer
set search_path = public
as $$
declare
  created public.households;
  clean_name text := left(trim(coalesce(household_name, '')), 80);
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  if char_length(clean_name) < 1 then
    raise exception 'Household name is required';
  end if;

  insert into public.households (name, currency, weekly_budget_target, member_weekly_share, created_by)
  values (
    clean_name,
    'TZS',
    least(10000000000, greatest(0, budget_target)),
    least(10000000000, greatest(0, member_share)),
    auth.uid()
  )
  returning * into created;

  insert into public.household_members (household_id, user_id, role)
  values (created.id, auth.uid(), 'admin');

  return created;
end;
$$;

-- Atomic RPC: Join a private household by invite code (with 5-tries / 15-min rate limiting)
create or replace function public.join_household_by_code(code text)
returns public.households
language plpgsql
security definer
set search_path = public
as $$
declare
  found_household public.households;
  clean_code text := upper(trim(coalesce(code, '')));
  failed_attempts int;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  delete from public.invite_join_attempts
  where user_id = auth.uid()
    and attempted_at < now() - interval '15 minutes';

  select count(*) into failed_attempts
  from public.invite_join_attempts
  where user_id = auth.uid()
    and attempted_at >= now() - interval '15 minutes';

  if failed_attempts >= 5 then
    raise exception 'Too many invalid invite code attempts. Please wait 15 minutes and try again.';
  end if;

  if clean_code !~ '^[A-Z0-9]{6,12}$' then
    insert into public.invite_join_attempts (user_id) values (auth.uid());
    raise exception 'Invalid household invite code';
  end if;

  select * into found_household
  from public.households
  where upper(invite_code) = clean_code
  limit 1;

  if found_household.id is null then
    insert into public.invite_join_attempts (user_id) values (auth.uid());
    raise exception 'Invalid household invite code';
  end if;

  delete from public.invite_join_attempts where user_id = auth.uid();

  insert into public.household_members (household_id, user_id, role)
  values (found_household.id, auth.uid(), 'member')
  on conflict (household_id, user_id) do nothing;

  return found_household;
end;
$$;

-- Admin-only RPC: Rotate household invite code to revoke leaked codes
create or replace function public.regenerate_invite_code(target_household_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  is_admin boolean;
  next_code text;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  select exists (
    select 1
    from public.household_members
    where household_id = target_household_id
      and user_id = auth.uid()
      and role = 'admin'
  ) into is_admin;

  if not is_admin then
    raise exception 'Only household admins can rotate the invite code';
  end if;

  next_code := public.generate_invite_code();
  perform set_config('keeper.allow_invite_rotation', 'true', true);

  update public.households
  set invite_code = next_code
  where id = target_household_id;

  return next_code;
end;
$$;

-- Admin-only RPC: Rename household
create or replace function public.rename_household(target_household_id uuid, new_name text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  is_admin boolean;
  clean_name text := left(trim(coalesce(new_name, '')), 80);
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  if char_length(clean_name) < 1 then
    raise exception 'Household name cannot be empty';
  end if;

  select exists (
    select 1
    from public.household_members
    where household_id = target_household_id
      and user_id = auth.uid()
      and role = 'admin'
  ) into is_admin;

  if not is_admin then
    raise exception 'Only household admins can rename the household';
  end if;

  perform set_config('keeper.allow_household_rename', 'true', true);

  update public.households
  set name = clean_name
  where id = target_household_id;

  return clean_name;
end;
$$;

-- Admin-only RPC: Promote a roommate to admin
create or replace function public.promote_household_member(target_household_id uuid, target_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  is_admin boolean;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  select exists (
    select 1
    from public.household_members
    where household_id = target_household_id
      and user_id = auth.uid()
      and role = 'admin'
  ) into is_admin;

  if not is_admin then
    raise exception 'Only household admins can promote members';
  end if;

  update public.household_members
  set role = 'admin'
  where household_id = target_household_id
    and user_id = target_user_id;
end;
$$;

-- Admin-only RPC: Remove a former roommate from the household
create or replace function public.remove_household_member(target_household_id uuid, target_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  is_admin boolean;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  if target_user_id = auth.uid() then
    raise exception 'Use Leave Household to remove yourself';
  end if;

  select exists (
    select 1
    from public.household_members
    where household_id = target_household_id
      and user_id = auth.uid()
      and role = 'admin'
  ) into is_admin;

  if not is_admin then
    raise exception 'Only household admins can remove members';
  end if;

  delete from public.household_members
  where household_id = target_household_id
    and user_id = target_user_id;
end;
$$;

-- Self-service RPC: Permanently delete own account without stranding shared households
create or replace function public.delete_own_account()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  rec record;
  other_admin_count int;
  next_member_id uuid;
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;

  -- Ensure no household with remaining roommates is left without an admin
  for rec in
    select household_id, role
    from public.household_members
    where user_id = uid
  loop
    select count(*) into other_admin_count
    from public.household_members
    where household_id = rec.household_id
      and user_id <> uid
      and role = 'admin';

    if other_admin_count = 0 then
      select user_id into next_member_id
      from public.household_members
      where household_id = rec.household_id
        and user_id <> uid
      order by joined_at asc
      limit 1;

      if next_member_id is not null then
        update public.household_members
        set role = 'admin'
        where household_id = rec.household_id
          and user_id = next_member_id;
      else
        -- Last member in household: remove empty household cleanly
        delete from public.households where id = rec.household_id;
      end if;
    end if;
  end loop;

  delete from auth.users where id = uid;
end;
$$;

-- Least-privilege EXECUTE grants (block unauthenticated anon role from calling RPCs)
revoke all on function public.generate_invite_code() from public, anon, authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.is_household_member(uuid) from public, anon;
revoke all on function public.is_user_in_household(uuid, uuid) from public, anon;
revoke all on function public.create_household(text, bigint, bigint) from public, anon;
revoke all on function public.join_household_by_code(text) from public, anon;
revoke all on function public.regenerate_invite_code(uuid) from public, anon;
revoke all on function public.rename_household(uuid, text) from public, anon;
revoke all on function public.promote_household_member(uuid, uuid) from public, anon;
revoke all on function public.remove_household_member(uuid, uuid) from public, anon;
revoke all on function public.delete_own_account() from public, anon;

grant execute on function public.is_household_member(uuid) to authenticated;
grant execute on function public.is_user_in_household(uuid, uuid) to authenticated;
grant execute on function public.create_household(text, bigint, bigint) to authenticated;
grant execute on function public.join_household_by_code(text) to authenticated;
grant execute on function public.regenerate_invite_code(uuid) to authenticated;
grant execute on function public.rename_household(uuid, text) to authenticated;
grant execute on function public.promote_household_member(uuid, uuid) to authenticated;
grant execute on function public.remove_household_member(uuid, uuid) to authenticated;
grant execute on function public.delete_own_account() to authenticated;

-- Row-Level Security (RLS)
alter table public.profiles enable row level security;
alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.transactions enable row level security;
alter table public.invite_join_attempts enable row level security;
alter table public.household_needs enable row level security;
alter table public.recurring_bills enable row level security;

-- Profiles: users can see their own profile and profiles of household roommates
drop policy if exists "Read own and roommate profiles" on public.profiles;
create policy "Read own and roommate profiles"
  on public.profiles for select
  using (
    id = auth.uid()
    or exists (
      select 1
      from public.household_members hm1
      join public.household_members hm2 on hm1.household_id = hm2.household_id
      where hm1.user_id = auth.uid()
        and hm2.user_id = profiles.id
    )
  );

drop policy if exists "Update own profile" on public.profiles;
create policy "Update own profile"
  on public.profiles for update
  using (id = auth.uid())
  with check (id = auth.uid());

-- Households: members can read and update their shared household budget (protected columns locked by trigger)
drop policy if exists "Members can view household" on public.households;
create policy "Members can view household"
  on public.households for select
  using (public.is_household_member(id));

drop policy if exists "Members can update household budget" on public.households;
create policy "Members can update household budget"
  on public.households for update
  using (public.is_household_member(id))
  with check (public.is_household_member(id));

-- Household members: members can view all roommates and leave
drop policy if exists "Members can view household members" on public.household_members;
create policy "Members can view household members"
  on public.household_members for select
  using (public.is_household_member(household_id));

drop policy if exists "Members can leave household" on public.household_members;
create policy "Members can leave household"
  on public.household_members for delete
  using (user_id = auth.uid());

-- Transactions: full transparency inside the household, paid_by restricted to household members
drop policy if exists "Members can view household transactions" on public.transactions;
create policy "Members can view household transactions"
  on public.transactions for select
  using (public.is_household_member(household_id));

drop policy if exists "Members can record household transactions" on public.transactions;
create policy "Members can record household transactions"
  on public.transactions for insert
  with check (
    public.is_household_member(household_id)
    and recorded_by = auth.uid()
    and (paid_by is null or public.is_user_in_household(household_id, paid_by))
  );

drop policy if exists "Recorder can update own transaction" on public.transactions;
create policy "Recorder can update own transaction"
  on public.transactions for update
  using (
    public.is_household_member(household_id)
    and recorded_by = auth.uid()
  )
  with check (
    public.is_household_member(household_id)
    and recorded_by = auth.uid()
    and (paid_by is null or public.is_user_in_household(household_id, paid_by))
  );

drop policy if exists "Recorder can delete own transaction" on public.transactions;
create policy "Recorder can delete own transaction"
  on public.transactions for delete
  using (
    public.is_household_member(household_id)
    and recorded_by = auth.uid()
  );

-- Household Needs: all members of a household share the restock checklist
drop policy if exists "Members can view household needs" on public.household_needs;
create policy "Members can view household needs"
  on public.household_needs for select
  using (public.is_household_member(household_id));

drop policy if exists "Members can add household needs" on public.household_needs;
create policy "Members can add household needs"
  on public.household_needs for insert
  with check (
    public.is_household_member(household_id)
    and added_by = auth.uid()
  );

drop policy if exists "Members can update household needs" on public.household_needs;
create policy "Members can update household needs"
  on public.household_needs for update
  using (public.is_household_member(household_id))
  with check (public.is_household_member(household_id));

drop policy if exists "Members can delete household needs" on public.household_needs;
create policy "Members can delete household needs"
  on public.household_needs for delete
  using (public.is_household_member(household_id));

-- Recurring Bills: all members can track and mark shared monthly bills paid
drop policy if exists "Members can view recurring bills" on public.recurring_bills;
create policy "Members can view recurring bills"
  on public.recurring_bills for select
  using (public.is_household_member(household_id));

drop policy if exists "Members can add recurring bills" on public.recurring_bills;
create policy "Members can add recurring bills"
  on public.recurring_bills for insert
  with check (
    public.is_household_member(household_id)
    and created_by = auth.uid()
  );

drop policy if exists "Members can update recurring bills" on public.recurring_bills;
create policy "Members can update recurring bills"
  on public.recurring_bills for update
  using (public.is_household_member(household_id))
  with check (public.is_household_member(household_id));

drop policy if exists "Members can delete recurring bills" on public.recurring_bills;
create policy "Members can delete recurring bills"
  on public.recurring_bills for delete
  using (public.is_household_member(household_id));

-- Enable Supabase Realtime safely (idempotent)
do $$
begin
  alter publication supabase_realtime add table public.profiles;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.households;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.household_members;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.transactions;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.household_needs;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.recurring_bills;
exception when duplicate_object then null;
end $$;

-- Statement verification records for PDF ledger QR verification (household-locked RLS)
create table if not exists public.statement_verifications (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  household_id uuid not null references public.households(id) on delete cascade,
  generated_by uuid not null references public.profiles(id) on delete cascade,
  generated_by_name text not null,
  filter_label text not null default 'All entries',
  entry_count integer not null check (entry_count >= 0),
  total_contributed bigint not null check (total_contributed >= 0),
  total_spent bigint not null check (total_spent >= 0),
  net_balance bigint not null,
  content_hash text not null,
  transaction_ids text[] not null default '{}',
  server_verified_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_statement_verifications_household
  on public.statement_verifications (household_id, created_at desc);

create index if not exists idx_statement_verifications_code
  on public.statement_verifications (code);

alter table public.statement_verifications enable row level security;

drop policy if exists "statement_verifications_select_members" on public.statement_verifications;
create policy "statement_verifications_select_members"
  on public.statement_verifications
  for select
  using (
    exists (
      select 1
      from public.household_members hm
      where hm.household_id = statement_verifications.household_id
        and hm.user_id = auth.uid()
    )
  );

drop policy if exists "statement_verifications_insert_members" on public.statement_verifications;
revoke insert on public.statement_verifications from public, anon, authenticated;

-- Household Activity Log ("Who Changed What", immutable per-household audit trail)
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

-- Remote Push Notifications (Firebase Cloud Messaging + pg_net + pg_cron)
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to postgres, service_role;

create table if not exists public.device_push_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  token text not null check (char_length(trim(token)) between 16 and 512),
  platform text not null default 'android' check (platform in ('android', 'ios', 'web')),
  updated_at timestamptz not null default now(),
  unique (user_id, token)
);

create index if not exists idx_device_push_tokens_user_id
  on public.device_push_tokens (user_id);

alter table public.device_push_tokens enable row level security;

drop policy if exists "Users can view own push tokens" on public.device_push_tokens;
create policy "Users can view own push tokens"
  on public.device_push_tokens for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can insert own push tokens" on public.device_push_tokens;
create policy "Users can insert own push tokens"
  on public.device_push_tokens for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update own push tokens" on public.device_push_tokens;
create policy "Users can update own push tokens"
  on public.device_push_tokens for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete own push tokens" on public.device_push_tokens;
create policy "Users can delete own push tokens"
  on public.device_push_tokens for delete
  to authenticated
  using ((select auth.uid()) = user_id);

create table if not exists public.push_reminder_log (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  week_start_iso text not null check (week_start_iso ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  reminder_day int not null check (reminder_day between 0 and 6),
  sent_at timestamptz not null default now(),
  unique (household_id, user_id, week_start_iso, reminder_day)
);

create index if not exists idx_push_reminder_log_lookup
  on public.push_reminder_log (household_id, week_start_iso);

alter table public.push_reminder_log enable row level security;
revoke all on public.push_reminder_log from public, anon, authenticated;
grant select, insert, delete on public.push_reminder_log to service_role;

drop policy if exists "Service role manages push reminder logs" on public.push_reminder_log;
create policy "Service role manages push reminder logs"
  on public.push_reminder_log for all
  to service_role
  using (true)
  with check (true);

create table if not exists public.push_dispatch_config (
  id int primary key check (id = 1),
  project_url text not null,
  hook_secret text not null,
  updated_at timestamptz not null default now()
);

alter table public.push_dispatch_config enable row level security;
revoke all on public.push_dispatch_config from public, anon, authenticated;
grant select on public.push_dispatch_config to service_role;

drop policy if exists "Service role reads push dispatch config" on public.push_dispatch_config;
create policy "Service role reads push dispatch config"
  on public.push_dispatch_config for select
  to service_role
  using (true);

-- =========================================================================
-- 16. Option A Delete/Settlement Guards, 24h Transaction Lock & DELETE Pushes
-- =========================================================================

create or replace function public.is_household_admin(target_household_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.household_members hm
    where hm.household_id = target_household_id
      and hm.user_id = (select auth.uid())
      and hm.role = 'admin'
  );
$$;

revoke all on function public.is_household_admin(uuid) from public;
grant execute on function public.is_household_admin(uuid) to authenticated;

drop policy if exists "Recorder can update own transaction" on public.transactions;
create policy "Recorder can update own transaction"
  on public.transactions
  for update
  to authenticated
  using (
    public.is_household_member(household_id)
    and recorded_by = (select auth.uid())
    and (now() - created_at) <= interval '24 hours'
  )
  with check (
    public.is_household_member(household_id)
    and recorded_by = (select auth.uid())
    and (now() - created_at) <= interval '24 hours'
  );

drop policy if exists "Recorder can delete own transaction" on public.transactions;
create policy "Recorder can delete own transaction"
  on public.transactions
  for delete
  to authenticated
  using (
    public.is_household_member(household_id)
    and recorded_by = (select auth.uid())
    and (now() - created_at) <= interval '24 hours'
  );

drop policy if exists "Members can delete household needs" on public.household_needs;
create policy "Members can delete household needs"
  on public.household_needs
  for delete
  to authenticated
  using (
    public.is_household_member(household_id)
    and (
      not is_bought
      or coalesce(paid_mode, 'all') <> 'single'
      or paid_by = (select auth.uid())
      or public.is_household_admin(household_id)
    )
  );

drop policy if exists "Members can delete recurring bills" on public.recurring_bills;
create policy "Members can delete recurring bills"
  on public.recurring_bills
  for delete
  to authenticated
  using (
    public.is_household_member(household_id)
    and (
      last_paid_month is null
      or coalesce(paid_mode, 'all') <> 'single'
      or paid_by = (select auth.uid())
      or public.is_household_admin(household_id)
    )
  );

create or replace function private.guard_settlement_changes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_payer uuid;
begin
  if coalesce(OLD.paid_mode, 'all') = 'single'
     and OLD.settled_by is distinct from NEW.settled_by then
    v_uid := (select auth.uid());
    v_payer := coalesce(OLD.paid_by, NEW.paid_by);
    if v_uid is not null and v_payer is not null and v_uid <> v_payer then
      raise exception 'Only the roommate who paid can confirm payback.';
    end if;
  end if;
  return NEW;
end;
$$;

revoke all on function private.guard_settlement_changes() from public, anon, authenticated;

drop trigger if exists trg_guard_need_settlement on public.household_needs;
create trigger trg_guard_need_settlement
  before update on public.household_needs
  for each row execute function private.guard_settlement_changes();

drop trigger if exists trg_guard_bill_settlement on public.recurring_bills;
create trigger trg_guard_bill_settlement
  before update on public.recurring_bills
  for each row execute function private.guard_settlement_changes();

create or replace function private.dispatch_household_push()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
  v_actor_id uuid;
  v_should_send boolean := false;
begin
  if TG_OP = 'DELETE' then
    v_should_send := true;
  elsif TG_TABLE_NAME = 'transactions' then
    v_should_send := (TG_OP = 'INSERT' or TG_OP = 'UPDATE');
  elsif TG_TABLE_NAME = 'household_needs' then
    if TG_OP = 'INSERT' then
      v_should_send := true;
    elsif TG_OP = 'UPDATE' and coalesce(OLD.is_bought, false) = false and coalesce(NEW.is_bought, false) = true then
      v_should_send := true;
    end if;
  elsif TG_TABLE_NAME = 'recurring_bills' then
    if TG_OP = 'INSERT' then
      v_should_send := true;
    elsif TG_OP = 'UPDATE' then
      v_should_send := (
        OLD.last_paid_month is distinct from NEW.last_paid_month
        or OLD.amount is distinct from NEW.amount
        or OLD.title is distinct from NEW.title
        or OLD.due_day is distinct from NEW.due_day
      );
    end if;
  end if;

  if not v_should_send then
    return case when TG_OP = 'DELETE' then OLD else NEW end;
  end if;

  select project_url, hook_secret
    into v_url, v_secret
    from public.push_dispatch_config
   where id = 1;

  if v_url is null or v_secret is null then
    return case when TG_OP = 'DELETE' then OLD else NEW end;
  end if;

  v_actor_id := auth.uid();
  if v_actor_id is null then
    if TG_OP = 'DELETE' then
      if TG_TABLE_NAME = 'transactions' then
        v_actor_id := OLD.recorded_by;
      elsif TG_TABLE_NAME = 'household_needs' then
        v_actor_id := coalesce(OLD.paid_by, OLD.added_by);
      elsif TG_TABLE_NAME = 'recurring_bills' then
        v_actor_id := coalesce(OLD.paid_by, OLD.created_by);
      end if;
    else
      if TG_TABLE_NAME = 'transactions' then
        v_actor_id := NEW.recorded_by;
      elsif TG_TABLE_NAME = 'household_needs' then
        v_actor_id := NEW.added_by;
      elsif TG_TABLE_NAME = 'recurring_bills' then
        v_actor_id := NEW.created_by;
      end if;
    end if;
  end if;

  begin
    perform net.http_post(
      url := v_url || '/functions/v1/send-household-push',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-keeper-push-secret', v_secret
      ),
      body := jsonb_build_object(
        'table', TG_TABLE_NAME,
        'event', TG_OP,
        'actor_id', v_actor_id,
        'record', case when TG_OP = 'DELETE' then null else to_jsonb(NEW) end,
        'old_record', case when TG_OP in ('UPDATE', 'DELETE') then to_jsonb(OLD) else null end
      )
    );
  exception when others then
    null;
  end;

  return case when TG_OP = 'DELETE' then OLD else NEW end;
end;
$$;

revoke all on function private.dispatch_household_push() from public, anon, authenticated;

drop trigger if exists trg_push_transactions on public.transactions;
create trigger trg_push_transactions
  after insert or update or delete on public.transactions
  for each row execute function private.dispatch_household_push();

drop trigger if exists trg_push_household_needs on public.household_needs;
create trigger trg_push_household_needs
  after insert or update or delete on public.household_needs
  for each row execute function private.dispatch_household_push();

drop trigger if exists trg_push_recurring_bills on public.recurring_bills;
create trigger trg_push_recurring_bills
  after insert or update or delete on public.recurring_bills
  for each row execute function private.dispatch_household_push();

-- =========================================================================
-- 17. Single-Entry Transaction Funding Source ('pool' | 'own_pocket')
-- =========================================================================

alter table public.transactions
  add column if not exists funding_source text not null default 'pool'
    check (funding_source in ('pool', 'own_pocket'));

-- =========================================================================
-- 18. Pairwise Partial Debt Payments
-- =========================================================================

create table if not exists public.debt_payments (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  from_user_id uuid not null references public.profiles(id) on delete cascade,
  to_user_id uuid not null references public.profiles(id) on delete cascade,
  amount integer not null check (amount > 0),
  bill_id uuid references public.recurring_bills(id) on delete cascade,
  need_id uuid references public.household_needs(id) on delete cascade,
  source_date date,
  note text,
  recorded_by uuid not null references public.profiles(id) on delete cascade,
  settled_at timestamptz,
  created_at timestamptz not null default now(),
  constraint debt_payments_distinct_users check (from_user_id <> to_user_id),
  constraint debt_payments_one_source_check check (bill_id is null or need_id is null),
  constraint debt_payments_source_date_check
    check ((bill_id is null and need_id is null) or source_date is not null)
);

create index if not exists idx_debt_payments_household_created
  on public.debt_payments (household_id, created_at desc);
create index if not exists idx_debt_payments_household_bill
  on public.debt_payments (household_id, bill_id)
  where bill_id is not null;
create index if not exists idx_debt_payments_household_need
  on public.debt_payments (household_id, need_id)
  where need_id is not null;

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

insert into public.app_config (
  id,
  min_app_version,
  update_message,
  download_url,
  updated_at
)
values (
  1,
  '1.6.7',
  'Keeper 1.6.7 hides the week-start menu scrollbar while preserving its scrolling. Update to continue using Keeper.',
  'https://github.com/realmadede/Keeper/releases/latest/download/Keeper.apk',
  now()
)
on conflict (id) do update
set min_app_version = excluded.min_app_version,
    update_message = excluded.update_message,
    download_url = excluded.download_url,
    updated_at = excluded.updated_at;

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

-- =========================================================================
-- 19. Shared Week Start & Fresh-Start Date
-- =========================================================================

alter table public.households
  add column if not exists week_start_day smallint
    check (week_start_day is null or week_start_day between 0 and 6),
  add column if not exists week_cycle_start date;
