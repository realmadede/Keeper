-- Enable pg_cron and pg_net for background push dispatch & scheduled reminders
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net;

-- Private schema for internal push dispatch functions (not exposed via Data API)
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to postgres, service_role;

-- 1. Per-device FCM push tokens (users manage only their own tokens)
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

-- 2. Deduplication log for every-2-day unpaid contribution reminders (service_role only)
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

-- 3. Internal dispatch secret for Postgres -> Edge Function authentication (service_role / postgres only)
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

insert into public.push_dispatch_config (id, project_url, hook_secret)
values (
  1,
  'https://sccjanowsmwbgsxszcpx.supabase.co',
  md5(gen_random_uuid()::text || clock_timestamp()::text) || md5(gen_random_uuid()::text || random()::text)
)
on conflict (id) do nothing;

-- 4. Async trigger dispatcher for transactions, household_needs, and recurring_bills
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
  v_should_send boolean := true;
begin
  if TG_OP = 'UPDATE' then
    if TG_TABLE_NAME = 'transactions' then
      v_should_send := (
        OLD.amount is distinct from NEW.amount
        or OLD.description is distinct from NEW.description
        or OLD.category is distinct from NEW.category
        or OLD.type is distinct from NEW.type
        or OLD.transaction_date is distinct from NEW.transaction_date
        or OLD.paid_by is distinct from NEW.paid_by
      );
    elsif TG_TABLE_NAME = 'household_needs' then
      v_should_send := (OLD.is_bought is distinct from NEW.is_bought and NEW.is_bought = true);
    elsif TG_TABLE_NAME = 'recurring_bills' then
      v_should_send := (
        OLD.last_paid_month is distinct from NEW.last_paid_month
        or OLD.amount is distinct from NEW.amount
        or OLD.title is distinct from NEW.title
        or OLD.due_day is distinct from NEW.due_day
      );
    end if;
  end if;

  if not v_should_send then
    return NEW;
  end if;

  select project_url, hook_secret
    into v_url, v_secret
    from public.push_dispatch_config
   where id = 1;

  if v_url is null or v_secret is null then
    return NEW;
  end if;

  v_actor_id := auth.uid();
  if v_actor_id is null then
    if TG_TABLE_NAME = 'transactions' then
      v_actor_id := NEW.recorded_by;
    elsif TG_TABLE_NAME = 'household_needs' then
      v_actor_id := NEW.added_by;
    elsif TG_TABLE_NAME = 'recurring_bills' then
      v_actor_id := NEW.created_by;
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
        'record', to_jsonb(NEW),
        'old_record', case when TG_OP = 'UPDATE' then to_jsonb(OLD) else null end
      )
    );
  exception when others then
    -- Never fail household writes if async push queueing errors
    null;
  end;

  return NEW;
end;
$$;

revoke all on function private.dispatch_household_push() from public, anon, authenticated;

drop trigger if exists trg_push_transactions on public.transactions;
create trigger trg_push_transactions
  after insert or update on public.transactions
  for each row execute function private.dispatch_household_push();

drop trigger if exists trg_push_household_needs on public.household_needs;
create trigger trg_push_household_needs
  after insert or update on public.household_needs
  for each row execute function private.dispatch_household_push();

drop trigger if exists trg_push_recurring_bills on public.recurring_bills;
create trigger trg_push_recurring_bills
  after insert or update on public.recurring_bills
  for each row execute function private.dispatch_household_push();

-- 5. Daily cron helper for every-2-day unpaid contribution reminders (06:00 UTC = 09:00 AM EAT)
create or replace function private.trigger_contribution_reminders()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  select project_url, hook_secret
    into v_url, v_secret
    from public.push_dispatch_config
   where id = 1;

  if v_url is null or v_secret is null then
    return;
  end if;

  perform net.http_post(
    url := v_url || '/functions/v1/send-contribution-reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-keeper-push-secret', v_secret
    ),
    body := '{}'::jsonb
  );
end;
$$;

revoke all on function private.trigger_contribution_reminders() from public, anon, authenticated;

select cron.schedule(
  'keeper-contribution-reminders-daily',
  '0 6 * * *',
  $$select private.trigger_contribution_reminders();$$
);
