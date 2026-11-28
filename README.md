# Keeper

**Shared household budget and ledger for roommates in Tanzania (TZS).**

Keeper runs on the web (`main` branch) and as a standalone Android APK (`Android` branch, built with Capacitor). It uses **React 19**, **TypeScript**, **Tailwind CSS v4**, **[Glisse](https://github.com/0kzh/glisse)** Liquid Glass controls, and **Supabase** (Auth, PostgreSQL, Row-Level Security, and Realtime).

---

## Features

### Household Budgeting & Ledger
- **Private Households & 8-Character Invite Keys**: Create a household or join with an 8-character key, QR code, or `?join=CODE` link.
- **Email & Google Sign-In**: Sign in with email/password or Google OAuth, with custom recovery emails ([`supabase/templates/recovery.html`](./supabase/templates/recovery.html)).
- **Weekly & Monthly Views (`W1-W5`)**: Switch across `This Week`, `Last Week`, `2 Weeks Ago`, `This Month`, and `Last Month`, plus an end-of-month recap comparing this month against last month with 1-tap monthly PDF export.
- **Carry-Over Pool, Advance Credit & Shortfalls**: Tracks both the active period's remaining balance and all-time Cash on Hand. Early payments carry forward as advance credit; shortfalls carry into the next week with a 1-tap **Remind** button. Supports one-time weekly boosts, overspend recovery plans, and applying leftover cash to lower the next week's shares.
- **Recurring Bills & House Needs**: Track monthly or multi-month bills and shared shopping needs (with added dates and bought-date picker), split equally or track 1-member paybacks (`Who owes whom`), and optionally use leftover pool cash.
- **Household Activity Log**: Records edits (with old and new amounts), deleted entries, budget updates, removed bills, member changes, invite rotations, and backup restores in **House → Activity log**.

### Verifiable PDF Statements & Built-In QR Scanner
- **PDF Ledger Statements**: Export filtered ledger records as a clean PDF featuring the Keeper vector logo, summary totals, and a unique verification QR code (`KPR-XXXX-XXXX` + SHA-256 content digest).
- **In-App Verification (Camera, Screenshot, or Manual Code)**: Tap **Verify** in **Ledger** to check whether a PDF is genuine and still matches live records. Android uses **Google ML Kit** (QR auto-zoom, low-light flashlight, and offline screenshot decoding); Web uses live rear camera + image picker (`BarcodeDetector` with lazy-loaded `jsqr` fallback). Verification is household-locked via RLS.

### Security, Offline Mode & Accessibility
- **Offline-First & Live Alerts**: Loads cached household records without internet, queues offline entries (`Pending sync`), and sends real-time Android heads-up notifications and live in-app banners for roommate entries, needs, and bills.
- **4-Digit PIN Lock, Biometrics & Auto-Lock Timer**: Banking-style circular keypad with wrong-PIN shake feedback, optional fingerprint/face unlock, and configurable auto-lock delay (`Immediately`, `1 min`, `5 min`).
- **Phone Transfer & Theft Safety**: In **Account**, sign out all other devices in one tap if a phone is lost or stolen, walk through a 3-step phone transfer checklist, save or verify PBKDF2 + AES-256-GCM encrypted `.keeper` backups, and let admins restore missing records from a backup without creating duplicates.
- **Text Size Engine**: Switch between **Small (`92%`)**, **Normal (`100%`)**, and **Large (`110%`)** in **Account** with a live preview before applying. Uses text-only typography token scaling so card layouts never shift or overlap.

---

## Android App (`Android` Branch)

Keeper's standalone Android app lives on the [`Android`](https://github.com/realmadede/Keeper/tree/Android) branch:

- **Native Android Experience**: 3-slide onboarding, custom Keeper launcher icon, deep links (`app.keeper.household://`), hardware Back button support, heads-up notification channel (`keeper_alerts`), native PDF/backup saving to Downloads + Share sheet (`PdfExporterPlugin.java`), and native Google ML Kit QR scanning (`QrScannerPlugin.java`).
- **Signed Release APKs via GitHub Actions**: Pushes to `Android` build a signed `Keeper.apk` (`.github/workflows/android-apk.yml`), read plain-language changelog notes from `RELEASE_NOTES.md`, and publish to GitHub Releases.
- **Remote Minimum Version Gate**: Raising `min_app_version` in Supabase's `app_config` table prompts older APKs to update.
- **Required GitHub Actions Secrets**:
  - `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`
  - `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`
- **Local Android build**:
  ```bash
  git checkout Android
  npm ci
  ANDROID_HOME=$HOME/Android/Sdk npm run android:apk
  npm run android:install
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
   - **Git Migrations**: Connect this repo so Supabase applies [`supabase/migrations/`](./supabase/migrations/) via [`supabase/config.toml`](./supabase/config.toml).
   - **Manual SQL Editor**: Paste [`supabase/schema.sql`](./supabase/schema.sql) into the Supabase SQL Editor and run it.
3. **Auth settings**: Turn off **Confirm email** under **Authentication → Providers → Email** if you want immediate entry after sign-up. Optionally configure Google OAuth and set your **Site URL**.
4. **Local `.env`**:
   ```bash
   cp .env.example .env
   ```
   ```env
   VITE_SUPABASE_URL=https://your-project-id.supabase.co
   VITE_SUPABASE_ANON_KEY=your-public-anon-key
   ```
5. **Deploy on Vercel**: Import the repo with Root Directory `./`, add the two `VITE_SUPABASE_*` environment variables, and deploy. Security headers and SPA routing live in [`vercel.json`](./vercel.json).

---

## Security Architecture

- **Household-Locked Row-Level Security (RLS)**: Enabled on every table (`profiles`, `households`, `household_members`, `transactions`, `household_needs`, `recurring_bills`, `bill_payments`, `statement_verifications`, `household_activity_logs`, `invite_join_attempts`, `app_feedback`, `app_config`). Members can only access records belonging to their own household.
- **Rate Limiting**: `join_household_by_code()` blocks invite brute-forcing after 5 failed guesses in 15 minutes (8-character key, $32^8 \approx 1.1\times 10^{12}$ combinations). `guard_transaction_insert()` limits writes to 30 transactions per 10 minutes per user and checks `paid_by` membership.
- **Server-Side Audit Protection**: `guard_transaction_update()` locks `id`, `household_id`, `recorded_by`, and `created_at` on the server and stamps `updated_at = now()`. `household_activity_logs` allows only `SELECT` and `INSERT` (no editing or deleting audit rows).
- **Client Hardening**: Supabase PKCE auth (`flowType: "pkce"`), on-device AES-256-GCM backup encryption (`PBKDF2-SHA256`, 150,000 iterations), and strict CSP/security headers in [`vercel.json`](./vercel.json).

---

## Verification

```bash
npm run typecheck   # TypeScript strict check
npm test            # Vitest suite (analytics, backup, export, fontScale, notifications, offlineQueue, overspendPlan, pdfStatement, security)
npm run build       # Production Vite bundle
```

Engineering guidelines live in [`AGENTS.md`](./AGENTS.md), [`GEMINI.md`](./GEMINI.md), and [`EXAMPLES.md`](./EXAMPLES.md).
