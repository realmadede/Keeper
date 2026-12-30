import { describe, expect, it } from "vitest";
import {
  allocateDebtPayment,
  computeFrequentExpenses,
  computeMemberTotals,
  computeMonthlyRecap,
  computePoolLoanCashAdjustment,
  computePeriodSummary,
  computeSpendTrajectory,
  computeWeekCycleStartISO,
  computeWeeklySummary,
  computeWhoOwesWhom,
  detectMonthlySwitchSuggestion,
  getBillDueStatus,
  getMonthWindow,
  getWeekWindow,
  resolveWeekStartDay,
} from "./analytics";
import { shouldLockAfterBackground } from "../components/PinLockScreen";
import { formatCompactTZS, formatTZS } from "./format";
import type { DebtPayment, HouseholdMember, HouseholdNeed, RecurringBill, Transaction } from "../types";

const REF_DATE = new Date(2026, 10, 19); // Thursday Nov 19, 2026

const MEMBERS: HouseholdMember[] = [
  {
    household_id: "h1",
    user_id: "u1",
    role: "admin",
    joined_at: "2026-11-01T00:00:00Z",
    profile: { id: "u1", full_name: "Amani Juma", email: "amani@example.com", avatar_color: "#BFA377" },
  },
  {
    household_id: "h1",
    user_id: "u2",
    role: "member",
    joined_at: "2026-11-01T00:00:00Z",
    profile: { id: "u2", full_name: "Neema Hassan", email: "neema@example.com", avatar_color: "#3B82F6" },
  },
];

describe("formatTZS & formatCompactTZS", () => {
  it("formats positive and negative TZS amounts cleanly", () => {
    expect(formatTZS(123000)).toBe("TZS 123,000");
    expect(formatTZS(-15500)).toBe("-TZS 15,500");
    expect(formatCompactTZS(35000)).toBe("35K");
    expect(formatCompactTZS(1_500_000)).toBe("1.5M");
  });
});

describe("getWeekWindow", () => {
  it("computes Monday–Sunday bounds for the reference week", () => {
    const win = getWeekWindow(0, REF_DATE);
    expect(win.startISO).toBe("2026-11-16");
    expect(win.endISO).toBe("2026-11-22");
    expect(win.days).toHaveLength(7);
    expect(win.days[0].dayShort).toBe("Mon");
    expect(win.days[6].dayShort).toBe("Sun");
  });

  it("anchors 7-day cycle to custom start weekday (e.g. Wednesday-Tuesday) and auto-detects from first entry", () => {
    const wedTxns: Transaction[] = [
      {
        id: "t-wed",
        household_id: "h1",
        recorded_by: "u1",
        type: "contribution",
        amount: 45000,
        category: "contribution",
        description: "Wednesday pool",
        transaction_date: "2026-11-18", // Wednesday
        created_at: "2026-11-18T08:00:00Z",
      },
    ];
    const resolved = resolveWeekStartDay(wedTxns);
    expect(resolved.startDay).toBe(3); // 3 = Wednesday
    expect(resolved.isManual).toBe(false);

    // On Monday Nov 23, 2026 (day 6 of the Wed-Tue cycle), the active week is still Nov 18 - Nov 24
    const mondayInCycle = new Date(2026, 10, 23);
    const win = getWeekWindow(0, mondayInCycle, resolved.startDay);
    expect(win.startISO).toBe("2026-11-18");
    expect(win.endISO).toBe("2026-11-24");
    expect(win.days[0].dayShort).toBe("Wed");
    expect(win.days[6].dayShort).toBe("Tue");
  });
});

