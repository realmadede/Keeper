# Keeper Backend & Supabase Reference

## Table of Contents

- [Database Schema & Migrations](#database-schema--migrations)
- [Row-Level Security & Server Triggers](#row-level-security--server-triggers)
- [Push Notifications & Edge Functions](#push-notifications--edge-functions)
- [Scheduled Reminders (`pg_cron`)](#scheduled-reminders-pg_cron)
- [Firebase Cloud Messaging Setup](#firebase-cloud-messaging-setup)

---

## Database Schema & Migrations

[`supabase/migrations/`](../supabase/migrations/) is the ordered source of truth for schema changes. [`supabase/schema.sql`](../supabase/schema.sql) is a consolidated reference; apply any migration files not yet run to bring a project fully up to date.

### Core Tables

| Table | Purpose |
| --- | --- |
| `profiles` | User display name, email, and avatar color synced from `auth.users` |
| `households` | Household name, TZS currency, weekly target, member weekly share, invite key, recovery/surplus plans, weekly boosts |
| `household_members` | Membership join table (`admin` / `member`) and `joined_at` anchor for contribution history |
| `transactions` | Contributions and expenses (`type`, `funding_source` `'pool' \| 'own_pocket'`, `amount`, `category`, `recorded_by`, `paid_by`, `transaction_date`, `updated_at`) |
| `household_needs` | Shared shopping needs, bought status, pricing, `paid_mode`, `paid_by`, `settled_by`, `pool_amount_used` |
| `recurring_bills` | Monthly/multi-month bills, `due_day`, `interval_months`, `last_paid_month`, `paid_mode`, `paid_by`, `settled_by`, `pool_amount_used` |
| `bill_payments` | Historical bill payment log (`paid_date`, `amount`, `paid_mode`, `paid_by`, `pool_amount_used`) |
| `debt_payments` | Partial payments and settlement history for single-payer bills and needs |
| `household_loans` | Pool or roommate loan requests, approval state, and outstanding principal |
| `household_loan_repayments` | Borrower-submitted partial repayments and recipient confirmations |
| `statement_verifications` | Issued PDF verification codes (`KPR-XXXX-XXXX`) and SHA-256 content hashes |
| `household_activity_logs` | Append-only audit log of household actions (`SELECT` and `INSERT` only) |
| `invite_join_attempts` | Rate-limiting ledger for failed invite code attempts |
| `app_feedback` | In-app star ratings, bug reports, and feature ideas |
| `app_config` | Singleton (`id = 1`) controlling `min_app_version` and `update_message` for Android clients |
| `device_push_tokens` | Per-user FCM device tokens registered by the Android app |
| `push_reminder_log` | Daily deduplication table for automated reminders (`reminder_day` in `0..6`) |
| `push_dispatch_config` | Service-role-only webhook URL and shared secret (`hook_secret`) used by DB push triggers |

### Migration History (`supabase/migrations/`)
1. `20261119000000_init_keeper.sql` — Core tables, RLS policies, invite code generator, rate limits, and auth triggers.
2. `20261119000100_google_oauth_profile.sql` — Google OAuth profile metadata sync.
3. `20261120000000_fix_generate_invite_code_search_path.sql` — Hardened function `search_path`.
4. `20261120000100_multi_month_bills_and_wifi_category.sql` — Multi-month bill intervals and Wi-Fi category.
5. `20261120000200_bill_payer_and_settlement.sql` — Single-payer bills (`paid_mode`, `paid_by`, `settled_by`, `pool_amount_used`).
6. `20261120000300_needs_pricing_and_pool_usage.sql` — Need pricing, single-payer settlement, and pool usage.
7. `20261121000000_app_feedback.sql` — Ratings and bug/idea feedback table.
8. `20261121000100_app_config_min_version.sql` — Remote Android minimum version gate (`app_config`).
9. `20261121000200_bill_payments_history.sql` — Recurring bill payment history table.
10. `20261128000000_statement_verifications.sql` — Household-locked PDF statement verification records.
11. `20261128010000_activity_log.sql` — Append-only `household_activity_logs`.
12. `20261205000000_push_notifications.sql` — `device_push_tokens`, `push_reminder_log`, `push_dispatch_config`, and `pg_net` push triggers.
13. `20261209000100_option_a_delete_and_settlement_guards.sql` — `is_household_admin()`, 24-hour transaction edit/delete RLS window, debtor delete blocks, `private.guard_settlement_changes()` trigger, and `AFTER DELETE` push dispatch.
14. `20261209000200_add_transaction_funding_source.sql` — `transactions.funding_source` (`'pool' | 'own_pocket'`).
15. `20261212000100_debt_payments.sql` — Partial pairwise paybacks.
16. `20261212000200_secure_financial_records.sql` — Authorization guards for active debts and statement verification.
17. `20261213000100_debt_payment_sources.sql` — Source allocation for pairwise paybacks.
18. `20261219000100_household_week_cycle.sql` — Shared week-start and fresh-cycle settings.
19. `20261219000200_app_config_min_version_1_6_5.sql`, `20261219000300_app_config_min_version_1_6_6.sql`, and `20261219000400_app_config_min_version_1_6_7.sql` — Android minimum-version updates.
20. `20261219000500_household_loans.sql` — Permission-checked pool/member loans, repayment confirmation, and targeted push triggers.
21. `20261219000600_app_config_min_version_1_6_8.sql` — Sets the Android minimum supported version to 1.6.8 after the APK release is live.
22. `20261219000700_app_config_min_version_1_6_9.sql` — Sets the Android minimum supported version to 1.6.9 after the APK release is live.
23. `20261219000800_app_config_message_1_6_9.sql` — Updates the 1.6.9 prompt to describe the weekday-only picker.

---

## Row-Level Security & Server Triggers

- **Membership isolation**: Every household table checks `public.is_household_member(household_id)` (using `(select auth.uid())` for query-plan caching).
- **24-hour ledger lock**: `transactions` `UPDATE` and `DELETE` require `recorded_by = (select auth.uid())` and `(now() - created_at) <= interval '24 hours'`.
- **Immutable transaction metadata**: `guard_transaction_update()` prevents changing `id`, `household_id`, `recorded_by`, or `created_at` and automatically stamps `updated_at = now()`.
- **Payer-only payback settlement**: `private.guard_settlement_changes()` (`BEFORE UPDATE` on `household_needs` and `recurring_bills`) raises an exception if anyone other than `paid_by` modifies `settled_by` on a single-payer item.
- **Debtor delete protection**: `DELETE` policies on `household_needs` and `recurring_bills` allow deletion of active single-payer items only by `paid_by` or `public.is_household_admin(household_id)`.
- **Rate limits**:
  - `join_household_by_code()`: Locks out after 5 failed guesses in 15 minutes.
  - `guard_transaction_insert()`: Limits writes to 30 transactions per 10 minutes per user and verifies `paid_by` belongs to the household.
- **Loan approvals and repayments**: Loan decisions and repayment confirmation use security-definer RPCs. Pool advances can be approved only by an admin and are rejected if available pool cash is insufficient. Personal loans can be approved only by the named lender. Repayment requests reserve the outstanding balance until confirmed, cancelled, or rejected; confirmed repayments adjust pool cash without being counted as weekly contributions.

---

## Push Notifications & Edge Functions

All Edge Functions live in [`supabase/functions/`](../supabase/functions/) and share [`_shared/fcm.ts`](../supabase/functions/_shared/fcm.ts) (OAuth2 RS256 JWT signing for Firebase HTTP v1 API, automatic cleanup of unregistered tokens, and constant-time webhook secret verification).

| Function | Auth | Trigger | Behavior |
| --- | --- | --- | --- |
| `send-household-push` | `x-keeper-push-secret` (`verify_jwt: false`) | Postgres triggers on `transactions`, `household_needs`, `recurring_bills`; loan and repayment triggers target only the relevant lender, borrower, or pool admins | Sends FCM alerts for household changes and targeted loan/repayment updates. |
| `send-contribution-reminders` | `x-keeper-push-secret` (`verify_jwt: false`) | Daily `pg_cron` job via `pg_net` | Sends due bill alerts, every-2-day unpaid weekly share reminders (with multi-week advance carry-over and `own_pocket` credit), and every-3-day overdue payback reminders for debtors + creditor digests. |
| `send-roommate-nudge` | Caller Supabase JWT (`Authorization: Bearer`) | Client button (`Remind`) | Verifies sender and recipient share a household, rate-limits per day, and sends an immediate FCM nudge. |

### `push_reminder_log.reminder_day` Codes

The `reminder_day` column (`0..6`) deduplicates automated daily pushes without needing extra tables:

| `reminder_day` | Meaning |
| --- | --- |
| `0` | Recurring bill due reminder (2 days before, due today, or 1 day overdue) |
| `2`, `4`, `6` | Unpaid weekly contribution reminder on cycle days 2, 4, and 6 |
| `3` | Overdue payback reminder sent to a debtor (every 3 days: day 3, 6, 9, ...) |
| `5` | Overdue payback digest sent to a creditor (every 3 days: day 3, 6, 9, ...) |

---

## Scheduled Reminders (`pg_cron`)

Enable `pg_cron` and `pg_net` in Supabase, insert the singleton row into `public.push_dispatch_config` (`project_url`, `hook_secret`), and schedule a daily HTTP POST to `/functions/v1/send-contribution-reminders` (for example at `06:00 UTC` / `09:00 EAT`) with header `x-keeper-push-secret`.

---

## Firebase Cloud Messaging Setup

1. Create a Firebase project and register Android package `app.keeper.household`.
2. Download `google-services.json`, keep it outside git (gitignored under `secrets/`), and base64-encode it into the GitHub Actions secret `GOOGLE_SERVICES_JSON_B64`.
3. Generate a Firebase Admin service account JSON key and store its full JSON string in the Supabase Edge Function secret `FIREBASE_SERVICE_ACCOUNT_JSON`.
4. Deploy the three Edge Functions (`send-household-push`, `send-contribution-reminders`, `send-roommate-nudge`).
