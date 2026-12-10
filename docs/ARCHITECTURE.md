# Keeper Architecture

## Table of Contents

- [Branch Model: Web vs. Android](#branch-model-web-vs-android)
- [Frontend Module Map](#frontend-module-map)
- [Accounting & Calculation Rules](#accounting--calculation-rules)
- [Record & Payback Safety Rules](#record--payback-safety-rules)
- [Native Android Plugins](#native-android-plugins)

---

## Branch Model: Web vs. Android

Keeper maintains two long-lived branches sharing the same Supabase backend and core accounting engine:

| Concern | `main` (Web) | `Android` (Capacitor APK) |
| --- | --- | --- |
| Deployment target | Vercel (`https://keeper-olive.vercel.app`) | GitHub Releases `android-latest` (`Keeper.apk`) |
| Glass UI controls | `glisse@1.0.2` (`<Glass>`, `<Menu>`, `<TabBar>`) | Lightweight CSS `.keeper-glass` / `.keeper-glass-dark` (no Glisse) |
| Account screen | Web-native (`Display`, `Security & data`, `Keeper for Android` card) | Mobile-native (`PIN lock`, biometrics, `Alerts & reminders`, `Moving to a new phone`, local cache clear) |
| Push notifications | Live top-bar Notifications Inbox | Native FCM v1 heads-up notifications + local bill schedules + Inbox |
| QR statement verification | `BarcodeDetector` + lazy-loaded `jsqr` | Native Google ML Kit (`QrScannerPlugin.java`) |
| Updates | Automatic on deploy | In-app APK updater (`AppUpdaterPlugin.java`) + `app_config.min_app_version` |

When updating shared domain logic (`src/lib/`, `src/types.ts`, `supabase/`, or shared components like `BudgetView.tsx`, `HouseholdView.tsx`, `TransactionList.tsx`, `LedgerView.tsx`, `ConfirmDeleteModal.tsx`), keep `main` and `Android` aligned while preserving each branch's platform-specific UI and Capacitor boundary. Never commit `android/` onto `main`.

---

## Frontend Module Map

### Core State & Types
- `src/types.ts`: Canonical interfaces (`Household`, `HouseholdMember`, `Transaction`, `TransactionFundingSource`, `HouseholdNeed`, `RecurringBill`, `BillPaymentRecord`, `HouseholdActivityLog`, `StatementVerificationRecord`) and `isOwnPocketExpense()`.
- `src/hooks/useKeeperStore.ts`: Single source of truth for auth, parallel household bundle hydration, realtime subscriptions, offline queue (`Android`), encrypted backup export/restore, activity logging, and client-side Option A permission checks.

### Domain Libraries (`src/lib/`)
- `analytics.ts`: Period windows (`this_week`, `last_week`, `two_weeks_ago`, `this_month`, `last_month`), `computeAllTimeBalance()`, `computePeriodSummary()`, `computeMemberTotals()`, `computeWhoOwesWhom()`, `computeMonthlyRecap()`, `getBillDueStatus()`, and `resolveWeekStartDay()`.
- `recordGuards.ts`: Pure permission helpers (`canModifyTransaction`, `canConfirmPayback`, `getDebtItemDeletePermission`) mirrored by Postgres RLS and triggers.
- `overspendPlan.ts`: Weekly overspend recovery plans (`reduce_budget` vs. `topup_share`), surplus allocation (`surplus_plan`), and one-time weekly boosts (`weekly_boosts`).
- `pdfStatement.ts` & `qr.ts`: Zero-dependency A4 PDF 1.4 generator with embedded Keeper vector emblem, SHA-256 content digest (`computeStatementDigest`), and vector QR code.
- `backup.ts`: On-device PBKDF2-SHA256 (150,000 iterations) + AES-256-GCM `.keeper` encrypted backup creation and verification.
- `inbox.ts`: Aggregates due bills, recent entries/edits, house needs, and activity logs into the top-bar Notifications Inbox.
- `offlineQueue.ts`: Local household snapshot caching and offline mutation queue (`add_transaction`, `add_need`).
- `fontScale.ts`: Text-only CSS typography token scaling (`small` 92%, `normal` 100%, `large` 110%).
- `appUpdater.ts` (`Android` branch): GitHub Releases semver comparison, patch-vs-minor update UX, and `AppUpdaterPlugin` bridge.

### Views & Key Components (`src/components/`)
- **Home (`overview`)**: `KpiCards.tsx`, `WeeklyBarChart.tsx` (zero-dependency SVG chart, eagerly imported to eliminate boot skeletons), `CategoryBreakdown.tsx`, `TransactionList.tsx`, `MonthlyRecapCard.tsx`.
- **Ledger (`ledger`)**: `LedgerView.tsx`, `TransactionList.tsx`, `StatementVerifyModal.tsx`.
- **Budget (`budget`)**: `BudgetView.tsx` (Pool, Bills, and House Needs sub-tabs).
- **House (`household`)**: `HouseholdView.tsx` (Members, Invite Key/QR, `Who owes whom`, Activity log).
- **Account (`account`)**: `AccountView.tsx`, `SupportAndAboutCard.tsx`, `LegalModal.tsx`.
- **Shared Modals**: `AddTransactionModal.tsx`, `ConfirmDeleteModal.tsx`, `NotificationsInboxModal.tsx`.

---

## Accounting & Calculation Rules

### Weekly Cycle & Multi-Week Advance Credit
- Each household's 7-day week starts on the weekday of its earliest recorded transaction (or household creation date), with an optional manual weekday override.
- When a member contributes more than their share in a week (for example, paying 2 or 3 weeks in advance):
  - The extra above `expectedShare + priorShortfall - carryOverCredit` is counted in `reservedForFutureWeeks` so the current week's pool progress is not artificially inflated.
  - In subsequent weeks, that surplus applies automatically as `carryOverCredit` (capped against `priorPoolBalance`) until used up.
  - Any unpaid prior shortfall (`priorShortfall`) is deducted before counting a member as paid for the current week.

### Single-Entry `Own pocket` Expenses
- Expenses carry `funding_source: "pool" | "own_pocket"` (default `"pool"`).
- **`House cash` (`pool`)**: Increases `totalSpent` and decreases `allTimeBalance` (**Cash on hand**).
- **`Own pocket` (`own_pocket`)**: Stored as one single row with `paid_by` set to the roommate who paid:
  - Counts toward `totalSpent`, category breakdown, and daily spending bars.
  - Counts toward `totalContributed` and that roommate's weekly share (including advance credit if it exceeds their share).
  - Net impact on physical **Cash on hand** (`allTimeBalance`) is `0` (`+amount` and `-amount` cancel).
  - Editing or deleting the single row updates all balances atomically and triggers one push notification.
- Legacy two-row pairs created before `v1.5.1` (`funding_source = 'pool'` expense + separate `Out-of-pocket:` contribution) remain valid with zero double-counting.

### Recurring Bills & House Needs
- Bills and needs do not deduct from **Cash on hand** unless the user explicitly enables **Use leftover pool money** (`pool_amount_used`).
- Any remaining balance (`amount - pool_amount_used`) is either split equally (`paid_mode = 'all'`) or recorded as covered by one member (`paid_mode = 'single'`, `paid_by`), which feeds **House -> Who owes whom** and pairwise settlement tracking (`settled_by`).

---

## Record & Payback Safety Rules

All Option A rules are enforced in three layers (`src/lib/recordGuards.ts`, `useKeeperStore.ts`, and Postgres RLS/triggers):

1. **Delete confirmations**: Every destructive action (`TransactionList`, `BudgetView` bills, pending needs, bought needs) requires confirmation through `ConfirmDeleteModal`.
2. **24-hour transaction grace window**: Only the recorder (`recorded_by`) can edit or delete a transaction, and only within 24 hours of `created_at`.
3. **Payer-only settlement**: Only `paid_by` can toggle `settled_by` chips or run `Settle all` in `Who owes whom`.
4. **Debtor delete protection**: Only `paid_by` or a household `admin` can delete an active single-payer paid bill or bought need; deleting with unsettled shares displays an explicit warning in the confirmation dialog.

---

## Native Android Plugins

Located in `android/app/src/main/java/app/keeper/household/` on the `Android` branch:

- **`AppUpdaterPlugin.java`**: Downloads `Keeper.apk` with live progress events into app cache and launches Android's `ACTION_VIEW` package installer via `FileProvider`.
- **`PdfExporterPlugin.java`**: Saves generated PDF statements and `.keeper` encrypted backups to Android Downloads (`MediaStore`) and opens the native share sheet.
- **`QrScannerPlugin.java`**: Integrates Google ML Kit Barcode Scanning for live camera QR scanning (with auto-zoom and torch toggle) and offline gallery/screenshot QR decoding.
- **`MainActivity.java`**: Registers custom Capacitor plugins and configures the Android bridge.