describe("computeWeeklySummary", () => {
  const txns: Transaction[] = [
    // Current week (Nov 16–22)
    {
      id: "t1",
      household_id: "h1",
      recorded_by: "u1",
      type: "contribution",
      amount: 60000,
      category: "contribution",
      description: "Weekly pool",
      transaction_date: "2026-11-16",
      created_at: "2026-11-16T09:00:00Z",
    },
    {
      id: "t2",
      household_id: "h1",
      recorded_by: "u2",
      type: "contribution",
      amount: 60000,
      category: "contribution",
      description: "Weekly pool",
      transaction_date: "2026-11-17",
      created_at: "2026-11-17T09:00:00Z",
    },
    {
      id: "t3",
      household_id: "h1",
      recorded_by: "u1",
      type: "expense",
      amount: 30000,
      category: "food",
      description: "Market groceries",
      transaction_date: "2026-11-18",
      created_at: "2026-11-18T12:00:00Z",
    },
    {
      id: "t4",
      household_id: "h1",
      recorded_by: "u2",
      type: "expense",
      amount: 20000,
      category: "electricity_water",
      description: "LUKU tokens",
      transaction_date: "2026-11-19",
      created_at: "2026-11-19T14:00:00Z",
    },
    // Previous week (Nov 9–15)
    {
      id: "t5",
      household_id: "h1",
      recorded_by: "u1",
      type: "expense",
      amount: 40000,
      category: "food",
      description: "Last week groceries",
      transaction_date: "2026-11-12",
      created_at: "2026-11-12T10:00:00Z",
    },
  ];

  it("aggregates totals, remaining balance, category splits, and deltas accurately", () => {
    const summary = computeWeeklySummary(txns, MEMBERS, 60000, 0, REF_DATE);
    expect(summary.totalContributed).toBe(120000);
    expect(summary.totalSpent).toBe(50000);
    expect(summary.remainingBalance).toBe(70000);
    expect(summary.spentDeltaPct).toBe(25); // 50k vs 40k = +25%
    expect(summary.categories).toHaveLength(2);
    expect(summary.categories[0]).toMatchObject({ id: "food", amount: 30000, percent: 60 });
    expect(summary.categories[1]).toMatchObject({
      id: "electricity_water",
      amount: 20000,
      percent: 40,
    });
    expect(summary.memberStatuses[0].percentOfShare).toBe(100);
    expect(summary.dailySeries.find((d) => d.iso === "2026-11-18")?.spent).toBe(30000);
  });

  it("computes monthly period summaries grouped into W1-W5 buckets", () => {
    const monthly = computePeriodSummary(txns, MEMBERS, 60000, "this_month", REF_DATE);
    expect(monthly.totalContributed).toBe(120000);
    expect(monthly.totalSpent).toBe(90000); // 30k + 20k + 40k all in Nov 2026
    expect(monthly.dailySeries).toHaveLength(5);
    expect(monthly.dailySeries[0].dayShort).toBe("W1");
    expect(monthly.dailySeries[1].spent).toBe(40000); // Nov 12 -> W2
    expect(monthly.dailySeries[2].spent).toBe(50000); // Nov 18 & 19 -> W3
  });

  it("carries over lump-sum member contribution surplus across subsequent weeks", () => {
    const lumpSumTxns: Transaction[] = [
      {
        id: "t-lump",
        household_id: "h1",
        recorded_by: "u1",
        paid_by: "u1",
        type: "contribution",
        amount: 60000, // 4 weeks of a 15,000/wk share paid in week Nov 9-15
        category: "contribution",
        description: "4-week advance contribution",
        transaction_date: "2026-11-10",
        created_at: "2026-11-10T09:00:00Z",
      },
    ];
    // Current week is Nov 16-22 (REF_DATE = Nov 19), u1 pays 0 new cash this week
    const summary = computeWeeklySummary(lumpSumTxns, MEMBERS, 15000, 0, REF_DATE);
    const amani = summary.memberStatuses.find((s) => s.member.user_id === "u1")!;
    expect(amani.contributedThisWeek).toBe(0);
    expect(amani.carryOverCredit).toBe(45000); // 60k - 15k used in prior week
    expect(amani.effectiveContributed).toBe(45000);
    expect(amani.coveredByAdvance).toBe(true);
    expect(amani.advanceBalance).toBe(30000); // 45k - 15k used this week = 30k ahead
    expect(amani.weeksCoveredAhead).toBe(2);
    expect(amani.percentOfShare).toBe(100);
  });

  it("deducts prior-week contribution shortfall from upcoming week contributions until cleared", () => {
    const shortfallTxns: Transaction[] = [
      {
        id: "t-short-w1",
        household_id: "h1",
        recorded_by: "u1",
        paid_by: "u1",
        type: "contribution",
        amount: 10000, // Expected 30,000 in week Nov 9-15 -> 20,000 shortfall
        category: "contribution",
        description: "Partial week 1",
        transaction_date: "2026-11-10",
        created_at: "2026-11-10T09:00:00Z",
      },
      {
        id: "t-short-w2",
        household_id: "h1",
        recorded_by: "u1",
        paid_by: "u1",
        type: "contribution",
        amount: 30000, // Pays 30,000 in week Nov 16-22 -> 20,000 clears last week's debt, 10,000 counts for this week
        category: "contribution",
        description: "Week 2 pool",
        transaction_date: "2026-11-17",
        created_at: "2026-11-17T09:00:00Z",
      },
    ];
    const summary = computeWeeklySummary(shortfallTxns, MEMBERS, 30000, 0, REF_DATE);
    const amani = summary.memberStatuses.find((s) => s.member.user_id === "u1")!;
    expect(amani.contributedThisWeek).toBe(30000);
    expect(amani.priorShortfall).toBe(20000);
    expect(amani.effectiveContributed).toBe(10000); // 30k - 20k debt
    expect(amani.remainingDue).toBe(20000);
    expect(amani.percentOfShare).toBe(33);
  });

  it("applies early/advance weekly contributions paid before a Wed-Tue cycle starts to this week's KPI totals", () => {
    const threeMembers: HouseholdMember[] = [
      ...MEMBERS,
      {
        household_id: "h1",
        user_id: "u3",
        role: "member",
        joined_at: "2026-11-01T00:00:00Z",
        profile: { id: "u3", full_name: "Juma Ali", email: "juma@example.com", avatar_color: "#10B981" },
      },
    ];
    const earlyCycleTxns: Transaction[] = [
      // Week 1 (Wed Nov 18 - Tue Nov 24): 45,000 contributed, 43,500 spent -> 1,500 saved
      {
        id: "w1-c1",
        household_id: "h1",
        recorded_by: "u1",
        paid_by: "u1",
        type: "contribution",
        amount: 15000,
        category: "contribution",
        description: "Week 1",
        transaction_date: "2026-11-18",
        created_at: "2026-11-18T08:00:00Z",
      },
      {
        id: "w1-c2",
        household_id: "h1",
        recorded_by: "u2",
        paid_by: "u2",
        type: "contribution",
        amount: 15000,
        category: "contribution",
        description: "Week 1",
        transaction_date: "2026-11-18",
        created_at: "2026-11-18T08:01:00Z",
      },
      {
        id: "w1-c3",
        household_id: "h1",
        recorded_by: "u3",
        paid_by: "u3",
        type: "contribution",
        amount: 15000,
        category: "contribution",
        description: "Week 1",
        transaction_date: "2026-11-18",
        created_at: "2026-11-18T08:02:00Z",
      },
      {
        id: "w1-exp",
        household_id: "h1",
        recorded_by: "u1",
        type: "expense",
        amount: 43500,
        category: "food",
        description: "Week 1 food",
        transaction_date: "2026-11-20",
        created_at: "2026-11-20T12:00:00Z",
      },
      // Week 2's 45,000 paid 1 day early on Tue Nov 24 (15,000 per roommate)
      {
        id: "w2-early-u1",
        household_id: "h1",
        recorded_by: "u1",
        paid_by: "u1",
        type: "contribution",
        amount: 15000,
        category: "contribution",
        description: "Week 2 pool paid early",
        transaction_date: "2026-11-24",
        created_at: "2026-11-24T18:00:00Z",
      },
      {
        id: "w2-early-u2",
        household_id: "h1",
        recorded_by: "u1",
        paid_by: "u2",
        type: "contribution",
        amount: 15000,
        category: "contribution",
        description: "Week 2 pool paid early",
        transaction_date: "2026-11-24",
        created_at: "2026-11-24T18:01:00Z",
      },
      {
        id: "w2-early-u3",
        household_id: "h1",
        recorded_by: "u1",
        paid_by: "u3",
        type: "contribution",
        amount: 15000,
        category: "contribution",
        description: "Week 2 pool paid early",
        transaction_date: "2026-11-24",
        created_at: "2026-11-24T18:02:00Z",
      },
      // Day 1 of Week 2 (Wed Nov 25): 30,000 spent
      {
        id: "w2-exp",
        household_id: "h1",
        recorded_by: "u1",
        type: "expense",
        amount: 30000,
        category: "food",
        description: "Wed groceries",
        transaction_date: "2026-11-25",
        created_at: "2026-11-25T10:00:00Z",
      },
    ];

    const wedRef = new Date(2026, 10, 25); // Wed Nov 25, 2026
    // Week 1 should NOT count the 45,000 paid early for Week 2
    const w1Summary = computeWeeklySummary(earlyCycleTxns, threeMembers, 15000, -1, wedRef, 3, 45000);
    expect(w1Summary.totalContributed).toBe(90000);
    expect(w1Summary.reservedForFutureWeeks).toBe(45000);
    expect(w1Summary.effectiveTotalContributed).toBe(45000);
    expect(w1Summary.remainingBalance).toBe(1500);

    // Week 2 automatically unlocks that 45,000
    const summary = computeWeeklySummary(earlyCycleTxns, threeMembers, 15000, 0, wedRef, 3, 45000);
    expect(summary.totalContributed).toBe(0);
    expect(summary.reservedForFutureWeeks).toBe(0);
    expect(summary.appliedAdvanceCredit).toBe(45000);
    expect(summary.effectiveTotalContributed).toBe(45000);
    expect(summary.totalSpent).toBe(30000);
    expect(summary.remainingBalance).toBe(15000);
    expect(summary.allTimeBalance).toBe(16500);
  });

  it("reserves multi-week advance payments out of the payment week and unlocks one share per future week without covering other roommates", () => {
    const threeMembers: HouseholdMember[] = [
      ...MEMBERS,
      {
        household_id: "h1",
        user_id: "u3",
        role: "member",
        joined_at: "2026-11-01T00:00:00Z",
        profile: { id: "u3", full_name: "Juma Ali", email: "juma@example.com", avatar_color: "#10B981" },
      },
    ];
    // Week 1: Nov 9-15 | Week 2: Nov 16-22 | Week 3: Nov 23-29 (Mon start, 15,000/wk share)
    const multiWeekTxns: Transaction[] = [
      // Week 1: u1 pays 45,000 (3 weeks), u2 pays 15,000, u3 pays 15,000 -> 75,000 total cash
      {
        id: "mw-w1-u1",
        household_id: "h1",
        recorded_by: "u1",
        paid_by: "u1",
        type: "contribution",
        amount: 45000,
        category: "contribution",
        description: "3 weeks advance",
        transaction_date: "2026-11-09",
        created_at: "2026-11-09T09:00:00Z",
      },
      {
        id: "mw-w1-u2",
        household_id: "h1",
        recorded_by: "u2",
        paid_by: "u2",
        type: "contribution",
        amount: 15000,
        category: "contribution",
        description: "Week 1",
        transaction_date: "2026-11-09",
        created_at: "2026-11-09T09:01:00Z",
      },
      {
        id: "mw-w1-u3",
        household_id: "h1",
        recorded_by: "u3",
        paid_by: "u3",
        type: "contribution",
        amount: 15000,
        category: "contribution",
        description: "Week 1",
        transaction_date: "2026-11-09",
        created_at: "2026-11-09T09:02:00Z",
      },
      // Week 2: only u2 pays 15,000 (u1 covered by advance, u3 forgot to pay!)
      {
        id: "mw-w2-u2",
        household_id: "h1",
        recorded_by: "u2",
        paid_by: "u2",
        type: "contribution",
        amount: 15000,
        category: "contribution",
        description: "Week 2",
        transaction_date: "2026-11-16",
        created_at: "2026-11-16T09:00:00Z",
      },
      // Week 3: u2 pays 15,000, u3 pays 15,000 (u1 covered by final week of advance)
      {
        id: "mw-w3-u2",
        household_id: "h1",
        recorded_by: "u2",
        paid_by: "u2",
        type: "contribution",
        amount: 15000,
        category: "contribution",
        description: "Week 3",
        transaction_date: "2026-11-23",
        created_at: "2026-11-23T09:00:00Z",
      },
      {
        id: "mw-w3-u3",
        household_id: "h1",
        recorded_by: "u3",
        paid_by: "u3",
        type: "contribution",
        amount: 15000,
        category: "contribution",
        description: "Week 3",
        transaction_date: "2026-11-23",
        created_at: "2026-11-23T09:01:00Z",
      },
    ];

    const w1 = computeWeeklySummary(multiWeekTxns, threeMembers, 15000, 0, new Date(2026, 10, 11), 1, 45000);
    expect(w1.totalContributed).toBe(75000);
    expect(w1.reservedForFutureWeeks).toBe(30000); // u1's Week 2 + Week 3 set aside
    expect(w1.appliedAdvanceCredit).toBe(0);
    expect(w1.effectiveTotalContributed).toBe(45000);
    expect(w1.remainingBalance).toBe(45000);

    const w2 = computeWeeklySummary(multiWeekTxns, threeMembers, 15000, 0, new Date(2026, 10, 18), 1, 45000);
    expect(w2.totalContributed).toBe(15000);
    expect(w2.reservedForFutureWeeks).toBe(0);
    expect(w2.appliedAdvanceCredit).toBe(15000); // Only u1's own 15k share — NOT u1's Week 3 share covering u3
    expect(w2.effectiveTotalContributed).toBe(30000);

    const w3 = computeWeeklySummary(multiWeekTxns, threeMembers, 15000, 0, new Date(2026, 10, 25), 1, 45000);
    expect(w3.totalContributed).toBe(30000);
    expect(w3.reservedForFutureWeeks).toBe(0);
    expect(w3.appliedAdvanceCredit).toBe(15000); // Final 15k of u1's 3-week advance
    expect(w3.effectiveTotalContributed).toBe(45000);

    // Exact conservation of money: 45k + 30k + 45k = 120k = exact real cash paid
    expect(
      w1.effectiveTotalContributed + w2.effectiveTotalContributed + w3.effectiveTotalContributed,
    ).toBe(120000);
  });

  it("applies a one-time weekly boost only to that week without creating false advance credit next week", () => {
    const boosts = [
      {
        weekStartISO: "2026-11-16",
        extraPerMember: 5000,
        extraTotal: 10000,
        reason: "Guests",
        createdAt: "2026-11-16T08:00:00Z",
      },
    ];
    const boostedTxns: Transaction[] = [
      {
        id: "b-c1",
        household_id: "h1",
        recorded_by: "u1",
        paid_by: "u1",
        type: "contribution",
        amount: 20000, // 15k normal + 5k one-time boost
        category: "contribution",
        description: "Boosted week pool",
        transaction_date: "2026-11-17",
        created_at: "2026-11-17T08:00:00Z",
      },
      {
        id: "b-c2",
        household_id: "h1",
        recorded_by: "u2",
        paid_by: "u2",
        type: "contribution",
        amount: 20000,
        category: "contribution",
        description: "Boosted week pool",
        transaction_date: "2026-11-17",
        created_at: "2026-11-17T08:01:00Z",
      },
    ];

    // During boosted week (Nov 16 - Nov 22)
    const duringBoost = computeWeeklySummary(boostedTxns, MEMBERS, 15000, 0, REF_DATE, 1, 30000, boosts);
    const u1During = duringBoost.memberStatuses.find((m) => m.member.user_id === "u1")!;
    expect(u1During.expectedShare).toBe(20000);
    expect(u1During.advanceBalance).toBe(0);
    expect(u1During.percentOfShare).toBe(100);

    // Next week (Nov 23 - Nov 29): resets to normal 15,000 share with ZERO false carry-over credit
    const nextWeekRef = new Date(2026, 10, 25);
    const afterBoost = computeWeeklySummary(boostedTxns, MEMBERS, 15000, 0, nextWeekRef, 1, 30000, boosts);
    const u1After = afterBoost.memberStatuses.find((m) => m.member.user_id === "u1")!;
    expect(u1After.expectedShare).toBe(15000);
    expect(u1After.carryOverCredit).toBe(0);
    expect(u1After.remainingDue).toBe(15000);
  });
});

