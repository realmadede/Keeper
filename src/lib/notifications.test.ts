import { describe, expect, it, vi } from "vitest";
import type { RecurringBill } from "../types";
import {
  buildBillReminderSchedule,
  isNotificationsEnabled,
  markBillDueNotified,
  notifyHouseholdChange,
  setNotificationsEnabled,
  shouldNotifyBillDue,
  subscribeToAlertPopups,
} from "./notifications";

function installMockLocalStorage() {
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    },
    configurable: true,
  });
}

describe("notifications", () => {
  it("toggles notification preference cleanly", () => {
    installMockLocalStorage();
    expect(isNotificationsEnabled()).toBe(false);
    setNotificationsEnabled(true);
    expect(isNotificationsEnabled()).toBe(true);
    setNotificationsEnabled(false);
    expect(isNotificationsEnabled()).toBe(false);
  });

  it("emits live in-app alert popups and respects inAppToast: false", async () => {
    installMockLocalStorage();
    const received: Array<{ title: string; body: string }> = [];
    const unsubscribe = subscribeToAlertPopups((title, body) => {
      received.push({ title, body });
    });

    await notifyHouseholdChange("New house need", "Cooking gas · Est. TZS 25,000");
    expect(received).toEqual([
      { title: "New house need", body: "Cooking gas · Est. TZS 25,000" },
    ]);

    await notifyHouseholdChange("Weekly budget exceeded", "Overspent", { inAppToast: false });
    expect(received).toHaveLength(1);

    unsubscribe();
    await notifyHouseholdChange("Bill updated", "TZS 30,000 · Wi-Fi");
    expect(received).toHaveLength(1);
  });

  it("fires browser Notification when enabled and granted", async () => {
    installMockLocalStorage();
    setNotificationsEnabled(true);
    const ctor = vi.fn();
    class MockNotification {
      static permission = "granted";
      constructor(title: string, opts?: NotificationOptions) {
        ctor(title, opts);
      }
    }
    Object.defineProperty(globalThis, "Notification", {
      value: MockNotification,
      configurable: true,
    });

    await notifyHouseholdChange("New household entry", "TZS 15,000 · Groceries");
    expect(ctor).toHaveBeenCalledWith("New household entry", {
      body: "TZS 15,000 · Groceries",
    });
  });

  it("schedules 2-day and due-day reminders for already-paid bills pointing to next cycle", () => {
    const paidNovBill: RecurringBill = {
      id: "b1",
      household_id: "h1",
      created_by: "u1",
      title: "Wi-Fi",
      amount: 70000,
      category: "wifi_internet",
      due_day: 5,
      interval_months: 1,
      last_paid_month: "2026-11",
      created_at: "2026-11-05T08:00:00Z",
    };

    // On Nov 20, even though paid for Nov, reminders for Dec 3 (9am) & Dec 5 (9am) are scheduled
    const novReminders = buildBillReminderSchedule([paidNovBill], new Date(2026, 10, 20, 10, 0, 0));
    expect(novReminders).toHaveLength(2);
    expect(novReminders[0].title).toBe("Bill due in 2 days: Wi-Fi");
    expect(novReminders[0].at.getMonth()).toBe(11);
    expect(novReminders[0].at.getDate()).toBe(3);
    expect(novReminders[0].at.getHours()).toBe(9);
    expect(novReminders[1].title).toBe("Bill due today: Wi-Fi");
    expect(novReminders[1].at.getMonth()).toBe(11);
    expect(novReminders[1].at.getDate()).toBe(5);
    expect(novReminders[1].at.getHours()).toBe(9);

    // Once marked paid on Dec 5, reminders immediately advance to Jan 3 & Jan 5, 2027
    const paidDecBill: RecurringBill = { ...paidNovBill, last_paid_month: "2026-12" };
    const decReminders = buildBillReminderSchedule([paidDecBill], new Date(2026, 11, 5, 9, 30, 0));
    expect(decReminders).toHaveLength(2);
    expect(decReminders[0].at.getFullYear()).toBe(2027);
    expect(decReminders[0].at.getMonth()).toBe(0);
    expect(decReminders[0].at.getDate()).toBe(3);
    expect(decReminders[1].at.getDate()).toBe(5);
  });

  it("deduplicates live due-bill popups per bill, due date, and day", () => {
    installMockLocalStorage();
    expect(shouldNotifyBillDue("h1", "b1", "2026-12-05", "2026-12-05")).toBe(true);
    markBillDueNotified("h1", "b1", "2026-12-05", "2026-12-05");
    expect(shouldNotifyBillDue("h1", "b1", "2026-12-05", "2026-12-05")).toBe(false);
    // Next day (if still unpaid/overdue) notifies again
    expect(shouldNotifyBillDue("h1", "b1", "2026-12-05", "2026-12-06")).toBe(true);
    // Next billing cycle notifies fresh
    expect(shouldNotifyBillDue("h1", "b1", "2027-01-05", "2027-01-05")).toBe(true);
  });
});
