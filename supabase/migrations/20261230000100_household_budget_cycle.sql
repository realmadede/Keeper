-- Support Weekly vs Monthly household budget cycles with custom month start day (1..28)
alter table public.households
  add column if not exists budget_cycle text not null default 'weekly'
    check (budget_cycle in ('weekly', 'monthly')),
  add column if not exists month_start_day smallint not null default 1
    check (month_start_day between 1 and 28);