describe("getBillDueStatus", () => {
  const baseBill: RecurringBill = {
    id: "b1",
    household_id: "h1",
    created_by: "u1",
    title: "Fiber Wi-Fi",
    amount: 70000,
    category: "security_internet",
    due_day: 21,
    last_paid_month: null,
    created_at: "2026-11-01T00:00:00Z",
  };

  it("identifies due soon, overdue, and paid this month bills accurately", () => {
    // REF_DATE is Nov 19, 2026
    const dueSoon = getBillDueStatus(baseBill, REF_DATE);
    expect(dueSoon.isDueSoon).toBe(true);
    expect(dueSoon.statusLabel).toBe("Due in 2 days");

    const overdue = getBillDueStatus({ ...baseBill, due_day: 15 }, REF_DATE);
    expect(overdue.isOverdue).toBe(true);
    expect(overdue.statusLabel).toBe("Overdue by 4 days");

    const paid = getBillDueStatus({ ...baseBill, last_paid_month: "2026-11" }, REF_DATE);
    expect(paid.isPaidThisMonth).toBe(true);
    expect(paid.statusLabel).toBe("Paid this month");

    // 4-month bill paid on Oct 1, 2026 stays settled in Nov 2026 / Jan 2027 (due Feb 1, 2027)
    const fourMonthBill: RecurringBill = {
      ...baseBill,
      title: "4-Month House Rent",
      due_day: 1,
      interval_months: 4,
      last_paid_month: "2026-10",
    };
    const inNovember = getBillDueStatus(fourMonthBill, new Date(2026, 10, 20));
    expect(inNovember.isPaidThisMonth).toBe(true);
    expect(inNovember.isDueSoon).toBe(false);
    expect(inNovember.statusLabel).toBe("Settled · due Feb 1, 2027");
    expect(inNovember.paidDateLabel).toBe("Oct 1, 2026");
    expect(inNovember.nextDueDateLabel).toBe("Feb 1, 2027");

    const inFebruary = getBillDueStatus(fourMonthBill, new Date(2027, 1, 1));
    expect(inFebruary.isPaidThisMonth).toBe(false);
    expect(inFebruary.isDueSoon).toBe(true);
    expect(inFebruary.statusLabel).toBe("Due today");
    expect(inFebruary.nextDueDateISO).toBe("2027-02-01");

    // 4-month bill enters due-soon window 2 days before nextDueDate
    const twoDaysBeforeFeb = getBillDueStatus(fourMonthBill, new Date(2027, 0, 30));
    expect(twoDaysBeforeFeb.isPaidThisMonth).toBe(false);
    expect(twoDaysBeforeFeb.isDueSoon).toBe(true);
    expect(twoDaysBeforeFeb.daysUntilDue).toBe(2);
    expect(twoDaysBeforeFeb.statusLabel).toBe("Due in 2 days");
    expect(twoDaysBeforeFeb.nextDueDateISO).toBe("2027-02-01");
  });

  it("transitions monthly paid bills into due soon, due today, and overdue accurately", () => {
    const monthlyPaidNov: RecurringBill = {
      ...baseBill,
      title: "Water",
      due_day: 5,
      interval_months: 1,
      last_paid_month: "2026-11",
    };

    // Paid in Nov -> settled in Nov with nextDueDateISO in Dec
    const nov20 = getBillDueStatus(monthlyPaidNov, new Date(2026, 10, 20));
    expect(nov20.isPaidThisMonth).toBe(true);
    expect(nov20.isDueSoon).toBe(false);
    expect(nov20.nextDueDateISO).toBe("2026-12-05");
    expect(nov20.daysUntilDue).toBe(15);

    // 2 days before Dec 5 -> due soon, NOT falsely "Paid this month"
    const dec3 = getBillDueStatus(monthlyPaidNov, new Date(2026, 11, 3));
    expect(dec3.isPaidThisMonth).toBe(false);
    expect(dec3.isDueSoon).toBe(true);
    expect(dec3.daysUntilDue).toBe(2);
    expect(dec3.statusLabel).toBe("Due in 2 days");
    expect(dec3.nextDueDateISO).toBe("2026-12-05");

    // On Dec 5 -> due today
    const dec5 = getBillDueStatus(monthlyPaidNov, new Date(2026, 11, 5));
    expect(dec5.isPaidThisMonth).toBe(false);
    expect(dec5.isDueSoon).toBe(true);
    expect(dec5.isOverdue).toBe(false);
    expect(dec5.statusLabel).toBe("Due today");

    // On Dec 7 -> overdue by 2 days
    const dec7 = getBillDueStatus(monthlyPaidNov, new Date(2026, 11, 7));
    expect(dec7.isPaidThisMonth).toBe(false);
    expect(dec7.isOverdue).toBe(true);
    expect(dec7.daysUntilDue).toBe(-2);
    expect(dec7.statusLabel).toBe("Overdue by 2 days");

    // Once marked paid in Dec -> immediately clears due soon and points to Jan 5
    const paidDec = getBillDueStatus({ ...monthlyPaidNov, last_paid_month: "2026-12" }, new Date(2026, 11, 5));
    expect(paidDec.isPaidThisMonth).toBe(true);
    expect(paidDec.isDueSoon).toBe(false);
    expect(paidDec.statusLabel).toBe("Paid this month");
    expect(paidDec.nextDueDateISO).toBe("2027-01-05");
  });
});

