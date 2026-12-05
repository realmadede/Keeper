import { describe, expect, it } from "vitest";
import type { HouseholdMember, RecurringBill, Transaction } from "../types";
import { buildHouseholdInbox, formatRelativeTime, getInboxLastReadAt, markInboxRead } from "./inbox";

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

describe("household notifications inbox", () => {
  it("persists last read timestamps cleanly", () => {
    installMockLocalStorage();
    expect(getInboxLastReadAt("h1")).toBe(0);
    markInboxRead("h1", 1700000000000);
    expect(getInboxLastReadAt("h1")).toBe(1700000000000);
  });

  it("pins due bills first and marks roommate entries after lastReadAt as unread", () => {
    const now = new Date(2026, 11, 5, 10, 0, 0);
    const members: HouseholdMember[] = [
      {
        household_id: "h1",
        user_id: "u1",
        role: "admin",
        joined_at: "2026-11-01T00:00:00Z",
        profile: { id: "u1", full_name: "Amani Juma", email: "a@x.com", avatar_color: "#000" },
      },
      {
        household_id: "h1",
        user_id: "u2",
        role: "member",
        joined_at: "2026-11-01T00:00:00Z",
        profile: { id: "u2", full_name: "Neema Ali", email: "n@x.com", avatar_color: "#111" },
      },
    ];
    const bills: RecurringBill[] = [
      {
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
      },
    ];
    const transactions: Transaction[] = [
      {
        id: "t1",
        household_id: "h1",
        recorded_by: "u2",
        paid_by: "u2",
        type: "expense",
        amount: 15000,
        category: "food",
        description: "Groceries",
        transaction_date: "2026-12-05",
        created_at: new Date(2026, 11, 5, 9, 45, 0).toISOString(),
      },
      {
        id: "t2",
        household_id: "h1",
        recorded_by: "u1",
        paid_by: "u1",
        type: "contribution",
        amount: 50000,
        category: "contribution",
        description: "Weekly pool",
        transaction_date: "2026-12-05",
        created_at: new Date(2026, 11, 5, 9, 50, 0).toISOString(),
      },
    ];

    const lastRead = new Date(2026, 11, 5, 9, 0, 0).getTime();
    const res = buildHouseholdInbox({
      currentUserId: "u1",
      transactions,
      bills,
      needs: [],
      activityLogs: [],
      members,
      lastReadAtMs: lastRead,
      now,
    });

    expect(res.items[0].kind).toBe("bill_due");
    expect(res.items[0].title).toBe("Bill due today: Wi-Fi");
    // 1 urgent bill + 1 roommate entry (self entry t2 is NOT unread)
    expect(res.unreadCount).toBe(2);
    expect(formatRelativeTime(now.getTime() - 15 * 60 * 1000, now.getTime())).toBe("15m ago");
  });
});
