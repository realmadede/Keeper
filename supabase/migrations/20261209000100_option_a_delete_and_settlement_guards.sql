-- Option A delete, 24-hour transaction lock, payer-only payback confirmation, and DELETE push alerts

-- 1. Helper: check whether the authenticated user is a household admin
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

-- 2. Lock transaction edits and deletes to the recorder within a 24-hour grace window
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

-- 3. Prevent debtors from deleting single-payer bought needs or paid bills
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

-- 4. Guard settled_by updates so only the payer who is owed money can confirm payback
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

-- 5. Extend async household push dispatcher to also notify roommates on DELETE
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