describe("computeMemberTotals", () => {
  it("sums contributions, bills, and needs without double-counting pool_amount_used", () => {
    const txns: Transaction[] = [
      {
        id: "t1",
        household_id: "h1",
        recorded_by: "u1",
        paid_by: "u1",
        type: "contribution",
        amount: 30000,
        category: "contribution",
        description: "Weekly pool",
        transaction_date: "2026-11-18",
        created_at: "2026-11-18T09:00:00Z",
      },
    ];
    const bills: RecurringBill[] = [
      {
        id: "b1",
        household_id: "h1",
        created_by: "u1",
        title: "Wi-Fi",
        amount: 60000,
        pool_amount_used: 10000, // 50,000 remaining split 2 ways = 25,000 each
        category: "wifi_internet",
        due_day: 1,
        last_paid_month: "2026-11",
        paid_mode: "all",
        paid_by: null,
        settled_by: [],
        created_at: "2026-11-01T00:00:00Z",
      },
    ];
    const needs: HouseholdNeed[] = [
      {
        id: "n1",
        household_id: "h1",
        added_by: "u1",
        title: "Cooking gas",
        actual_amount: 20000,
        pool_amount_used: 0,
        paid_mode: "single",
        paid_by: "u2",
        settled_by: [], // u1 has not paid back u2's 10,000 share yet
        category: "supplies",
        is_bought: true,
        bought_at: "2026-11-19T10:00:00Z",
        created_at: "2026-11-19T09:00:00Z",
      },
    ];

    const totals = computeMemberTotals(MEMBERS, txns, bills, needs, "this_month", REF_DATE);
    const amani = totals.find((m) => m.member.user_id === "u1")!;
    const neema = totals.find((m) => m.member.user_id === "u2")!;

    expect(amani.contributionsPaid).toBe(30000);
    expect(amani.billsPaid).toBe(25000);
    expect(amani.needsPaid).toBe(0);
    expect(amani.totalPaid).toBe(55000);
    expect(amani.netPayback).toBe(-10000); // owes Neema 10,000

    expect(neema.contributionsPaid).toBe(0);
    expect(neema.billsPaid).toBe(25000);
    expect(neema.needsPaid).toBe(20000); // fronted full 20,000
    expect(neema.totalPaid).toBe(45000);
    expect(neema.netPayback).toBe(10000); // owed 10,000 back
  });

  it("counts source-linked partial paybacks in member totals and remaining balances", () => {
    const bills: RecurringBill[] = [
      {
        id: "b-partial",
        household_id: "h1",
        created_by: "u2",
        title: "Internet",
        amount: 20000,
        pool_amount_used: 0,
        category: "wifi_internet",
        due_day: 1,
        last_paid_month: "2026-12",
        paid_mode: "single",
        paid_by: "u2",
        settled_by: [],
        created_at: "2026-12-01T00:00:00Z",
      },
    ];
    const payments: DebtPayment[] = [
      {
        id: "dp-partial",
        household_id: "h1",
        from_user_id: "u1",
        to_user_id: "u2",
        amount: 2000,
        bill_id: "b-partial",
        source_date: "2026-12-01",
        recorded_by: "u2",
        created_at: "2026-12-10T00:00:00Z",
      },
      {
        id: "dp-old-cycle",
        household_id: "h1",
        from_user_id: "u1",
        to_user_id: "u2",
        amount: 5000,
        bill_id: "b-partial",
        source_date: "2026-11-01",
        recorded_by: "u2",
        created_at: "2026-11-10T00:00:00Z",
      },
    ];

    const totals = computeMemberTotals(MEMBERS, [], bills, [], "all_time", REF_DATE, payments);
    const amani = totals.find((item) => item.member.user_id === "u1")!;
    const neema = totals.find((item) => item.member.user_id === "u2")!;
    const settlement = computeWhoOwesWhom(MEMBERS, bills, [], payments)[0];

    expect(settlement.amount).toBe(8000);
    expect(settlement.paidAmount).toBe(2000);
    expect(amani.billsPaid).toBe(2000);
    expect(amani.netPayback).toBe(-8000);
    expect(neema.billsPaid).toBe(18000);
    expect(neema.netPayback).toBe(8000);
  });
});

