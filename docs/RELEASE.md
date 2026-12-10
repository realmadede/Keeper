# Keeper Release & Deployment Guide

## Table of Contents

- [Web Deployment (`main` Branch)](#web-deployment-main-branch)
- [Android APK Release (`Android` Branch)](#android-apk-release-android-branch)
- [Required GitHub Actions Secrets](#required-github-actions-secrets)
- [Updating the Android Minimum Version Gate](#updating-the-android-minimum-version-gate)
- [Release Checklist](#release-checklist)

---

## Web Deployment (`main` Branch)

Every push or pull request to `main` runs [`.github/workflows/ci-cd.yml`](../.github/workflows/ci-cd.yml):

1. **CI Job (`Typecheck, Test & Build`)**: Installs dependencies (`npm ci`), runs `npm run typecheck`, `npm test`, and `npm run build` with `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
2. **CD Job (`Deploy to Vercel`)**: On pushes to `main` (when Vercel secrets are configured), builds and deploys the production bundle to Vercel with the CSP headers and SPA rewrites defined in [`vercel.json`](../vercel.json).

---

## Android APK Release (`Android` Branch)

Every push to `Android` (or manual workflow dispatch) runs [`.github/workflows/android-apk.yml`](../.github/workflows/android-apk.yml):

1. Reads the version from `package.json` (`APP_VERSION`) and uses `github.run_number` as `versionCode`.
2. Builds the web bundle with `VITE_APP_VERSION=$APP_VERSION`.
3. Decodes `GOOGLE_SERVICES_JSON_B64` into `android/app/google-services.json` (when set) for Firebase Cloud Messaging.
4. Runs `npx cap sync android`.
5. Decodes `ANDROID_KEYSTORE_BASE64`, builds a signed release APK (`./gradlew assembleRelease`), and removes the temporary keystore file. (Falls back to a debug APK if keystore secrets are omitted.)
6. Publishes `Keeper.apk` to the **`android-latest`** GitHub Release with the title `Keeper Android App (vX.Y.Z)` and changelog notes read from [`RELEASE_NOTES.md`](../RELEASE_NOTES.md).

Direct download URL used across the web app and in-app updater:

```text
https://github.com/realmadede/Keeper/releases/latest/download/Keeper.apk
```

---

## Required GitHub Actions Secrets

| Secret | Used By | Purpose |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | Web CI & Android APK | Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | Web CI & Android APK | Supabase public anon key |
| `ANDROID_KEYSTORE_BASE64` | Android APK | Base64-encoded release `.jks` keystore |
| `ANDROID_KEYSTORE_PASSWORD` | Android APK | Keystore password |
| `ANDROID_KEY_ALIAS` | Android APK | Key alias inside keystore |
| `ANDROID_KEY_PASSWORD` | Android APK | Private key password |
| `GOOGLE_SERVICES_JSON_B64` | Android APK | Base64-encoded Firebase `google-services.json` for FCM push |
| `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` | Web CD (optional) | Automated Vercel deployment from GitHub Actions |

Keep local signing keystores, `google-services.json`, and service account keys inside the gitignored `secrets/` directory only — never commit them to git.

---

## Updating the Android Minimum Version Gate

Keeper checks `public.app_config.min_app_version` on startup so older Android installs prompt users to update via `AppUpdaterPlugin`.

**Important ordering rule:** Never raise `min_app_version` until the new signed `Keeper.apk` is confirmed live on the `android-latest` GitHub Release. Otherwise, users get prompted to update before the new APK is downloadable.

1. Confirm the release title matches the new version:
   ```bash
   curl -fsSL -H "Accept: application/vnd.github+json" \
     https://api.github.com/repos/realmadede/Keeper/releases/latest
   ```
2. Update `public.app_config` in Supabase:
   ```sql
   update public.app_config
   set min_app_version = '1.5.1',
       update_message = 'Short plain-language summary of what changed.',
       updated_at = now()
   where id = 1;
   ```

---

## Release Checklist

1. **Backend first (if schema or Edge Functions changed)**: Apply migrations in `supabase/migrations/`, mirror them in `supabase/schema.sql`, and deploy updated Edge Functions.
2. **Bump versions**:
   - `Android`: `package.json`, `package-lock.json`, `android/app/build.gradle` (`versionName`), `src/lib/appUpdater.ts` (`APP_VERSION`), and `RELEASE_NOTES.md`.
   - `main`: `package.json`, `package-lock.json`, and `src/components/SupportAndAboutCard.tsx` (`APP_VERSION`).
3. **Verify both branches**:
   ```bash
   npm ci
   npm run typecheck
   npm test
   npm run build
   ```
4. **Push `Android` and `main`**, confirm `Keeper Android App (vX.Y.Z)` is published on `android-latest`, and then update `public.app_config.min_app_version`.
