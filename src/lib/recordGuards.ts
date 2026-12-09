import type { Transaction } from "../types";

export const RECORD_EDIT_GRACE_HOURS = 24;
export const RECORD_EDIT_GRACE_MS = RECORD_EDIT_GRACE_HOURS * 60 * 60 * 1000;

export interface TransactionModifyPermission {
  allowed: boolean;
  reason?: "not_recorder" | "locked_after_24h";
}

/**
 * Option A ledger integrity rule:
 * Only the member who recorded a transaction can edit or delete it, and only within 24 hours.
 */
export function canModifyTransaction(
  tx: Pick<Transaction, "recorded_by" | "created_at">,
  currentUserId: string,
  nowMs = Date.now(),
): TransactionModifyPermission {
  if (!currentUserId || tx.recorded_by !== currentUserId) {
    return { allowed: false, reason: "not_recorder" };
  }
  const createdMs = Date.parse(tx.created_at);
  if (!Number.isFinite(createdMs)) {
    return { allowed: false, reason: "locked_after_24h" };
  }
  if (nowMs - createdMs > RECORD_EDIT_GRACE_MS) {
    return { allowed: false, reason: "locked_after_24h" };
  }
  return { allowed: true };
}

/**
 * Only the roommate who paid out-of-pocket (and is owed money) can confirm that another roommate paid back.
 */
export function canConfirmPayback(
  paidBy: string | null | undefined,
  currentUserId: string,
): boolean {
  return Boolean(paidBy && currentUserId && paidBy === currentUserId);
}

export interface DebtItemDeletePermission {
  allowed: boolean;
  requiresVoidWarning: boolean;
  unsettledCount: number;
  reason?: "debtor_blocked";
}

/**
 * Prevents roommates who owe money on a single-payer bill or bought need from deleting it.
 * Payer (or house admin) can remove it, with an explicit warning if unsettled paybacks remain.
 */
export function getDebtItemDeletePermission(params: {
  isActiveSinglePayerDebt: boolean;
  paidBy: string | null | undefined;
  settledBy: string[] | null | undefined;
  memberIds: string[];
  currentUserId: string;
  isAdmin: boolean;
}): DebtItemDeletePermission {
  const { isActiveSinglePayerDebt, paidBy, settledBy, memberIds, currentUserId, isAdmin } = params;
  if (!isActiveSinglePayerDebt || !paidBy) {
    return { allowed: true, requiresVoidWarning: false, unsettledCount: 0 };
  }

  const settledSet = new Set(settledBy ?? []);
  const unsettledCount = memberIds.filter((id) => id !== paidBy && !settledSet.has(id)).length;
  const isPayer = paidBy === currentUserId;

  if (!isPayer && !isAdmin) {
    return {
      allowed: false,
      requiresVoidWarning: false,
      unsettledCount,
      reason: "debtor_blocked",
    };
  }

  return {
    allowed: true,
    requiresVoidWarning: unsettledCount > 0,
    unsettledCount,
  };
}
