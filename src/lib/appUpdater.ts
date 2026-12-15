import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { CapacitorUpdater } from "@capgo/capacitor-updater";

export const APP_VERSION =
  (import.meta.env.VITE_APP_VERSION as string | undefined) || "1.6.4";
export const RELEASES_API_URL =
  "https://api.github.com/repos/realmadede/Keeper/releases/latest";
export const ANDROID_APK_URL =
  "https://github.com/realmadede/Keeper/releases/latest/download/Keeper.apk";
export const WEB_BUNDLE_URL =
  "https://github.com/realmadede/Keeper/releases/latest/download/keeper-web.zip";

const DISMISSED_UPDATE_KEY = "keeper_dismissed_update_v1";
const WELCOMED_VERSION_KEY = "keeper_welcomed_version_v1";
const DISMISS_COOLDOWN_MS = 24 * 60 * 60 * 1000;

export interface UpdateReleaseInfo {
  latestVersion: string;
  hasUpdate: boolean;
  changelog: string[];
  downloadUrl: string;
  webBundleUrl?: string | null;
  webBundleChecksum?: string | null;
}

export interface DownloadProgressEvent {
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
}

interface AppUpdaterPlugin {
  canInstallPackages(): Promise<{ granted: boolean }>;
  openInstallPermissionSettings(): Promise<void>;
  downloadAndInstall(options: {
    url: string;
  }): Promise<{ status: "installing" | "needs_permission" }>;
  installCachedApk(): Promise<{ status: "installing" | "needs_permission" }>;
  addListener(
    eventName: "downloadProgress",
    listenerFunc: (event: DownloadProgressEvent) => void,
  ): Promise<PluginListenerHandle>;
}

const NativeAppUpdater = registerPlugin<AppUpdaterPlugin>("AppUpdater");

