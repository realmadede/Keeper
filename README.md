# Keeper

**Shared household budget and ledger for roommates in Tanzania (TZS).**

Keeper runs on the **Web** (`main` branch, deployed on Vercel with [Glisse](https://github.com/0kzh/glisse) Liquid Glass controls) and as a standalone **Android APK** (`Android` branch, built with Capacitor and lightweight CSS glass). It is powered by **React 19**, **TypeScript**, **Tailwind CSS v4**, and **Supabase** (Auth, PostgreSQL, Row-Level Security, Realtime, and Edge Functions with Firebase Cloud Messaging).

---

## Table of Contents

- [Documentation](#documentation)
- [Features](#features)
  - [Household Budgeting & Ledger](#household-budgeting--ledger)
  - [Record & Payback Safety](#record--payback-safety)
  - [Verifiable PDF Statements & QR Scanner](#verifiable-pdf-statements--qr-scanner)
  - [Push Notifications & Automated Reminders](#push-notifications--automated-reminders)
  - [Web vs. Android Experience](#web-vs-android-experience)
- [Repository Layout](#repository-layout)
- [Setup & Self-Hosting](#setup--self-hosting)
  - [Option A: Local Demo Mode (No Backend)](#option-a-local-demo-mode-no-backend)
  - [Option B: Connect Supabase & Deploy on Vercel](#option-b-connect-supabase--deploy-on-vercel)
- [Android App (`Android` Branch)](#android-app-android-branch)
- [Security Architecture](#security-architecture)
- [Verification](#verification)

---

## Documentation

| Guide | Covers |
| --- | --- |
| [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) | Branch model (`main` vs. `Android`), module map, accounting rules, and native Android plugins |
| [`docs/BACKEND.md`](./docs/BACKEND.md) | Supabase schema, RLS policies, Option A triggers, Edge Functions, FCM push, and `pg_cron` reminders |
| [`docs/RELEASE.md`](./docs/RELEASE.md) | Web CI/CD, signed Android APK builds, GitHub secrets, `RELEASE_NOTES.md`, and `min_app_version` rollout |
| [`AGENTS.md`](./AGENTS.md) / [`GEMINI.md`](./GEMINI.md) | Engineering and AI coding guidelines (with [`EXAMPLES.md`](./EXAMPLES.md)) |

---

## Features

### Household Budgeting & Ledger
- **Private Households & Apple Wallet-Style House Key Pass**: Create a shared house or join using an 8-character House Key, scannable QR pass, or `?join=CODE` invite link.
- **Email & Google Sign-In**: Sign in with email/password or Google OAuth, with custom recovery emails ([`supabase/templates/recovery.html`](./supabase/templates/recovery.html)).
- **Obsidian & Brass Home Hero + Spend Trajectory Forecast**: Glance at **Cash on hand**, embedded budget pace bar, and roommate share status dots in one centerpiece card. Inspect **Spending** (stacked category share) and **Forecast** (interactive Champagne Brass cumulative spend curve with touch/pointer scrubbing, budget ceiling line, daily pace, projected total, and safe daily spend left) inside **Home -> Insights**.
- **Weekly & Monthly Budget Cycles (Custom Start Day)**: Switch between **Weekly** (custom weekday start, e.g. Saturday) and **Monthly** (custom start day `1st`–`28th`, e.g. `26th`) inside **Plan -> Budget & cycle**. Enter each member's share once and Keeper automatically calculates the total house budget (`members × share`). When on Weekly, a lump-sum contribution (`>= 4×` weekly share) triggers a 1-tap Liquid Glass suggestion to switch to Monthly.
- **Advance Credit, Carry-Over & Shortfalls**: Overpayments carry forward cleanly into the next weekly or monthly cycle (`carryOverCredit`, `appliedAdvanceCredit`, and `reservedForFutureWeeks`) without inflating the current period. Includes 1-tap **Remind** for other roommates (never shown on your own row), one-time weekly boosts, overspend recovery plans, and applying leftover cash to lower shares.
- **3-Second Quick-Add & Date-Grouped Activity**: Record entries with a centered hero TZS amount, quick-amount chips, 1-tap frequent picks, a 4-column category grid, and single-entry **`Own pocket`** funding (`funding_source = 'own_pocket'`). Browse date-grouped transactions (`Today`, `Yesterday`, `Dec 28`) with a clean Entry Detail modal, a compact Filter sheet, and a `⋯` PDF/Verify menu.
- **Recurring Bills, House Needs & Borrow/Repay**: Track recurring bills, Apple Reminders-style house needs, household pool/roommate loans (`HouseholdLoans`), and pairwise settlements prioritized at the top of **House -> Settle up**.
- **Household Activity Log**: Permanently logs edits (with old and new amounts), deletions, budget updates, member changes, invite rotations, and backup restores in **House -> Activity log**.

### Record & Payback Safety
- **Delete Confirmations Everywhere**: Deleting any house need, recurring bill, or ledger transaction opens a confirmation dialog (`ConfirmDeleteModal`). Pending need deletion is separated from `Mark bought` (tap the item title to reveal `Remove`) to prevent accidental taps.
- **Payer-Only Payback Settlement**: Only the roommate who paid (`paid_by`) can mark a share settled on single-payer bills, bought needs, and `Who owes whom` — enforced in both the UI and a Postgres `BEFORE UPDATE` trigger.
- **Debtor Delete Protection**: Debtors cannot delete active single-payer paid bills or bought needs (enforced via Postgres RLS). If a payer or admin deletes one with unsettled paybacks, the confirmation modal explicitly warns how many roommates still owe.
- **24-Hour Transaction Lock**: Ledger entries can only be edited or deleted by the roommate who recorded them within 24 hours; older entries show a `Locked` badge and are protected by RLS.

### Verifiable PDF Statements & QR Scanner
- **PDF Ledger Statements**: Export filtered ledger records as a self-contained A4 PDF featuring the Keeper vector logo, summary totals (accounting for `own_pocket` entries), and a unique verification QR code (`KPR-XXXX-XXXX` + SHA-256 content digest).
- **In-App Verification (Camera, Screenshot, or Manual Code)**: Tap **Verify** in **Ledger** to verify authenticity against live household records. Android uses native **Google ML Kit** (`QrScannerPlugin.java`, with auto-zoom, flashlight, and offline screenshot decoding); Web uses rear camera + image picker (`BarcodeDetector` with lazy-loaded `jsqr` fallback).

### Push Notifications & Automated Reminders
- **Instant Roommate Push Alerts (`send-household-push`)**: Database triggers fire real-time FCM v1 notifications when a roommate adds, edits, or deletes a transaction, house need, or recurring bill.
- **Automated Daily Reminders (`send-contribution-reminders`)**: Scheduled via `pg_cron` (East Africa Time):
  - **Recurring bills**: 2 days before due, due today, and 1 day overdue.
  - **Unpaid weekly shares**: Every 2 days (days 2, 4, and 6 of the household's week cycle), factoring in multi-week advance credit, shortfalls, and `own_pocket` expenses.
  - **Overdue paybacks**: Every 3 days (day 3, 6, 9, ...) for unsettled single-payer bills and bought needs, notifying each debtor who still owes plus a concise digest to the roommate who is owed.
- **1-Tap Roommate Nudge (`send-roommate-nudge`)**: Manually nudge a roommate directly from the weekly pool or payback card.

### Web vs. Android Experience
- **Keeper Web (`main`)**: Always **Warm Stone Light Mode**, using **Glisse** (`glisse@1.0.2`) Liquid Glass controls, a 2-column desktop **Home** (`HomeHeroCard` + `HomeInsightsCard`), collapsible **`WebSidebar`** (`Home`, `Activity`, `Plan`, `House` + Profile Avatar footer for **Account**), **Display** (`Text size`), **Security & data** (`Active sessions -> Log out others` and encrypted `.keeper` backup export/check/restore), a **Keeper for Android** download card, and the live top-bar Notifications Inbox.
- **Keeper Android (`Android`)**: Spacious **4-tab floating Liquid Glass dock** (`Home`, `Activity`, `Plan`, `House` + detached Brass `+` FAB), **Account** in the top-right Profile Avatar, pull-to-refresh syncing, **Light / Dark (Matte Obsidian & Champagne Brass) / System** appearance mode with native Android DayNight theme & live OS night-mode bridge, 3-slide onboarding, **4-digit PIN lock** with configurable auto-lock delay (`Immediately`, `1 min`, `5 min`), **fingerprint/face unlock**, **offline cache & `Pending sync` queue**, **Moving to a new phone** transfer flow, native **FCM push alerts**, and an **in-app APK updater** (`AppUpdaterPlugin.java`).
- **Text Size Engine (Both Platforms)**: Switch between **Small (`92%`)**, **Normal (`100%`)**, and **Large (`110%`)** in **Account** with a live preview before applying.

---

## Repository Layout

```text
Keeper/
├── docs/                  # Architecture, backend, and release guides
├── src/
│   ├── components/        # Views, modals, charts, and Apple-minimal UI controls
│   ├── hooks/             # useKeeperStore (state, Supabase sync, offline queue, guards)
│   ├── lib/               # Analytics, recordGuards, PDF/QR, backup encryption, updater, tests
│   └── types.ts           # Shared TypeScript models & funding-source helpers
├── supabase/
│   ├── functions/         # Edge Functions: send-household-push, send-contribution-reminders,
│   │                      # send-roommate-nudge, _shared/fcm.ts
│   ├── migrations/        # Ordered PostgreSQL migrations (source of truth)
│   ├── templates/         # Auth email templates (recovery.html)
│   └── schema.sql         # Consolidated full schema for manual SQL Editor setup
├── android/               # Capacitor Android project & native Java plugins (Android branch)
├── .github/workflows/     # ci-cd.yml (Web) and android-apk.yml (Android APK)
└── RELEASE_NOTES.md       # Plain-language changelog published on Android GitHub Releases
```

---

## Setup & Self-Hosting

### Option A: Local Demo Mode (No Backend)

```bash
npm install
npm run dev
```

Open `http://localhost:5173` and click **Preview demo household**. Demo data is stored locally in `localStorage`.

### Option B: Connect Supabase & Deploy on Vercel

1. **Create a Supabase project** at [supabase.com](https://supabase.com).
2. **Apply the database schema** using either:
   - **Git Migrations (Recommended)**: Connect this repo so Supabase applies [`supabase/migrations/`](./supabase/migrations/) via [`supabase/config.toml`](./supabase/config.toml).
   - **Manual SQL Editor**: Paste [`supabase/schema.sql`](./supabase/schema.sql) into the Supabase SQL Editor and run it.
3. **Auth settings**: Turn off **Confirm email** under **Authentication -> Providers -> Email** if you want immediate entry after sign-up. Optionally configure Google OAuth and set your **Site URL**.
4. **Local `.env`**:
   ```bash
   cp .env.example .env
   ```
   ```env
   VITE_SUPABASE_URL=https://your-project-id.supabase.co
   VITE_SUPABASE_ANON_KEY=your-public-anon-key
   ```
5. **Deploy on Vercel**: Import the repo with Root Directory `./`, add the two `VITE_SUPABASE_*` environment variables, and deploy. Security headers and SPA routing live in [`vercel.json`](./vercel.json).
6. **Optional Push Notifications**: Follow [`docs/BACKEND.md`](./docs/BACKEND.md#push-notifications--edge-functions) to deploy the three Edge Functions, configure `FIREBASE_SERVICE_ACCOUNT_JSON`, and enable daily `pg_cron` reminders.

---

## Android App (`Android` Branch)

Keeper's standalone Android app lives on the [`Android`](https://github.com/realmadede/Keeper/tree/Android) branch and publishes signed release APKs to the `android-latest` GitHub Release whenever changes are pushed to `Android`.

- **Native Plugins**: `AppUpdaterPlugin.java` (in-app APK download & install), `PdfExporterPlugin.java` (Downloads + Share sheet), and `QrScannerPlugin.java` (Google ML Kit QR scanner).
- **Required GitHub Actions Secrets**: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`, and `GOOGLE_SERVICES_JSON_B64` (for FCM remote push).
- **Local Android Build**:
  ```bash
  git checkout Android
  npm ci
  ANDROID_HOME=$HOME/Android/Sdk npm run android:apk
  npm run android:install
  ```

See [`docs/RELEASE.md`](./docs/RELEASE.md) for the full release checklist and `app_config.min_app_version` update flow.

---

## Security Architecture

- **Household-Locked Row-Level Security (RLS)**: Enabled across all application tables (`profiles`, `households`, `household_members`, `transactions`, `household_needs`, `recurring_bills`, `bill_payments`, `statement_verifications`, `household_activity_logs`, `invite_join_attempts`, `app_feedback`, `app_config`, `device_push_tokens`, `push_reminder_log`, `push_dispatch_config`).
- **Option A Data Integrity Guards**:
  - `transactions` `UPDATE` and `DELETE` are restricted by RLS to `recorded_by = auth.uid()` within a 24-hour grace window.
  - `private.guard_settlement_changes()` blocks non-payers from mutating `settled_by` on single-payer bills and bought needs.
  - `household_needs` and `recurring_bills` `DELETE` policies prevent debtors from deleting active single-payer items.
- **Rate Limiting & Audit Immutability**: `join_household_by_code()` blocks brute-force invite guesses after 5 failed attempts in 15 minutes (8-character key, $32^8 \approx 1.1\times 10^{12}$ combinations). `guard_transaction_insert()` limits writes to 30 entries per 10 minutes per user. `household_activity_logs` permits only `SELECT` and `INSERT`.
- **Client Hardening**: Supabase PKCE auth (`flowType: "pkce"`), on-device PBKDF2-SHA256 (150,000 iterations) + AES-256-GCM `.keeper` backup encryption, and strict CSP/security headers in [`vercel.json`](./vercel.json).

---

## Verification

```bash
npm run typecheck   # TypeScript strict check
npm test            # Vitest suite (analytics, appUpdater, backup, export, fontScale, inbox,
                    # notifications, offlineQueue, overspendPlan, pdfStatement,
                    # pushNotifications, recordGuards, security, theme)
npm run build       # Production Vite bundle
```

Engineering guidelines live in [`AGENTS.md`](./AGENTS.md), [`GEMINI.md`](./GEMINI.md), and [`EXAMPLES.md`](./EXAMPLES.md).
