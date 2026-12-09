-- Single-entry funding source for household expenses.
-- 'pool': deducted from Cash on hand (default, preserves all legacy records).
-- 'own_pocket': paid by a roommate out of pocket and credited toward their weekly share,
--               leaving physical Cash on hand unchanged without creating a second row.

alter table public.transactions
  add column if not exists funding_source text not null default 'pool'
    check (funding_source in ('pool', 'own_pocket'));
