import type { RecurringBill } from "../types";
import { getBillDueStatus } from "./analytics";
import { formatTZS } from "./format";

const NOTIF_ENABLED_KEY = "keeper_local_notifs_v1";
const BILL_DUE_NOTIFIED_KEY = "keeper_notified_bill_due_v1";

export interface ScheduledBillReminder {
  id: number;
  title: string;
  body: string;
  at: Date;
}

export function buildBillReminderSchedule(
  bills: RecurringBill[],
  now = new Date(),
): ScheduledBillReminder[] {
  const reminders: ScheduledBillReminder[] = [];
  bills.forEach((bill, idx) => {
    const status = getBillDueStatus(bill, now);
    if (!status.nextDueDateISO || !/^\d{4}-\d{2}-\d{2}$/.test(status.nextDueDateISO)) return;
    const [y, m, d] = status.nextDueDateISO.split("-").map(Number);
    const dueDate = new Date(y, m - 1, d);
    const dueLabel =
      status.nextDueDateLabel ??
      dueDate.toLocaleDateString("en-US", { month: "short", day: "numeric" });

    const twoDaysBefore = new Date(y, m - 1, d - 2, 9, 0, 0);
    if (twoDaysBefore.getTime() > now.getTime()) {
      reminders.push({
        id: 2000 + idx * 2,
        title: `Bill due in 2 days: ${bill.title}`,
        body: `${formatTZS(bill.amount)} is due on ${dueLabel}. Open Keeper to mark paid.`,
        at: twoDaysBefore,
      });
    }

    const onDueDay = new Date(y, m - 1, d, 9, 0, 0);
    if (onDueDay.getTime() > now.getTime()) {
      reminders.push({
        id: 2000 + idx * 2 + 1,
        title: `Bill due today: ${bill.title}`,
        body: `${formatTZS(bill.amount)} is due today. Open Keeper to mark paid.`,
        at: onDueDay,
      });
    }
  });
  return reminders;
}

export function shouldNotifyBillDue(
  householdId: string,
  billId: string,
  dueDateISO: string,
  todayISO: string,
): boolean {
  try {
    const raw = localStorage.getItem(BILL_DUE_NOTIFIED_KEY);
    if (!raw) return true;
    const map = JSON.parse(raw) as Record<string, string>;
    return map[`${householdId}:${billId}:${dueDateISO}`] !== todayISO;
  } catch {
    return true;
  }
}

export function markBillDueNotified(
  householdId: string,
  billId: string,
  dueDateISO: string,
  todayISO: string,
): void {
  try {
    const raw = localStorage.getItem(BILL_DUE_NOTIFIED_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    map[`${householdId}:${billId}:${dueDateISO}`] = todayISO;
    const keys = Object.keys(map);
    if (keys.length > 60) {
      for (const oldKey of keys.slice(0, keys.length - 60)) {
        delete map[oldKey];
      }
    }
    localStorage.setItem(BILL_DUE_NOTIFIED_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
}

export type AlertPopupListener = (title: string, body: string) => void;
const alertPopupListeners = new Set<AlertPopupListener>();

export function subscribeToAlertPopups(listener: AlertPopupListener): () => void {
  alertPopupListeners.add(listener);
  return () => {
    alertPopupListeners.delete(listener);
  };
}

export function isNotificationSupported(): boolean {
  return typeof Notification !== "undefined";
}

export function isNotificationsEnabled(): boolean {
  try {
    return localStorage.getItem(NOTIF_ENABLED_KEY) === "1";
  } catch {
    return false;
  }
}

export function setNotificationsEnabled(enabled: boolean): void {
  try {
    if (enabled) localStorage.setItem(NOTIF_ENABLED_KEY, "1");
    else localStorage.removeItem(NOTIF_ENABLED_KEY);
  } catch {
    // Ignore storage errors
  }
}

export async function requestNotificationPermission(): Promise<boolean> {
  if (typeof Notification === "undefined") return false;
  try {
    const perm = await Notification.requestPermission();
    return perm === "granted";
  } catch {
    return false;
  }
}

export async function scheduleBillReminders(_bills: RecurringBill[]): Promise<void> {
  // Scheduled local reminders run on the native Android app
}

export async function notifyHouseholdChange(
  title: string,
  body: string,
  options?: { inAppToast?: boolean },
): Promise<void> {
  if (options?.inAppToast !== false) {
    for (const listener of alertPopupListeners) {
      try {
        listener(title, body);
      } catch {
        // Ignore listener errors
      }
    }
  }
  if (!isNotificationsEnabled()) return;
  if (typeof Notification !== "undefined" && Notification.permission === "granted") {
    try {
      new Notification(title, { body });
    } catch {
      // Ignore web notification errors
    }
  }
}
