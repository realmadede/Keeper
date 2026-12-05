import { supabase } from "./supabase";

const PUSH_TOKEN_STORAGE_KEY = "keeper_fcm_push_token_v1";

export function getStoredPushToken(): string | null {
  try {
    return localStorage.getItem(PUSH_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredPushToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(PUSH_TOKEN_STORAGE_KEY, token);
    else localStorage.removeItem(PUSH_TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export async function savePushTokenForUser(
  userId: string,
  token: string,
  platform: "android" | "ios" | "web" = "android",
): Promise<boolean> {
  const clean = token.trim();
  if (!supabase || !userId || clean.length < 16) return false;
  setStoredPushToken(clean);
  const { error } = await supabase.from("device_push_tokens").upsert(
    {
      user_id: userId,
      token: clean,
      platform,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,token" },
  );
  return !error;
}

export async function unregisterCurrentPushDevice(userId?: string | null): Promise<void> {
  const token = getStoredPushToken();
  setStoredPushToken(null);
  if (!supabase || !token) return;
  try {
    let q = supabase.from("device_push_tokens").delete().eq("token", token);
    if (userId) q = q.eq("user_id", userId);
    await q;
  } catch {
    // Ignore cleanup errors during sign-out or offline mode
  }
}

export async function registerRemotePushForUser(
  _userId: string,
  _options?: { requestPermission?: boolean },
): Promise<boolean> {
  // Native FCM push registration runs on the Android app build
  return false;
}

export function attachRemotePushListeners(_options: {
  userId: string;
  onForegroundPush?: (title: string, body: string) => void;
  onTapTab?: (tab: string) => void;
}): () => void {
  return () => {};
}
