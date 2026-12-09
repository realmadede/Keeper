import { describe, expect, it } from "vitest";
import {
  canConfirmPayback,
  canModifyTransaction,
  getDebtItemDeletePermission,
  RECORD_EDIT_GRACE_MS,
} from "./recordGuards";

describe("recordGuards (Option A)", () => {
  it("allows the recorder to edit/delete a transaction within 24 hours and locks it after 24 hours", () => {
    const createdAt = "2026-12-08T10:00:00.000Z";
    const createdMs = Date.parse(createdAt);

    expect(
      canModifyTransaction({ recorded_by: "u1", created_at: createdAt }, "u1", createdMs + 60_000),
    ).toEqual({ allowed: true });

    expect(
      canModifyTransaction(
        { recorded_by: "u1", created_at: createdAt },
        "u1",
        createdMs + RECORD_EDIT_GRACE_MS,
      ),
    ).toEqual({ allowed: true });

    expect(
      canModifyTransaction(
        { recorded_by: "u1", created_at: createdAt },
        "u1",
        createdMs + RECORD_EDIT_GRACE_MS + 1000,
      ),
    ).toEqual({ allowed: false, reason: "locked_after_24h" });

    expect(
      canModifyTransaction({ recorded_by: "u1", created_at: createdAt }, "u2", createdMs + 60_000),
    ).toEqual({ allowed: false, reason: "not_recorder" });
  });

  it("allows only the payer who is owed money to confirm payback", () => {
    expect(canConfirmPayback("u1", "u1")).toBe(true);
    expect(canConfirmPayback("u1", "u2")).toBe(false);
    expect(canConfirmPayback(null, "u1")).toBe(false);
  });

  it("blocks debtors from deleting unsettled single-payer bills/needs while warning payer/admin", () => {
    // Debtor cannot delete
    expect(
      getDebtItemDeletePermission({
        isActiveSinglePayerDebt: true,
        paidBy: "u1",
        settledBy: ["u2"],
        memberIds: ["u1", "u2", "u3"],
        currentUserId: "u3",
        isAdmin: false,
      }),
    ).toEqual({
      allowed: false,
      requiresVoidWarning: false,
      unsettledCount: 1,
      reason: "debtor_blocked",
    });

    // Payer gets an explicit void warning while unsettled debts exist
    expect(
      getDebtItemDeletePermission({
        isActiveSinglePayerDebt: true,
        paidBy: "u1",
        settledBy: ["u2"],
        memberIds: ["u1", "u2", "u3"],
        currentUserId: "u1",
        isAdmin: false,
      }),
    ).toEqual({
      allowed: true,
      requiresVoidWarning: true,
      unsettledCount: 1,
    });

    // Once everyone settled, payer can delete without void warning
    expect(
      getDebtItemDeletePermission({
        isActiveSinglePayerDebt: true,
        paidBy: "u1",
        settledBy: ["u2", "u3"],
        memberIds: ["u1", "u2", "u3"],
        currentUserId: "u1",
        isAdmin: false,
      }),
    ).toEqual({
      allowed: true,
      requiresVoidWarning: false,
      unsettledCount: 0,
    });

    // Unbought/split items can be removed normally
    expect(
      getDebtItemDeletePermission({
        isActiveSinglePayerDebt: false,
        paidBy: null,
        settledBy: [],
        memberIds: ["u1", "u2", "u3"],
        currentUserId: "u3",
        isAdmin: false,
      }),
    ).toEqual({
      allowed: true,
      requiresVoidWarning: false,
      unsettledCount: 0,
    });
  });
});