describe("computeWeekCycleStartISO", () => {
  it("returns today when today is the chosen weekday and the latest such day otherwise", () => {
    expect(computeWeekCycleStartISO(6, new Date(2026, 11, 19))).toBe("2026-12-19"); // Sat -> today
    expect(computeWeekCycleStartISO(6, new Date(2026, 11, 21))).toBe("2026-12-19"); // Mon -> last Sat
    expect(computeWeekCycleStartISO(3, new Date(2026, 11, 19))).toBe("2026-12-16"); // Sat -> last Wed
  });
});

describe("computePoolLoanCashAdjustment", () => {
  it("subtracts pool loans net of confirmed repayments, without counting pending repayments", () => {
    const loans = [
      {
        id: "pool-active",
        household_id: "h1",
        source: "pool" as const,
        borrower_user_id: "u1",
        lender_user_id: null,
        amount: 50000,
        purpose: "Emergency",
        status: "active" as const,
        decided_by: "u2",
        created_at: "2026-12-01T00:00:00Z",
        updated_at: "2026-12-01T00:00:00Z",
      },
      {
        id: "personal-active",
        household_id: "h1",
        source: "member" as const,
        borrower_user_id: "u1",
        lender_user_id: "u2",
        amount: 30000,
        purpose: "Transport",
        status: "active" as const,
        decided_by: "u2",
        created_at: "2026-12-01T00:00:00Z",
        updated_at: "2026-12-01T00:00:00Z",
      },
      {
        id: "pool-settled",
        household_id: "h1",
        source: "pool" as const,
        borrower_user_id: "u1",
        lender_user_id: null,
        amount: 20000,
        purpose: "Settled",
        status: "settled" as const,
        decided_by: "u2",
        created_at: "2026-12-01T00:00:00Z",
        updated_at: "2026-12-01T00:00:00Z",
      },
    ];
    const repayments = [
      {
        id: "confirmed",
        loan_id: "pool-active",
        amount: 12000,
        note: null,
        status: "confirmed" as const,
        recorded_by: "u1",
        confirmed_by: "u2",
        decided_by: "u2",
        created_at: "2026-12-02T00:00:00Z",
        updated_at: "2026-12-02T00:00:00Z",
      },
      {
        id: "pending",
        loan_id: "pool-active",
        amount: 8000,
        note: null,
        status: "pending" as const,
        recorded_by: "u1",
        confirmed_by: null,
        decided_by: null,
        created_at: "2026-12-03T00:00:00Z",
        updated_at: "2026-12-03T00:00:00Z",
      },
    ];

    expect(computePoolLoanCashAdjustment(loans, repayments)).toBe(-38000);
  });

  it("adjusts cash on hand without changing weekly contribution or spending totals", () => {
    const transactions: Transaction[] = [
      {
        id: "contribution",
        household_id: "h1",
        recorded_by: "u1",
        paid_by: "u1",
        type: "contribution",
        amount: 50000,
        category: "contribution",
        description: "Weekly share",
        transaction_date: "2026-11-19",
        created_at: "2026-11-19T10:00:00Z",
      },
      {
        id: "expense",
        household_id: "h1",
        recorded_by: "u1",
        paid_by: "u1",
        type: "expense",
        funding_source: "pool",
        amount: 10000,
        category: "supplies",
        description: "Supplies",
        transaction_date: "2026-11-19",
        created_at: "2026-11-19T11:00:00Z",
      },
    ];
    const regular = computePeriodSummary(transactions, MEMBERS, 25000, "this_week", REF_DATE);
    const adjusted = computePeriodSummary(
      transactions,
      MEMBERS,
      25000,
      "this_week",
      REF_DATE,
      1,
      undefined,
      undefined,
      undefined,
      -30000,
    );

    expect(adjusted.allTimeBalance).toBe(regular.allTimeBalance - 30000);
    expect(adjusted.totalContributed).toBe(regular.totalContributed);
    expect(adjusted.totalSpent).toBe(regular.totalSpent);
  });
});

