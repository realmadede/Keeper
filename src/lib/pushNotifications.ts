import { Capacitor } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
import {
  clearDeliveredLocalNotifications,
  ensureAlertChannel,
  isNotificationsEnabled,
  setNotificationsEnabled,
} from "./notifications";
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

export type RoommateNudgeResult = "sent" | "rate_limited" | "no_device" | "error";

export async function sendRoommateNudge(params: {
  householdId: string;
  targetUserId: string;
  kind: "contribution" | "bill_payback";
  amount: number;
  billTitle?: string;
}): Promise<RoommateNudgeResult> {
  if (!supabase || !params.householdId || !params.targetUserId || params.amount <= 0) {
    return "error";
  }
  try {
    const { data, error } = await supabase.functions.invoke("send-roommate-nudge", {
      body: params,
    });
    if (error) return "error";
    const status = (data as { status?: string } | null)?.status;
    if (status === "sent") return "sent";
    if (status === "rate_limited") return "rate_limited";
    if (status === "no_device") return "no_device";
    return "error";
  } catch {
    return "error";
  }
}

/**
 * Registers this Android device with Firebase Cloud Messaging (FCM) when permitted.
 * - If `requestPermission` is true (e.g. user tapped "Turn on" in Account), requests OS permission first.
 * - If `requestPermission` is false (on app launch), silently registers when alerts are already enabled
 *   or OS notification permission was already granted.
 */
export async function registerRemotePushForUser(
  userId: string,
  options?: { requestPermission?: boolean },
): Promise<boolean> {
  if (!userId || !Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable("PushNotifications")) {
    return false;
  }
  try {
    const perm = await PushNotifications.checkPermissions();
    let granted = perm.receive === "granted";

    if (!granted && options?.requestPermission) {
      const req = await PushNotifications.requestPermissions();
      granted = req.receive === "granted";
    }

    if (!granted) return false;

    // If user explicitly turned alerts off in Keeper and did not ask to turn them on, respect that
    if (!options?.requestPermission && !isNotificationsEnabled()) {
      return false;
    }

    if (options?.requestPermission) {
      setNotificationsEnabled(true);
    }

    await ensureAlertChannel();

    // Also create channel through PushNotifications so FCM targets keeper_alerts cleanly on Android 8+
    try {
      await PushNotifications.createChannel({
        id: "keeper_alerts",
        name: "Household alerts",
        description: "Pop-up alerts for roommate entries, edits, bills, and contribution reminders",
        importance: 5,
        visibility: 1,
        vibration: true,
        sound: "default",
      });
    } catch {
      // Channel may already exist via LocalNotifications
    }

    await PushNotifications.register();
    return true;
  } catch {
    // Fails safely if google-services.json is not bundled yet
    return false;
  }
}

/**
 * Clears all delivered remote (FCM) and local Keeper notifications from the Android tray
 * when the user opens or returns to the app.
 */
export async function clearDeliveredNotifications(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  await Promise.allSettled([
    Capacitor.isPluginAvailable("PushNotifications")
      ? PushNotifications.removeAllDeliveredNotifications()
      : Promise.resolve(),
    clearDeliveredLocalNotifications(),
  ]);
}

export function attachRemotePushListeners(options: {
  userId: string;
  onForegroundPush?: (title: string, body: string) => void;
  onTapTab?: (tab: string) => void;
}): () => void {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable("PushNotifications")) {
    return () => {};
  }

  let disposed = false;
  const handles: Array<{ remove: () => Promise<void> }> = [];

  const registerListeners = async () => {
    try {
      const regHandle = await PushNotifications.addListener("registration", (token) => {
        if (!disposed && token?.value) {
          void savePushTokenForUser(options.userId, token.value, "android");
        }
      });
      if (disposed) {
        void regHandle.remove();
        return;
      }
      handles.push(regHandle);

      const recvHandle = await PushNotifications.addListener(
        "pushNotificationReceived",
        (notification) => {
          if (disposed) return;
          const title = notification.title?.trim();
          const body = notification.body?.trim();
          if (title && body) {
            options.onForegroundPush?.(title, body);
          }
        },
      );
      if (disposed) {
        void recvHandle.remove();
        return;
      }
      handles.push(recvHandle);

      const actionHandle = await PushNotifications.addListener(
        "pushNotificationActionPerformed",
        (action) => {
          if (disposed) return;
          void clearDeliveredNotifications();
          const tab = action.notification?.data?.tab;
          if (typeof tab === "string" && tab) {
            options.onTapTab?.(tab);
          }
        },
      );
      if (disposed) {
        void actionHandle.remove();
        return;
      }
      handles.push(actionHandle);
    } catch {
      // Ignore if PushNotifications plugin is unavailable
    }
  };

  void registerListeners();

  return () => {
    disposed = true;
    for (const h of handles) {
      void h.remove().catch(() => {});
    }
  };
}
