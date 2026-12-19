-- Shared 7-day week start + fresh-start date (so web, Android, and every roommate see the same cycle)
alter table public.households
  add column if not exists week_start_day smallint
    check (week_start_day is null or week_start_day between 0 and 6),
  add column if not exists week_cycle_start date;

comment on column public.households.week_start_day is
  'Manual 7-day week start weekday (0=Sun..6=Sat); null = auto from first entry.';
comment on column public.households.week_cycle_start is
  'Fresh-start date: prior-week shortfall and carry-over ignore contributions before this date.';