describe("fresh-start week cycles", () => {
  const members: HouseholdMember[] = ["u1", "u2", "u3"].map((id, i) => ({
    household_id: "h1",
    user_id: id,
    role: i === 0 ? "admin" : "member",
    joined_at: "2026-11-01T00:00:00Z",
    profile: {
      id,
      full_name: `Member ${i + 1}`,
      email: `${id}@example.com`,
      avatar_color: "#BFA377",
    },
  }));
  const contribution = (id: string, by: string, amount: number, date: string): Transaction => ({
    id,
    household_id: "h1",
    recorded_by: by,
    paid_by: by,
    type: "contribution",
    amount,
    category: "contribution",
    description: "Weekly contribution",
    transaction_date: date,
    created_at: `${date}T09:00:00Z`,
  });
  const transactions: Transaction[] = [
    contribution("old-1", "u1", 15000, "2026-12-02"),
    contribution("old-2", "u2", 15000, "2026-12-02"),
    contribution("old-3", "u3", 15000, "2026-12-02"),
    contribution("current", "u3", 20000, "2026-12-19"),
  ];
  const saturday = new Date(2026, 11, 19);

  it("uses the chosen weekday's most recent date as the fresh cycle start", () => {
    expect(computeWeekCycleStartISO(6, saturday)).toBe("2026-12-19");
    expect(computeWeekCycleStartISO(3, saturday)).toBe("2026-12-16");
  });

  it("does not apply prior-week shortfall to contributions after a fresh start", () => {
    const summary = computeWeeklySummary(
      transactions,
      members,
      15000,
      0,
      saturday,
      6,
      45000,
      null,
      "2026-12-19",
    );
    const u1 = summary.memberStatuses.find((member) => member.member.user_id === "u1")!;
    const u3 = summary.memberStatuses.find((member) => member.member.user_id === "u3")!;

    expect(u1.priorShortfall).toBe(0);
    expect(u1.remainingDue).toBe(15000);
    expect(u3.priorShortfall).toBe(0);
    expect(u3.contributedThisWeek).toBe(20000);
    expect(u3.advanceBalance).toBe(5000);
  });
});

