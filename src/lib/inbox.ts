import {
  isOwnPocketExpense,
  type ActiveTab,
  type BudgetSubTab,
  type HouseholdActivityLog,
  type HouseholdMember,
  type HouseholdNeed,
  type RecurringBill,
  type Transaction,
} from "../types";
import { getBillDueStatus } from "./analytics";
import { formatTZS } from "./format";

const INBOX_LAST_READ_PREFIX = "keeper_inbox_last_read_v1:";

export type InboxItemKind = "bill_due" | "entry" | "edit" | "need" | "activity";

export interface InboxItem {
  id: string;
  kind: InboxItemKind;
  title: string;
  body: string;
  timestampMs: number;
  timeLabel: string;
  tab: ActiveTab;
  budgetSubTab?: BudgetSubTab;
  isUnread: boolean;
}

export function getInboxLastReadAt(householdId: string): number {
  try {
    const raw = localStorage.getItem(`${INBOX_LAST_READ_PREFIX}${householdId}`);
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

export function markInboxRead(householdId: string, nowMs = Date.now()): number {
  try {
    localStorage.setItem(`${INBOX_LAST_READ_PREFIX}${householdId}`, String(nowMs));
  } catch {
    // Ignore storage errors
  }
  return nowMs;
}

export function formatRelativeTime(timestampMs: number, nowMs = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(timestampMs).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

function getMemberFirstName(
  members: HouseholdMember[],
  userId: string | null | undefined,
  fallback = "A roommate",
): string {
  if (!userId) return fallback;
  const match = members.find((m) => m.user_id === userId);
  const full = match?.profile?.full_name?.trim();
  if (!full) return fallback;
  return full.split(/\s+/)[0] || fallback;
}

export function buildHouseholdInbox(params: {
  currentUserId: string;
  transactions: Transaction[];
  bills: RecurringBill[];
  needs: HouseholdNeed[];
  activityLogs: HouseholdActivityLog[];
  members: HouseholdMember[];
  lastReadAtMs: number;
  now?: Date;
  limit?: number;
}): { items: InboxItem[]; unreadCount: number } {
  const {
    currentUserId,
    transactions,
    bills,
    needs,
    activityLogs,
    members,
    lastReadAtMs,
    now = new Date(),
    limit = 20,
  } = params;
  const nowMs = now.getTime();
  const items: InboxItem[] = [];

  // 1. Active due-soon / due-today / overdue bills (pinned at top)
  for (const bill of bills) {
    const status = getBillDueStatus(bill, now);
    if (!status.isDueSoon) continue;
    const isUrgent = status.daysUntilDue <= 0;
    const billTs = nowMs - (isUrgent ? 0 : 1000);
    items.push({
      id: `bill:${bill.id}:${status.nextDueDateISO ?? bill.due_day}`,
      kind: "bill_due",
      title: status.isOverdue
        ? `Bill overdue: ${bill.title}`
        : status.daysUntilDue === 0
          ? `Bill due today: ${bill.title}`
          : `Bill due soon: ${bill.title}`,
      body: `${formatTZS(bill.amount)} · ${status.statusLabel}`,
      timestampMs: billTs,
      timeLabel: status.statusLabel,
      tab: "budget",
      budgetSubTab: "bills",
      isUnread: isUrgent || lastReadAtMs === 0,
    });
  }

  // 2. Recent transactions (new or edited, emphasizing roommate activity)
  const recentTxs = [...transactions]
    .sort((a, b) => {
      const ta = new Date(a.updated_at || a.created_at).getTime();
      const tb = new Date(b.updated_at || b.created_at).getTime();
      return tb - ta;
    })
    .slice(0, 14);

  for (const tx of recentTxs) {
    const createdMs = new Date(tx.created_at).getTime();
    const updatedMs = tx.updated_at ? new Date(tx.updated_at).getTime() : createdMs;
    const wasEdited = Number.isFinite(updatedMs) && updatedMs - createdMs > 5000;
    const ts = Number.isFinite(updatedMs) ? updatedMs : nowMs;
    const isSelf = tx.recorded_by === currentUserId;
    const actor = isSelf ? "You" : getMemberFirstName(members, tx.recorded_by);

    const ownPocket = isOwnPocketExpense(tx);
    items.push({
      id: `tx:${tx.id}:${wasEdited ? updatedMs : createdMs}`,
      kind: wasEdited ? "edit" : "entry",
      title: wasEdited
        ? "Entry edited"
        : tx.type === "contribution"
          ? "New contribution"
          : ownPocket
            ? "New expense (own pocket)"
            : "New expense",
      body: `${actor} ${wasEdited ? "updated" : tx.type === "contribution" ? "added" : "recorded"} ${formatTZS(tx.amount)}${!wasEdited && ownPocket ? " from own pocket" : ""} · ${tx.description}`,
      timestampMs: ts,
      timeLabel: formatRelativeTime(ts, nowMs),
      tab: "ledger",
      isUnread: !isSelf && ts > lastReadAtMs,
    });
  }

  // 3. Recent house needs
  for (const need of needs.slice(0, 8)) {
    const ts = new Date(need.bought_at || need.created_at).getTime();
    if (!Number.isFinite(ts)) continue;
    const isSelf = need.added_by === currentUserId && !need.is_bought;
    const actor = need.added_by === currentUserId ? "You" : getMemberFirstName(members, need.added_by);
    const amt = need.is_bought ? need.actual_amount ?? need.estimated_amount : need.estimated_amount;
    items.push({
      id: `need:${need.id}:${need.is_bought ? "bought" : "new"}`,
      kind: "need",
      title: need.is_bought ? "House need bought" : "House need added",
      body: need.is_bought
        ? `${need.title}${amt ? ` · ${formatTZS(amt)}` : ""}`
        : `${actor} added ${need.title}${amt ? ` · Est. ${formatTZS(amt)}` : ""}`,
      timestampMs: ts,
      timeLabel: formatRelativeTime(ts, nowMs),
      tab: "budget",
      budgetSubTab: "needs",
      isUnread: !isSelf && ts > lastReadAtMs,
    });
  }

  // 4. Household activity logs (settings, invite changes, member joins)
  for (const log of activityLogs.slice(0, 6)) {
    const ts = new Date(log.created_at).getTime();
    if (!Number.isFinite(ts)) continue;
    const isSelf = log.actor_id === currentUserId;
    items.push({
      id: `log:${log.id}`,
      kind: "activity",
      title: log.summary,
      body: log.actor_name ? `By ${log.actor_name}` : "Household update",
      timestampMs: ts,
      timeLabel: formatRelativeTime(ts, nowMs),
      tab: "household",
      isUnread: !isSelf && ts > lastReadAtMs,
    });
  }

  // Sort: due-today/overdue bills first, then newest timestamp descending
  items.sort((a, b) => {
    const aBill = a.kind === "bill_due" ? 1 : 0;
    const bBill = b.kind === "bill_due" ? 1 : 0;
    if (aBill !== bBill) return bBill - aBill;
    return b.timestampMs - a.timestampMs;
  });

  const sliced = items.slice(0, limit);
  const unreadCount = sliced.filter((i) => i.isUnread).length;
  return { items: sliced, unreadCount };
}