export function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, "").split(".").map((n) => Number(n) || 0);
  const pb = b.replace(/^v/i, "").split(".").map((n) => Number(n) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function isMajorOrMinorUpgrade(
  previousVersion: string | null,
  currentVersion: string,
): boolean {
  if (!previousVersion) return true;
  const prev = previousVersion.replace(/^v/i, "").split(".").map((n) => Number(n) || 0);
  const curr = currentVersion.replace(/^v/i, "").split(".").map((n) => Number(n) || 0);
  return (curr[0] ?? 0) !== (prev[0] ?? 0) || (curr[1] ?? 0) !== (prev[1] ?? 0);
}

export function parseReleaseChangelog(body: string | null | undefined): string[] {
  if (!body || !body.trim()) {
    return ["Keeper is faster and more reliable."];
  }
  const lines = body
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .filter(
      (line) =>
        !/^latest keeper android apk/i.test(line) &&
        !/^build type:/i.test(line) &&
        !/^what'?s new/i.test(line) &&
        !/^#{1,3}\s*/.test(line),
    )
    .map((line) => line.replace(/^[-*•]\s+/, "").trim())
    .filter((line) => line.length >= 4);

  if (lines.length === 0) {
    return ["Keeper is faster and more reliable."];
  }
  return lines.slice(0, 3);
}

export function isUpdateDismissed(version: string, nowMs = Date.now()): boolean {
  try {
    const raw = localStorage.getItem(DISMISSED_UPDATE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { version?: string; at?: number };
    if (parsed.version !== version) return false;
    return typeof parsed.at === "number" && nowMs - parsed.at < DISMISS_COOLDOWN_MS;
  } catch {
    return false;
  }
}

export function dismissUpdateVersion(version: string, nowMs = Date.now()): void {
  try {
    localStorage.setItem(DISMISSED_UPDATE_KEY, JSON.stringify({ version, at: nowMs }));
  } catch {
    // Ignore storage errors
  }
}

export function getLastWelcomedVersion(): string | null {
  try {
    return localStorage.getItem(WELCOMED_VERSION_KEY);
  } catch {
    return null;
  }
}

export function markVersionWelcomed(version: string): void {
  try {
    localStorage.setItem(WELCOMED_VERSION_KEY, version);
  } catch {
    // Ignore storage errors
  }
}

export async function checkLatestRelease(): Promise<UpdateReleaseInfo> {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? globalThis.setTimeout(() => controller.abort(), 6_000) : null;
  let res: Response;
  try {
    res = await fetch(RELEASES_API_URL, {
      headers: { Accept: "application/vnd.github+json" },
      signal: controller?.signal,
    });
  } finally {
    if (timer !== null) globalThis.clearTimeout(timer);
  }
  if (!res.ok) throw new Error(`Release lookup failed (${res.status})`);
  const data = (await res.json()) as {
    name?: string;
    tag_name?: string;
    body?: string;
    assets?: Array<{ name?: string; browser_download_url?: string; digest?: string | null }>;
  };

  const match = (data.name ?? data.tag_name ?? "").match(/v?(\d+\.\d+\.\d+)/i);
  const latestVersion = match ? match[1] : APP_VERSION;
  const apkAsset = data.assets?.find((a) => a.name?.toLowerCase().endsWith(".apk"));
  const zipAsset = data.assets?.find((a) => a.name?.toLowerCase().endsWith(".zip"));
  const downloadUrl = apkAsset?.browser_download_url || ANDROID_APK_URL;
  const webBundleUrl = zipAsset?.browser_download_url || null;
  const rawDigest = typeof zipAsset?.digest === "string" ? zipAsset.digest.trim() : "";
  const webBundleChecksum = /^[0-9a-f]{64}$/i.test(rawDigest.replace(/^sha256:/i, ""))
    ? rawDigest.replace(/^sha256:/i, "").toLowerCase()
    : null;
  const changelog = parseReleaseChangelog(data.body);

  return {
    latestVersion,
    hasUpdate: compareSemver(latestVersion, APP_VERSION) > 0,
    changelog,
    downloadUrl,
    webBundleUrl,
    webBundleChecksum,
  };
}

export function isNativeAndroidUpdaterAvailable(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}

/**
 * Signals to @capgo/capacitor-updater that the current web bundle booted cleanly
 * so it is locked in and won't roll back on next launch.
 */
export function notifyOtaAppReady(): void {
  if (!isNativeAndroidUpdaterAvailable()) return;
  void CapacitorUpdater.notifyAppReady().catch(() => {});
}

/**
 * Downloads the lightweight OTA web bundle zip in the background without restarting.
 */
export async function downloadOtaWebBundle(
  url: string,
  version: string,
  checksum: string,
  onProgress?: (event: DownloadProgressEvent) => void,
): Promise<{ id: string; version: string }> {
  if (!isNativeAndroidUpdaterAvailable()) {
    throw new Error("OTA updater is only available on native Android.");
  }
  if (!checksum) {
    throw new Error("OTA bundle SHA-256 checksum is required.");
  }
  let listener: PluginListenerHandle | null = null;
  try {
    if (onProgress) {
      listener = await CapacitorUpdater.addListener("download", (event) => {
        onProgress({
          percent: Math.max(0, Math.min(100, Math.round(event.percent ?? 0))),
          downloadedBytes: 0,
          totalBytes: 0,
        });
      });
    }
    const bundle = await CapacitorUpdater.download({ url, version, checksum });
    onProgress?.({ percent: 100, downloadedBytes: 0, totalBytes: 0 });
    return { id: bundle.id, version };
  } finally {
    if (listener) {
      await listener.remove().catch(() => {});
    }
  }
}

/**
 * Switches immediately to an already-downloaded OTA web bundle.
 */
export async function activateOtaBundle(bundleId: string): Promise<void> {
  if (!isNativeAndroidUpdaterAvailable()) return;
  await CapacitorUpdater.set({ id: bundleId });
}

/**
 * Downloads the lightweight OTA web bundle zip and switches to it immediately
 * without triggering an Android APK reinstall popup.
 */
export async function applyOtaWebUpdate(
  url: string,
  version: string,
  checksum: string,
  onProgress: (event: DownloadProgressEvent) => void,
): Promise<void> {
  const bundle = await downloadOtaWebBundle(url, version, checksum, onProgress);
  await activateOtaBundle(bundle.id);
}

export async function downloadAndInstallNativeUpdate(
  url: string,
  onProgress: (event: DownloadProgressEvent) => void,
): Promise<"installing" | "needs_permission"> {
  if (!isNativeAndroidUpdaterAvailable()) {
    window.open(url, "_blank", "noopener,noreferrer");
    return "installing";
  }

  let listener: PluginListenerHandle | null = null;
  try {
    listener = await NativeAppUpdater.addListener("downloadProgress", onProgress);
    const result = await NativeAppUpdater.downloadAndInstall({ url });
    return result.status;
  } finally {
    if (listener) {
      await listener.remove().catch(() => {});
    }
  }
}

export async function openInstallPermissionSettings(): Promise<void> {
  if (!isNativeAndroidUpdaterAvailable()) return;
  await NativeAppUpdater.openInstallPermissionSettings();
}

export async function canInstallPackages(): Promise<boolean> {
  if (!isNativeAndroidUpdaterAvailable()) return true;
  const res = await NativeAppUpdater.canInstallPackages();
  return res.granted;
}

export async function installCachedApk(): Promise<"installing" | "needs_permission"> {
  if (!isNativeAndroidUpdaterAvailable()) return "installing";
  const res = await NativeAppUpdater.installCachedApk();
  return res.status;
}

export function formatBytesMB(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