describe("computeWhoOwesWhom", () => {
  it("allocates pairwise payments to the oldest debt items first", () => {
    expect(
      allocateDebtPayment(
        600,
        [
          {
            billId: "bill-old",
            sourceDate: "2026-10-01",
            fromUserId: "u1",
            toUserId: "u2",
            grossAmount: 400,
            sortDate: "2026-10-01",
          },
          {
            needId: "need-new",
            sourceDate: "2026-11-01",
            fromUserId: "u1",
            toUserId: "u2",
            grossAmount: 500,
            sortDate: "2026-11-01",
          },
        ],
        [],
      ),
    ).toEqual([
      {
        billId: "bill-old",
        needId: undefined,
        sourceDate: "2026-10-01",
        amount: 400,
      },
      {
        billId: undefined,
        needId: "need-new",
        sourceDate: "2026-11-01",
        amount: 200,
      },
    ]);
  });

  it("nets opposing 1-member bill and need debts into a single roommate transfer", () => {
    const bills: RecurringBill[] = [
      {
        id: "b1",
        household_id: "h1",
        created_by: "u1",
        title: "Wi-Fi",
        amount: 60000, // u1 covered -> u2 owes u1 30,000
        pool_amount_used: 0,
        category: "wifi_internet",
        due_day: 1,
        last_paid_month: "2026-11",
        paid_mode: "single",
        paid_by: "u1",
        settled_by: [],
        created_at: "2026-11-01T00:00:00Z",
      },
    ];
    const needs: HouseholdNeed[] = [
      {
        id: "n1",
        household_id: "h1",
        added_by: "u2",
        title: "Gas",
        actual_amount: 20000, // u2 covered -> u1 owes u2 10,000
        pool_amount_used: 0,
        paid_mode: "single",
        paid_by: "u2",
        settled_by: [],
        category: "supplies",
        is_bought: true,
        bought_at: "2026-11-19T10:00:00Z",
        created_at: "2026-11-19T09:00:00Z",
      },
    ];
    const transfers = computeWhoOwesWhom(MEMBERS, bills, needs);
    expect(transfers).toHaveLength(1);
    expect(transfers[0].from.user_id).toBe("u2");
    expect(transfers[0].to.user_id).toBe("u1");
    expect(transfers[0].amount).toBe(20000); // 30k - 10k net
    expect(transfers[0].grossAmount).toBe(20000);
    expect(transfers[0].paidAmount).toBe(0);
    expect(transfers[0].itemCount).toBe(2);
  });

  it("subtracts open partial debt payments and ignores already settled payments", () => {
    const bills: RecurringBill[] = [
      {
        id: "b1",
        household_id: "h1",
        created_by: "u1",
        title: "Electricity",
        amount: 20000, // u1 paid -> u2 owes u1 10,000
        pool_amount_used: 0,
        category: "electricity_water",
        due_day: 1,
        last_paid_month: "2026-12",
        paid_mode: "single",
        paid_by: "u1",
        settled_by: [],
        created_at: "2026-12-01T00:00:00Z",
      },
    ];
    const partial = computeWhoOwesWhom(MEMBERS, bills, [], [
      {
        id: "dp1",
        household_id: "h1",
        from_user_id: "u2",
        to_user_id: "u1",
        amount: 7000,
        recorded_by: "u1",
        settled_at: null,
        created_at: "2026-12-10T10:00:00Z",
      },
      {
        id: "dp-old",
        household_id: "h1",
        from_user_id: "u2",
        to_user_id: "u1",
        amount: 5000,
        recorded_by: "u1",
        settled_at: "2026-11-30T10:00:00Z",
        created_at: "2026-11-29T10:00:00Z",
      },
    ]);
    expect(partial).toHaveLength(1);
    expect(partial[0].grossAmount).toBe(10000);
    expect(partial[0].paidAmount).toBe(7000);
    expect(partial[0].amount).toBe(3000);
    expect(partial[0].payments).toHaveLength(1);

    // Paying the remaining 3,000 clears the balance completely
    const cleared = computeWhoOwesWhom(MEMBERS, bills, [], [
      {
        id: "dp1",
        household_id: "h1",
        from_user_id: "u2",
        to_user_id: "u1",
        amount: 7000,
        recorded_by: "u1",
        settled_at: null,
        created_at: "2026-12-10T10:00:00Z",
      },
      {
        id: "dp2",
        household_id: "h1",
        from_user_id: "u2",
        to_user_id: "u1",
        amount: 3000,
        recorded_by: "u1",
        settled_at: null,
        created_at: "2026-12-12T10:00:00Z",
      },
    ]);
    expect(cleared).toHaveLength(0);
  });

  it("does not turn a legacy pair payment into a debt in the opposite direction", () => {
    const bills: RecurringBill[] = [
      {
        id: "b-direction",
        household_id: "h1",
        created_by: "u1",
        title: "Electricity",
        amount: 20000,
        pool_amount_used: 0,
        category: "electricity_water",
        due_day: 1,
        last_paid_month: "2026-12",
        paid_mode: "single",
        paid_by: "u1",
        settled_by: [],
        created_at: "2026-12-01T00:00:00Z",
      },
    ];
    const transfers = computeWhoOwesWhom(MEMBERS, bills, [], [
      {
        id: "dp-opposite",
        household_id: "h1",
        from_user_id: "u1",
        to_user_id: "u2",
        amount: 15000,
        recorded_by: "u2",
        created_at: "2026-12-10T00:00:00Z",
      },
    ]);

    expect(transfers).toHaveLength(1);
    expect(transfers[0].from.user_id).toBe("u2");
    expect(transfers[0].to.user_id).toBe("u1");
    expect(transfers[0].amount).toBe(10000);
  });

  it("computes monthly recap spending comparison and top category delta", () => {
    const monthlyTxns: Transaction[] = [
      {
        id: "oct-1",
        household_id: "h1",
        recorded_by: "u1",
        type: "expense",
        amount: 100000,
        category: "food",
        description: "Oct groceries",
        transaction_date: "2026-10-15",
        created_at: "2026-10-15T10:00:00Z",
      },
      {
        id: "nov-pool",
        household_id: "h1",
        recorded_by: "u1",
        paid_by: "u1",
        type: "contribution",
        amount: 120000,
        category: "contribution",
        description: "Nov pool",
        transaction_date: "2026-11-05",
        created_at: "2026-11-05T09:00:00Z",
      },
      {
        id: "nov-food",
        household_id: "h1",
        recorded_by: "u1",
        type: "expense",
        amount: 80000,
        category: "food",
        description: "Nov groceries",
        transaction_date: "2026-11-12",
        created_at: "2026-11-12T10:00:00Z",
      },
      {
        id: "nov-power",
        household_id: "h1",
        recorded_by: "u2",
        type: "expense",
        amount: 10000,
        category: "electricity_water",
        description: "LUKU",
        transaction_date: "2026-11-18",
        created_at: "2026-11-18T11:00:00Z",
      },
    ];
    const recap = computeMonthlyRecap(monthlyTxns, new Date(2026, 10, 28));
    expect(recap.monthKey).toBe("2026-11");
    expect(recap.totalPooled).toBe(120000);
    expect(recap.totalSpent).toBe(90000);
    expect(recap.prevSpent).toBe(100000);
    expect(recap.spentDeltaPercent).toBe(-10);
    expect(recap.topCategory?.id).toBe("food");
    expect(recap.topCategory?.deltaPercent).toBe(-20);
    expect(recap.monthTransactions).toHaveLength(3);
  });

  it("evaluates PIN auto-lock timer thresholds accurately", () => {
    const start = 1_700_000_000_000;
    expect(shouldLockAfterBackground(start, start + 1_000, 0)).toBe(true);
    expect(shouldLockAfterBackground(start, start + 30_000, 60)).toBe(false);
    expect(shouldLockAfterBackground(start, start + 60_000, 60)).toBe(true);
    expect(shouldLockAfterBackground(start, start + 180_000, 300)).toBe(false);
    expect(shouldLockAfterBackground(start, start + 300_000, 300)).toBe(true);
    expect(shouldLockAfterBackground(null, start + 300_000, 60)).toBe(false);
  });

  it("computes top frequent expenses sorted by repeat count and recency", () => {
    const txs: Transaction[] = [
      {
        id: "e1",
        household_id: "h1",
        recorded_by: "u1",
        type: "expense",
        amount: 5000,
        category: "electricity_water",
        description: "Drinking water",
        transaction_date: "2026-11-10",
        created_at: "2026-11-10T10:00:00Z",
      },
      {
        id: "e2",
        household_id: "h1",
        recorded_by: "u1",
        type: "expense",
        amount: 6000,
        category: "electricity_water",
        description: "drinking water",
        transaction_date: "2026-11-17",
        created_at: "2026-11-17T10:00:00Z",
      },
      {
        id: "e3",
        household_id: "h1",
        recorded_by: "u2",
        type: "expense",
        amount: 20000,
        category: "electricity_water",
        description: "LUKU",
        transaction_date: "2026-11-18",
        created_at: "2026-11-18T12:00:00Z",
      },
      {
        id: "c1",
        household_id: "h1",
        recorded_by: "u1",
        type: "contribution",
        amount: 50000,
        category: "contribution",
        description: "Weekly pool",
        transaction_date: "2026-11-19",
        created_at: "2026-11-19T09:00:00Z",
      },
    ];
    const picks = computeFrequentExpenses(txs, 4);
    expect(picks).toHaveLength(2);
    expect(picks[0]).toEqual({
      description: "drinking water",
      category: "electricity_water",
      amount: 6000,
      count: 2,
    });
    expect(picks[1].description).toBe("LUKU");
  });

  it("handles single-entry own_pocket expenses without changing Cash on hand", () => {
    const txs: Transaction[] = [
      {
        id: "c-u1",
        household_id: "h1",
        recorded_by: "u1",
        paid_by: "u1",
        type: "contribution",
        funding_source: "pool",
        amount: 15000,
        category: "contribution",
        description: "Weekly pool",
        transaction_date: "2026-11-16",
        created_at: "2026-11-16T09:00:00Z",
      },
      {
        id: "e-u2-pocket",
        household_id: "h1",
        recorded_by: "u1",
        paid_by: "u2",
        type: "expense",
        funding_source: "own_pocket",
        amount: 10000,
        category: "food",
        description: "Rice & tomatoes",
        transaction_date: "2026-11-17",
        created_at: "2026-11-17T10:00:00Z",
      },
    ];

    const summary = computePeriodSummary(txs, MEMBERS, 15000, "this_week", new Date(2026, 10, 18), 1, 45000);
    // Cash on hand stays exact at 15,000 (u1's cash); u2's 10,000 own-pocket cancels out
    expect(summary.allTimeBalance).toBe(15000);
    expect(summary.totalSpent).toBe(10000);
    expect(summary.totalContributed).toBe(25000);
    expect(summary.remainingBalance).toBe(15000);

    // Credited to paid_by (u2), even though u1 recorded it
    const u2 = summary.memberStatuses.find((s) => s.member.user_id === "u2")!;
    expect(u2.contributedThisWeek).toBe(10000);
    expect(u2.remainingDue).toBe(5000);

    // Counted in member totals and monthly recap
    const totals = computeMemberTotals(MEMBERS, txs, [], [], "all_time");
    const u2Total = totals.find((t) => t.member.user_id === "u2")!;
    expect(u2Total.contributionsPaid).toBe(10000);
    expect(u2Total.items[0].label).toContain("own pocket");

    const recap = computeMonthlyRecap(txs, new Date(2026, 10, 20));
    expect(recap.totalPooled).toBe(25000);
    expect(recap.totalSpent).toBe(10000);
  });
});

describe("monthly budget cycle & custom month start day", () => {
  it("builds a custom monthly window spanning across calendar months", () => {
    // Dec 20 with monthStartDay = 15 -> Dec 15 .. Jan 14
    const win = getMonthWindow(0, new Date(2026, 11, 20), 15);
    expect(win.startISO).toBe("2026-12-15");
    expect(win.endISO).toBe("2027-01-14");
    expect(win.days.length).toBe(31);

    // Dec 10 with monthStartDay = 15 -> Nov 15 .. Dec 14
    const earlier = getMonthWindow(0, new Date(2026, 11, 10), 15);
    expect(earlier.startISO).toBe("2026-11-15");
    expect(earlier.endISO).toBe("2026-12-14");
  });

  it("tracks lump-sum 60k and 15k/week contributors together under a 60k monthly share", () => {
    const txs: Transaction[] = [
      {
        id: "m1",
        household_id: "h1",
        recorded_by: "u1",
        paid_by: "u1",
        type: "contribution",
        amount: 60000,
        category: "contribution",
        description: "Monthly pool share",
        transaction_date: "2026-12-16",
        created_at: "2026-12-16T08:00:00Z",
      },
      {
        id: "m2",
        household_id: "h1",
        recorded_by: "u2",
        paid_by: "u2",
        type: "contribution",
        amount: 15000,
        category: "contribution",
        description: "Week 1 installment",
        transaction_date: "2026-12-17",
        created_at: "2026-12-17T08:00:00Z",
      },
      {
        id: "e1",
        household_id: "h1",
        recorded_by: "u1",
        type: "expense",
        amount: 120000,
        category: "food",
        description: "Bulk monthly groceries",
        transaction_date: "2026-12-18",
        created_at: "2026-12-18T12:00:00Z",
      },
    ];

    const summary = computePeriodSummary(
      txs,
      MEMBERS,
      60000,
      "this_month",
      new Date(2026, 11, 20),
      6,
      180000,
      null,
      null,
      0,
      "monthly",
      15,
    );

    const u1 = summary.memberStatuses.find((m) => m.member.user_id === "u1")!;
    const u2 = summary.memberStatuses.find((m) => m.member.user_id === "u2")!;
    expect(u1.expectedShare).toBe(60000);
    expect(u1.remainingDue).toBe(0);
    expect(u2.expectedShare).toBe(60000);
    expect(u2.remainingDue).toBe(45000);
    expect(summary.totalSpent).toBe(120000);
  });

  it("suggests switching to Monthly when a Weekly house gets a >= 4x lump-sum contribution", () => {
    const txs: Transaction[] = [
      {
        id: "big-1",
        household_id: "h1",
        recorded_by: "u1",
        paid_by: "u1",
        type: "contribution",
        amount: 60000,
        category: "contribution",
        description: "Full month pool",
        transaction_date: "2026-12-19",
        created_at: "2026-12-19T09:00:00Z",
        payer: MEMBERS[0].profile,
      },
    ];

    const suggestion = detectMonthlySwitchSuggestion({
      budgetCycle: "weekly",
      memberWeeklyShare: 15000,
      transactions: txs,
      weekStartISO: "2026-12-19",
      weekEndISO: "2026-12-25",
    });

    expect(suggestion).not.toBeNull();
    expect(suggestion?.suggestedShare).toBe(60000);
    expect(suggestion?.suggestedMonthStartDay).toBe(19);
    expect(suggestion?.contributorName).toBe("Amani");

    // Returns null once already on monthly
    expect(
      detectMonthlySwitchSuggestion({
        budgetCycle: "monthly",
        memberWeeklyShare: 60000,
        transactions: txs,
        weekStartISO: "2026-12-19",
        weekEndISO: "2026-12-25",
      }),
    ).toBeNull();
  });

  it("computes cumulative spend trajectory, daily pace, forecast, and safe daily spend", () => {
    const win = getMonthWindow(0, new Date(2026, 11, 20), 15); // Dec 15 .. Jan 14 (31 days)
    const txs: Transaction[] = [
      {
        id: "t1",
        household_id: "h1",
        recorded_by: "u1",
        type: "expense",
        amount: 30000,
        category: "food",
        description: "Groceries",
        transaction_date: "2026-12-15",
        created_at: "2026-12-15T10:00:00Z",
      },
      {
        id: "t2",
        household_id: "h1",
        recorded_by: "u2",
        type: "expense",
        amount: 30000,
        category: "electricity_water",
        description: "LUKU",
        transaction_date: "2026-12-20",
        created_at: "2026-12-20T10:00:00Z",
      },
    ];
    // On Dec 20 (6 elapsed days: Dec 15..20, 25 remaining days)
    const traj = computeSpendTrajectory(txs, win, 180000, new Date(2026, 11, 20));
    expect(traj.currentSpent).toBe(60000);
    expect(traj.dailyPace).toBe(10000);
    expect(traj.remainingDays).toBe(25);
    expect(traj.projectedTotal).toBe(310000);
    expect(traj.willExceedBudget).toBe(true);
    expect(traj.safePerDayLeft).toBe(4800); // (180000 - 60000) / 25
  });

  it("carries forward positive overpayment into the next monthly cycle", () => {
    const txs: Transaction[] = [
      {
        id: "over-1",
        household_id: "h1",
        recorded_by: "u1",
        paid_by: "u1",
        type: "contribution",
        amount: 70000,
        category: "contribution",
        description: "60k + 10k early for next month",
        transaction_date: "2026-12-27",
        created_at: "2026-12-27T09:00:00Z",
      },
    ];

    // Next monthly cycle: Jan 26 .. Feb 25 (ref date Feb 1, 2027)
    const nextMonth = computePeriodSummary(
      txs,
      MEMBERS,
      60000,
      "this_month",
      new Date(2027, 1, 1),
      6,
      180000,
      null,
      null,
      0,
      "monthly",
      26,
    );

    const u1 = nextMonth.memberStatuses.find((m) => m.member.user_id === "u1")!;
    expect(u1.carryOverCredit).toBe(10000);
    expect(u1.remainingDue).toBe(50000);
    expect(nextMonth.appliedAdvanceCredit).toBe(10000);
  });
});
