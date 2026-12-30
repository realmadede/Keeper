import {
  EXPENSE_CATEGORIES,
  getCategoryMeta,
  isOwnPocketExpense,
  type BudgetCycle,
  type DebtPayment,
  type ExpenseCategoryId,
  type HouseholdMember,
  type HouseholdLoan,
  type HouseholdLoanRepayment,
  type HouseholdNeed,
  type PeriodKey,
  type RecurringBill,
  type Transaction,
  type WeeklyBoostEntry,
} from "../types";
import { toISODate } from "./format";
import { getBoostForWeek, sumPriorWeeklyBoostPerMember } from "./overspendPlan";

export interface WeekWindow {
  kind: "week" | "month";
  key: PeriodKey;
  offset: number;
  label: string;
  comparisonLabel: string; // "From last week" | "From last month"
  monthLabel: string;
  startISO: string;
  endISO: string;
  days: { iso: string; dayShort: string }[];
}

export interface DailyBarPoint {
  dayShort: string;
  iso: string;
  detailLabel: string;
  contributed: number;
  spent: number;
}

export interface CategoryBreakdownItem {
  id: ExpenseCategoryId;
  label: string;
  color: string;
  amount: number;
  percent: number;
}

export interface MemberContributionStatus {
  member: HouseholdMember;
  contributedThisWeek: number;
  carryOverCredit: number;
  priorShortfall: number;
  effectiveContributed: number;
  remainingDue: number;
  advanceBalance: number;
  weeksCoveredAhead: number;
  coveredByAdvance: boolean;
  spentRecordedThisWeek: number;
  expectedShare: number;
  percentOfShare: number;
}

export interface WeeklySummary {
  totalContributed: number;
  reservedForFutureWeeks: number;
  appliedAdvanceCredit: number;
  effectiveTotalContributed: number;
  totalSpent: number;
  remainingBalance: number;
  allTimeBalance: number;
  spentDeltaPct: number | null;
  contributedDeltaPct: number | null;
  dailySeries: DailyBarPoint[];
  categories: CategoryBreakdownItem[];
  memberStatuses: MemberContributionStatus[];
  weekTransactions: Transaction[];
}

export interface BillDueStatus {
  isPaidThisMonth: boolean;
  daysUntilDue: number;
  isDueSoon: boolean;
  isOverdue: boolean;
  statusLabel: string;
  paidDateLabel?: string;
  nextDueDateLabel?: string;
  nextDueDateISO?: string;
}

export const JS_DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
export const JS_DAY_FULL = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

/**
 * Resolves the household's 7-day cycle start weekday (0 = Sun .. 6 = Sat).
 * Automatically anchors to the weekday of the household's earliest recorded transaction
 * (or household creation date) unless a manual override (0..6) is set.
 */
export function resolveWeekStartDay(
  transactions: Transaction[],
  householdCreatedAt?: string,
  manualOverride?: number | null,
): { startDay: number; autoDay: number; isManual: boolean } {
  let earliestISO: string | null = null;
  for (const t of transactions) {
    if (!earliestISO || t.transaction_date < earliestISO) {
      earliestISO = t.transaction_date;
    }
  }

  let autoDay = 1; // Default Monday
  if (earliestISO && /^\d{4}-\d{2}-\d{2}$/.test(earliestISO)) {
    const [y, m, d] = earliestISO.split("-").map(Number);
    autoDay = new Date(y, m - 1, d).getDay();
  } else if (householdCreatedAt) {
    const parsed = new Date(householdCreatedAt);
    if (!Number.isNaN(parsed.getTime())) {
      autoDay = parsed.getDay();
    }
  }

  if (
    typeof manualOverride === "number" &&
    Number.isInteger(manualOverride) &&
    manualOverride >= 0 &&
    manualOverride <= 6
  ) {
    return { startDay: manualOverride, autoDay, isManual: true };
  }

  return { startDay: autoDay, autoDay, isManual: false };
}

/**
 * Fresh-start date for a newly chosen week start weekday: the most recent date (today or
 * earlier) that falls on that weekday, i.e. the start of the cycle that contains today.
 */
export function computeWeekCycleStartISO(startDay: number, referenceDate = new Date()): string {
  const normalized = ((startDay % 7) + 7) % 7;
  const delta = (referenceDate.getDay() - normalized + 7) % 7;
  const start = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate() - delta,
  );
  return toISODate(start);
}

export function getMonthKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

function formatLocalDateISO(year: number, month0: number, day: number): string {
  return `${year}-${String(month0 + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function getBillDueStatus(bill: RecurringBill, referenceDate = new Date()): BillDueStatus {
  const intervalMonths = Math.max(1, Math.round(bill.interval_months ?? 1));
  const year = referenceDate.getFullYear();
  const month = referenceDate.getMonth(); // 0..11
  const todayMidnight = new Date(year, month, referenceDate.getDate());
  const msPerDay = 24 * 3600 * 1000;
  const currentMonthKey = getMonthKey(referenceDate);

  if (bill.last_paid_month && /^\d{4}-\d{2}$/.test(bill.last_paid_month)) {
    const [paidYear, paidMonth1] = bill.last_paid_month.split("-").map(Number);
    const paidMonthIdx = paidMonth1 - 1;
    const paidMonthDays = new Date(paidYear, paidMonthIdx + 1, 0).getDate();
    const paidDay = Math.min(bill.due_day, paidMonthDays);
    const paidDate = new Date(paidYear, paidMonthIdx, paidDay);

    const targetMonthIdx = paidMonthIdx + intervalMonths;
    const nextYear = paidYear + Math.floor(targetMonthIdx / 12);
    const nextMonth0 = ((targetMonthIdx % 12) + 12) % 12;
    const nextMonthDays = new Date(nextYear, nextMonth0 + 1, 0).getDate();
    const nextDueDay = Math.min(bill.due_day, nextMonthDays);
    const nextDueDate = new Date(nextYear, nextMonth0, nextDueDay);
    const nextDueDateISO = formatLocalDateISO(nextYear, nextMonth0, nextDueDay);
    const daysLeft = Math.round((nextDueDate.getTime() - todayMidnight.getTime()) / msPerDay);

    const paidDateLabel = paidDate.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
    const nextDueDateLabel = nextDueDate.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });

    if (intervalMonths === 1 && bill.last_paid_month === currentMonthKey) {
      return {
        isPaidThisMonth: true,
        daysUntilDue: daysLeft,
        isDueSoon: false,
        isOverdue: false,
        statusLabel: "Paid this month",
        paidDateLabel,
        nextDueDateLabel,
        nextDueDateISO,
      };
    }

    if (todayMidnight < nextDueDate) {
      if (daysLeft <= 3) {
        return {
          isPaidThisMonth: false,
          daysUntilDue: daysLeft,
          isDueSoon: true,
          isOverdue: false,
          statusLabel: `Due in ${daysLeft} ${daysLeft === 1 ? "day" : "days"}`,
          paidDateLabel,
          nextDueDateLabel,
          nextDueDateISO,
        };
      }
      if (intervalMonths === 1 && bill.last_paid_month < currentMonthKey) {
        return {
          isPaidThisMonth: false,
          daysUntilDue: daysLeft,
          isDueSoon: false,
          isOverdue: false,
          statusLabel: `Due day ${nextDueDay} (in ${daysLeft}d)`,
          paidDateLabel,
          nextDueDateLabel,
          nextDueDateISO,
        };
      }
      return {
        isPaidThisMonth: true,
        daysUntilDue: daysLeft,
        isDueSoon: false,
        isOverdue: false,
        statusLabel: intervalMonths === 1 ? "Paid this month" : `Settled · due ${nextDueDateLabel}`,
        paidDateLabel,
        nextDueDateLabel,
        nextDueDateISO,
      };
    }

    if (daysLeft === 0) {
      return {
        isPaidThisMonth: false,
        daysUntilDue: 0,
        isDueSoon: true,
        isOverdue: false,
        statusLabel: "Due today",
        paidDateLabel,
        nextDueDateLabel,
        nextDueDateISO,
      };
    }

    const overdueDays = Math.abs(daysLeft);
    return {
      isPaidThisMonth: false,
      daysUntilDue: daysLeft,
      isDueSoon: true,
      isOverdue: true,
      statusLabel: `Overdue by ${overdueDays} ${overdueDays === 1 ? "day" : "days"}`,
      paidDateLabel,
      nextDueDateLabel,
      nextDueDateISO,
    };
  }

  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const clampedDueDay = Math.min(bill.due_day, daysInMonth);
  const diff = clampedDueDay - referenceDate.getDate();
  const nextDueDateISO = formatLocalDateISO(year, month, clampedDueDay);
  const nextDueDateLabel = new Date(year, month, clampedDueDay).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });

  if (diff < 0) {
    const overdueDays = Math.abs(diff);
    return {
      isPaidThisMonth: false,
      daysUntilDue: diff,
      isDueSoon: true,
      isOverdue: true,
      statusLabel: `Overdue by ${overdueDays} ${overdueDays === 1 ? "day" : "days"}`,
      nextDueDateLabel,
      nextDueDateISO,
    };
  }
  if (diff === 0) {
    return {
      isPaidThisMonth: false,
      daysUntilDue: 0,
      isDueSoon: true,
      isOverdue: false,
      statusLabel: "Due today",
      nextDueDateLabel,
      nextDueDateISO,
    };
  }
  if (diff <= 3) {
    return {
      isPaidThisMonth: false,
      daysUntilDue: diff,
      isDueSoon: true,
      isOverdue: false,
      statusLabel: `Due in ${diff} ${diff === 1 ? "day" : "days"}`,
      nextDueDateLabel,
      nextDueDateISO,
    };
  }
  return {
    isPaidThisMonth: false,
    daysUntilDue: diff,
    isDueSoon: false,
    isOverdue: false,
    statusLabel: `Due day ${clampedDueDay} (in ${diff}d)`,
    nextDueDateLabel,
    nextDueDateISO,
  };
}

/**
 * Returns the 7-day window starting on `startDayOfWeek` (0=Sun..6=Sat, default 1=Mon)
 * containing `referenceDate`, shifted by `weekOffset` weeks.
 */
export function getWeekWindow(
  weekOffset = 0,
  referenceDate = new Date(),
  startDayOfWeek = 1,
): WeekWindow {
  const base = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate(),
  );
  const jsDay = base.getDay();
  const normalizedStart = ((startDayOfWeek % 7) + 7) % 7;
  const diffToStart = -((jsDay - normalizedStart + 7) % 7);
  const cycleStart = new Date(base);
  cycleStart.setDate(base.getDate() + diffToStart + weekOffset * 7);

  const days = Array.from({ length: 7 }, (_, idx) => {
    const d = new Date(cycleStart);
    d.setDate(cycleStart.getDate() + idx);
    return { iso: toISODate(d), dayShort: JS_DAY_SHORT[d.getDay()] };
  });

  const cycleEnd = new Date(cycleStart);
  cycleEnd.setDate(cycleStart.getDate() + 6);

  let label = "This Week";
  let key: PeriodKey = "this_week";
  if (weekOffset === -1) {
    label = "Last Week";
    key = "last_week";
  } else if (weekOffset < -1) {
    label = `${cycleStart.toLocaleDateString("en-US", { month: "short", day: "numeric" })} - ${cycleEnd.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
    key = "two_weeks_ago";
  }

  const monthLabel = cycleStart.toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });

  return {
    kind: "week",
    key,
    offset: weekOffset,
    label,
    comparisonLabel: "From last week",
    monthLabel,
    startISO: days[0].iso,
    endISO: days[6].iso,
    days,
  };
}

export function getMonthWindow(
  monthOffset = 0,
  referenceDate = new Date(),
  monthStartDay = 1,
): WeekWindow {
  const safeStartDay = Math.min(28, Math.max(1, Math.round(monthStartDay || 1)));
  let start: Date;
  let end: Date;

  if (safeStartDay === 1) {
    start = new Date(referenceDate.getFullYear(), referenceDate.getMonth() + monthOffset, 1);
    end = new Date(start.getFullYear(), start.getMonth() + 1, 0);
  } else {
    const baseMonthShift = referenceDate.getDate() >= safeStartDay ? 0 : -1;
    start = new Date(
      referenceDate.getFullYear(),
      referenceDate.getMonth() + baseMonthShift + monthOffset,
      safeStartDay,
    );
    const nextStart = new Date(start.getFullYear(), start.getMonth() + 1, safeStartDay);
    end = new Date(nextStart.getFullYear(), nextStart.getMonth(), nextStart.getDate() - 1);
  }

  const days: { iso: string; dayShort: string }[] = [];
  const cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  while (cursor <= end) {
    days.push({ iso: toISODate(cursor), dayShort: String(cursor.getDate()) });
    cursor.setDate(cursor.getDate() + 1);
  }

  const monthLabel =
    safeStartDay === 1
      ? start.toLocaleDateString("en-US", {
          month: "long",
          year: "numeric",
        })
      : `${start.toLocaleDateString("en-US", { month: "short", day: "numeric" })} – ${end.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;

  return {
    kind: "month",
    key: monthOffset === 0 ? "this_month" : "last_month",
    offset: monthOffset,
    label: monthOffset === 0 ? "This Month" : "Last Month",
    comparisonLabel: "From last month",
    monthLabel,
    startISO: toISODate(start),
    endISO: toISODate(end),
    days,
  };
}

export function getPeriodWindow(
  periodKey: PeriodKey,
  referenceDate = new Date(),
  startDayOfWeek = 1,
  monthStartDay = 1,
): WeekWindow {
  switch (periodKey) {
    case "this_week":
      return getWeekWindow(0, referenceDate, startDayOfWeek);
    case "last_week":
      return getWeekWindow(-1, referenceDate, startDayOfWeek);
    case "two_weeks_ago":
      return getWeekWindow(-2, referenceDate, startDayOfWeek);
    case "this_month":
      return getMonthWindow(0, referenceDate, monthStartDay);
    case "last_month":
      return getMonthWindow(-1, referenceDate, monthStartDay);
  }
}

export interface SpendTrajectoryPoint {
  iso: string;
  label: string;
  dailySpent: number;
  cumulativeSpent: number;
  isFuture: boolean;
}

export interface SpendTrajectory {
  points: SpendTrajectoryPoint[];
  lastActualIndex: number;
  currentSpent: number;
  dailyPace: number;
  projectedTotal: number;
  safePerDayLeft: number | null;
  remainingDays: number;
  willExceedBudget: boolean;
  rangeLabel: string;
}

/**
 * Computes a cumulative day-by-day spend trajectory and end-of-cycle linear forecast
 * for the active week or custom monthly cycle.
 */
export function computeSpendTrajectory(
  transactions: Transaction[],
  periodWindow: WeekWindow,
  targetBudget: number,
  referenceDate = new Date(),
): SpendTrajectory {
  const todayISO = toISODate(referenceDate);
  const dailySpendMap = new Map<string, number>();

  for (const tx of transactions) {
    if (tx.type !== "expense") continue;
    if (tx.transaction_date < periodWindow.startISO || tx.transaction_date > periodWindow.endISO) {
      continue;
    }
    dailySpendMap.set(tx.transaction_date, (dailySpendMap.get(tx.transaction_date) ?? 0) + tx.amount);
  }

  let running = 0;
  let lastActualIndex = -1;
  const points: SpendTrajectoryPoint[] = periodWindow.days.map((d, idx) => {
    const isFuture = d.iso > todayISO;
    const dailySpent = isFuture ? 0 : (dailySpendMap.get(d.iso) ?? 0);
    if (!isFuture) {
      running += dailySpent;
      lastActualIndex = idx;
    }
    const [y, m, day] = d.iso.split("-").map(Number);
    const label = new Date(y, (m || 1) - 1, day || 1).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
    });
    return {
      iso: d.iso,
      label,
      dailySpent,
      cumulativeSpent: running,
      isFuture,
    };
  });

  if (lastActualIndex < 0 && points.length > 0) {
    lastActualIndex = 0;
  }

  const totalDays = Math.max(1, points.length);
  const elapsedDays = Math.max(1, lastActualIndex + 1);
  const remainingDays = Math.max(0, totalDays - elapsedDays);
  const currentSpent = points[lastActualIndex]?.cumulativeSpent ?? 0;
  const dailyPace = Math.round(currentSpent / elapsedDays);
  const projectedTotal =
    remainingDays === 0 ? currentSpent : Math.round(currentSpent + dailyPace * remainingDays);
  const safePerDayLeft =
    targetBudget > 0 && remainingDays > 0
      ? Math.max(0, Math.floor((targetBudget - currentSpent) / remainingDays))
      : null;
  const willExceedBudget = targetBudget > 0 && projectedTotal > targetBudget;

  const firstLabel = points[0]?.label ?? periodWindow.startISO;
  const lastLabel = points[points.length - 1]?.label ?? periodWindow.endISO;

  return {
    points,
    lastActualIndex,
    currentSpent,
    dailyPace,
    projectedTotal,
    safePerDayLeft,
    remainingDays,
    willExceedBudget,
    rangeLabel: `${firstLabel} – ${lastLabel}`,
  };
}

export interface MonthlySwitchSuggestion {
  suggestedShare: number;
  detectedAmount: number;
  suggestedMonthStartDay: number;
  contributorName: string;
  triggerTxId: string;
}

/**
 * Detects when a household currently on a Weekly cycle records a single lump-sum
 * contribution >= 4x the weekly member share (e.g. 60k on a 15k/week plan),
 * returning a 1-tap suggestion to switch to Monthly budgeting instead of silently flipping.
 */
export function detectMonthlySwitchSuggestion(params: {
  budgetCycle: BudgetCycle;
  memberWeeklyShare: number;
  transactions: Transaction[];
  weekStartISO: string;
  weekEndISO: string;
}): MonthlySwitchSuggestion | null {
  if (params.budgetCycle !== "weekly" || params.memberWeeklyShare <= 0) return null;
  const threshold = params.memberWeeklyShare * 4;

  const match = params.transactions.find(
    (tx) =>
      tx.type === "contribution" &&
      tx.transaction_date >= params.weekStartISO &&
      tx.transaction_date <= params.weekEndISO &&
      tx.amount >= threshold,
  );
  if (!match) return null;

  const rawDay = Number(match.transaction_date.slice(8, 10)) || 1;
  const suggestedMonthStartDay = Math.min(28, Math.max(1, rawDay));
  const contributorName =
    match.payer?.full_name?.trim().split(/\s+/)[0] ||
    match.recorder?.full_name?.trim().split(/\s+/)[0] ||
    "A roommate";

  return {
    suggestedShare: Math.round(match.amount),
    detectedAmount: Math.round(match.amount),
    suggestedMonthStartDay,
    contributorName,
    triggerTxId: match.id,
  };
}

function pctChange(current: number, previous: number): number | null {
  if (previous <= 0) return current > 0 ? 100 : null;
  return Math.round(((current - previous) / previous) * 100);
}

export function computeAllTimeBalance(transactions: Transaction[]): number {
  let balance = 0;
  for (const t of transactions) {
    if (t.type === "contribution") balance += t.amount;
    else if (!isOwnPocketExpense(t)) balance -= t.amount;
  }
  return balance;
}

export function computePoolLoanCashAdjustment(
  loans: HouseholdLoan[],
  repayments: HouseholdLoanRepayment[],
): number {
  const repaidByLoan = new Map<string, number>();
  for (const repayment of repayments) {
    if (repayment.status !== "confirmed") continue;
    repaidByLoan.set(
      repayment.loan_id,
      (repaidByLoan.get(repayment.loan_id) ?? 0) + repayment.amount,
    );
  }

  return loans.reduce((adjustment, loan) => {
    if (loan.source !== "pool" || loan.status !== "active") return adjustment;
    return adjustment - Math.max(0, loan.amount - (repaidByLoan.get(loan.id) ?? 0));
  }, 0);
}

export function computePeriodSummary(
  transactions: Transaction[],
  members: HouseholdMember[],
  memberWeeklyShare: number,
  periodKey: PeriodKey = "this_week",
  referenceDate = new Date(),
  startDayOfWeek = 1,
  weeklyBudgetTarget?: number,
  weeklyBoosts?: WeeklyBoostEntry[] | null,
  cycleStartISO?: string | null,
  poolCashAdjustment = 0,
  budgetCycle: BudgetCycle = "weekly",
  monthStartDay = 1,
): WeeklySummary {
  const normalizedStart = ((startDayOfWeek % 7) + 7) % 7;
  const currentPeriod = getPeriodWindow(periodKey, referenceDate, normalizedStart, monthStartDay);
  const prevPeriod =
    currentPeriod.kind === "week"
      ? getWeekWindow(currentPeriod.offset - 1, referenceDate, normalizedStart)
      : getMonthWindow(currentPeriod.offset - 1, referenceDate, monthStartDay);

  const periodTransactions = transactions.filter(
    (t) => t.transaction_date >= currentPeriod.startISO && t.transaction_date <= currentPeriod.endISO,
  );
  const prevTransactions = transactions.filter(
    (t) => t.transaction_date >= prevPeriod.startISO && t.transaction_date <= prevPeriod.endISO,
  );

  let totalContributed = 0;
  let totalSpent = 0;
  for (const t of periodTransactions) {
    if (t.type === "contribution") {
      totalContributed += t.amount;
    } else {
      totalSpent += t.amount;
      if (isOwnPocketExpense(t)) totalContributed += t.amount;
    }
  }

  let prevContributed = 0;
  let prevSpent = 0;
  for (const t of prevTransactions) {
    if (t.type === "contribution") {
      prevContributed += t.amount;
    } else {
      prevSpent += t.amount;
      if (isOwnPocketExpense(t)) prevContributed += t.amount;
    }
  }

  let dailySeries: DailyBarPoint[];

  if (currentPeriod.kind === "week") {
    const dailyMap = new Map<string, DailyBarPoint>();
    for (const d of currentPeriod.days) {
      dailyMap.set(d.iso, {
        dayShort: d.dayShort,
        iso: d.iso,
        detailLabel: d.iso,
        contributed: 0,
        spent: 0,
      });
    }
    for (const t of periodTransactions) {
      const point = dailyMap.get(t.transaction_date);
      if (!point) continue;
      if (t.type === "contribution") {
        point.contributed += t.amount;
      } else {
        point.spent += t.amount;
        if (isOwnPocketExpense(t)) point.contributed += t.amount;
      }
    }
    dailySeries = currentPeriod.days.map((d) => dailyMap.get(d.iso)!);
  } else {
    // Group monthly view cleanly into W1..W5 buckets across the custom or calendar month window
    const totalDays = currentPeriod.days.length;
    const bucketCount = Math.ceil(totalDays / 7);
    const dayIndexMap = new Map<string, number>();
    currentPeriod.days.forEach((d, i) => dayIndexMap.set(d.iso, i));

    dailySeries = Array.from({ length: bucketCount }, (_, idx) => {
      const startIdx = idx * 7;
      const endIdx = Math.min(totalDays - 1, (idx + 1) * 7 - 1);
      const startISO = currentPeriod.days[startIdx].iso;
      const endISO = currentPeriod.days[endIdx].iso;
      const [sy, sm, sd] = startISO.split("-").map(Number);
      const [ey, em, ed] = endISO.split("-").map(Number);
      const startLabel = new Date(sy, (sm || 1) - 1, sd || 1).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
      });
      const endLabel =
        sm === em
          ? String(ed)
          : new Date(ey, (em || 1) - 1, ed || 1).toLocaleDateString("en-US", {
              month: "short",
              day: "numeric",
            });
      return {
        dayShort: `W${idx + 1}`,
        iso: startISO,
        detailLabel: `${startLabel}-${endLabel}`,
        contributed: 0,
        spent: 0,
      };
    });

    for (const t of periodTransactions) {
      const dayIdx = dayIndexMap.get(t.transaction_date);
      if (dayIdx === undefined) continue;
      const bucketIdx = Math.min(bucketCount - 1, Math.floor(dayIdx / 7));
      if (t.type === "contribution") {
        dailySeries[bucketIdx].contributed += t.amount;
      } else {
        dailySeries[bucketIdx].spent += t.amount;
        if (isOwnPocketExpense(t)) dailySeries[bucketIdx].contributed += t.amount;
      }
    }
  }

  const categoryTotals = new Map<ExpenseCategoryId, number>();
  for (const t of periodTransactions) {
    if (t.type === "expense" && t.category !== "contribution") {
      categoryTotals.set(t.category, (categoryTotals.get(t.category) ?? 0) + t.amount);
    }
  }

  const categories: CategoryBreakdownItem[] = EXPENSE_CATEGORIES.map((cat) => {
    const amount = categoryTotals.get(cat.id) ?? 0;
    const percent = totalSpent > 0 ? Number(((amount / totalSpent) * 100).toFixed(1)) : 0;
    return {
      id: cat.id,
      label: cat.label,
      color: cat.color,
      amount,
      percent,
    };
  })
    .filter((c) => c.amount > 0)
    .sort((a, b) => b.amount - a.amount);

  const activeWeekBoost =
    budgetCycle === "weekly" && currentPeriod.kind === "week"
      ? getBoostForWeek(weeklyBoosts, currentPeriod.startISO)
      : null;
  const baseExpectedShare =
    budgetCycle === "monthly"
      ? currentPeriod.kind === "month"
        ? memberWeeklyShare
        : Math.round(memberWeeklyShare / 4)
      : currentPeriod.kind === "month"
        ? memberWeeklyShare * 4
        : memberWeeklyShare;
  const expectedShare = baseExpectedShare + (activeWeekBoost?.extraPerMember ?? 0);

  const toCycleStartMs = (iso: string): number => {
    const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
    const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
    const day = dt.getUTCDay();
    const diff = -((day - normalizedStart + 7) % 7);
    dt.setUTCDate(dt.getUTCDate() + diff);
    return dt.getTime();
  };

  const toCycleStartISO = (iso: string): string => {
    const dt = new Date(toCycleStartMs(iso));
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
    const d = String(dt.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  };

  const freshStartISO =
    cycleStartISO && /^\d{4}-\d{2}-\d{2}$/.test(cycleStartISO) ? cycleStartISO : null;
  const priorTransactions = transactions.filter(
    (t) =>
      t.transaction_date < currentPeriod.startISO &&
      (!freshStartISO || t.transaction_date >= freshStartISO),
  );
  let earliestPriorISO: string | null = null;
  for (const t of priorTransactions) {
    if (!earliestPriorISO || t.transaction_date < earliestPriorISO) {
      earliestPriorISO = t.transaction_date;
    }
  }
  const currentStartMondayMs = toCycleStartMs(currentPeriod.startISO);
  const WEEK_MS = 7 * 24 * 3600 * 1000;

  const memberStatuses: MemberContributionStatus[] = members.map((member) => {
    let contributedThisWeek = 0;
    let spentRecordedThisWeek = 0;
    for (const t of periodTransactions) {
      const countsAsContribution = t.type === "contribution" || isOwnPocketExpense(t);
      if (countsAsContribution) {
        const creditedUserId = t.paid_by || t.recorded_by;
        if (creditedUserId === member.user_id) contributedThisWeek += t.amount;
      }
      if (t.type === "expense" && t.recorded_by === member.user_id) {
        spentRecordedThisWeek += t.amount;
      }
    }

    let priorContributed = 0;
    let earliestMemberPriorISO: string | null = null;
    for (const t of priorTransactions) {
      if (t.type === "contribution" || isOwnPocketExpense(t)) {
        const creditedUserId = t.paid_by || t.recorded_by;
        if (creditedUserId === member.user_id) {
          priorContributed += t.amount;
          if (!earliestMemberPriorISO || t.transaction_date < earliestMemberPriorISO) {
            earliestMemberPriorISO = t.transaction_date;
          }
        }
      }
    }

    let carryOverCredit = 0;
    let priorShortfall = 0;
    if (budgetCycle === "weekly" && memberWeeklyShare > 0 && priorContributed > 0 && earliestPriorISO) {
      const joinedISO = member.joined_at ? member.joined_at.slice(0, 10) : earliestPriorISO;
      const rawAnchorISO =
        earliestMemberPriorISO && earliestMemberPriorISO < joinedISO
          ? earliestMemberPriorISO
          : joinedISO > earliestPriorISO
            ? joinedISO
            : earliestPriorISO;
      const anchorISO =
        freshStartISO && rawAnchorISO < freshStartISO ? freshStartISO : rawAnchorISO;
      if (anchorISO < currentPeriod.startISO) {
        const elapsedWeeks = Math.max(
          1,
          Math.round((currentStartMondayMs - toCycleStartMs(anchorISO)) / WEEK_MS),
        );
        const priorBoostPerMember = sumPriorWeeklyBoostPerMember(
          weeklyBoosts,
          toCycleStartISO(anchorISO),
          currentPeriod.startISO,
        );
        const priorExpected = elapsedWeeks * memberWeeklyShare + priorBoostPerMember;
        carryOverCredit = Math.max(0, priorContributed - priorExpected);
        priorShortfall = Math.max(0, priorExpected - priorContributed);
      }
    } else if (budgetCycle === "monthly" && currentPeriod.kind === "month" && memberWeeklyShare > 0) {
      let prevMonthMemberContributed = 0;
      for (const t of prevTransactions) {
        if (t.type === "contribution" || isOwnPocketExpense(t)) {
          const creditedUserId = t.paid_by || t.recorded_by;
          if (creditedUserId === member.user_id) {
            prevMonthMemberContributed += t.amount;
          }
        }
      }
      if (prevMonthMemberContributed > memberWeeklyShare) {
        carryOverCredit = prevMonthMemberContributed - memberWeeklyShare;
      }
    }

    // Prior unpaid shortfall is deducted from this week's contribution until cleared
    const effectiveContributed = contributedThisWeek + carryOverCredit - priorShortfall;
    const remainingDue =
      expectedShare > 0 ? Math.max(0, expectedShare - effectiveContributed) : 0;
    const advanceBalance =
      expectedShare > 0 ? Math.max(0, effectiveContributed - expectedShare) : 0;
    const weeksCoveredAhead =
      memberWeeklyShare > 0 && advanceBalance > 0
        ? Math.floor(advanceBalance / memberWeeklyShare)
        : 0;
    const coveredByAdvance =
      expectedShare > 0 &&
      contributedThisWeek < expectedShare &&
      effectiveContributed >= expectedShare;

    const percentOfShare =
      expectedShare > 0
        ? Math.max(0, Math.min(100, Math.round((effectiveContributed / expectedShare) * 100)))
        : 100;
    return {
      member,
      contributedThisWeek,
      carryOverCredit,
      priorShortfall,
      effectiveContributed,
      remainingDue,
      advanceBalance,
      weeksCoveredAhead,
      coveredByAdvance,
      spentRecordedThisWeek,
      expectedShare,
      percentOfShare,
    };
  });

  const allTimeBalance = computeAllTimeBalance(transactions) + poolCashAdjustment;
  const priorPoolBalance = Math.max(0, allTimeBalance - (totalContributed - totalSpent));
  const isActiveCycleWithShare =
    memberWeeklyShare > 0 &&
    ((budgetCycle === "weekly" && currentPeriod.kind === "week") ||
      (budgetCycle === "monthly" && currentPeriod.kind === "month"));
  let reservedForFutureWeeks = 0;
  let rawAppliedAdvance = 0;
  if (isActiveCycleWithShare) {
    for (const s of memberStatuses) {
      const neededFromThisWeekCash = Math.max(
        0,
        s.expectedShare + s.priorShortfall - s.carryOverCredit,
      );
      reservedForFutureWeeks += Math.max(0, s.contributedThisWeek - neededFromThisWeekCash);
      rawAppliedAdvance += Math.min(
        s.carryOverCredit,
        Math.max(0, s.expectedShare - s.contributedThisWeek),
      );
    }
    reservedForFutureWeeks = Math.min(reservedForFutureWeeks, totalContributed);
  }
  const boostedWeeklyTarget = (weeklyBudgetTarget ?? 0) + (activeWeekBoost?.extraTotal ?? 0);
  const houseExpectedPool = Math.max(boostedWeeklyTarget, expectedShare * members.length);
  const appliedAdvanceCredit =
    isActiveCycleWithShare && houseExpectedPool > 0
      ? Math.min(rawAppliedAdvance, priorPoolBalance)
      : 0;
  const effectiveTotalContributed =
    totalContributed - reservedForFutureWeeks + appliedAdvanceCredit;

  return {
    totalContributed,
    reservedForFutureWeeks,
    appliedAdvanceCredit,
    effectiveTotalContributed,
    totalSpent,
    remainingBalance: effectiveTotalContributed - totalSpent,
    allTimeBalance,
    spentDeltaPct: pctChange(totalSpent, prevSpent),
    contributedDeltaPct: pctChange(effectiveTotalContributed, prevContributed),
    dailySeries,
    categories,
    memberStatuses,
    weekTransactions: periodTransactions,
  };
}

/** Backwards-compatible helper for weekly summaries. */
export function computeWeeklySummary(
  transactions: Transaction[],
  members: HouseholdMember[],
  memberWeeklyShare: number,
  weekOffset = 0,
  referenceDate = new Date(),
  startDayOfWeek = 1,
  weeklyBudgetTarget?: number,
  weeklyBoosts?: WeeklyBoostEntry[] | null,
  cycleStartISO?: string | null,
): WeeklySummary {
  const key: PeriodKey =
    weekOffset === 0 ? "this_week" : weekOffset === -1 ? "last_week" : "two_weeks_ago";
  return computePeriodSummary(
    transactions,
    members,
    memberWeeklyShare,
    key,
    referenceDate,
    startDayOfWeek,
    weeklyBudgetTarget,
    weeklyBoosts,
    cycleStartISO,
  );
}

export interface MemberTotalItem {
  source: "contribution" | "bill" | "need";
  label: string;
  amount: number;
  dateLabel?: string;
}

export interface MemberTotalSummary {
  member: HouseholdMember;
  contributionsPaid: number;
  billsPaid: number;
  needsPaid: number;
  totalPaid: number;
  netPayback: number; // > 0 means others owe this member; < 0 means this member owes others
  items: MemberTotalItem[];
}

/**
 * Computes every roommate's true out-of-pocket total across Contributions, Bills, and Needs.
 * Subtracts `pool_amount_used` from Bills and Needs so leftover contribution cash is never double-counted.
 */
export function computeMemberTotals(
  members: HouseholdMember[],
  transactions: Transaction[],
  bills: RecurringBill[],
  needs: HouseholdNeed[],
  scope: "all_time" | "this_month" = "all_time",
  referenceDate = new Date(),
  debtPayments: DebtPayment[] = [],
): MemberTotalSummary[] {
  const monthPrefix = getMonthKey(referenceDate);
  const memberCount = Math.max(1, members.length);

  const byUser = new Map<string, MemberTotalSummary>();
  for (const member of members) {
    byUser.set(member.user_id, {
      member,
      contributionsPaid: 0,
      billsPaid: 0,
      needsPaid: 0,
      totalPaid: 0,
      netPayback: 0,
      items: [],
    });
  }

  // 1. Contributions (including single-entry own-pocket expenses credited toward weekly share)
  for (const t of transactions) {
    const ownPocket = isOwnPocketExpense(t);
    if (t.type !== "contribution" && !ownPocket) continue;
    if (scope === "this_month" && !t.transaction_date.startsWith(monthPrefix)) continue;
    const creditedId = t.paid_by || t.recorded_by;
    const entry = byUser.get(creditedId);
    if (!entry) continue;
    entry.contributionsPaid += t.amount;
    entry.items.push({
      source: "contribution",
      label: ownPocket
        ? `${t.description || "Household purchase"} (own pocket)`
        : t.description || "Weekly contribution",
      amount: t.amount,
      dateLabel: t.transaction_date,
    });
  }

  // 2. Paid Bills (non-pool remainder only)
  for (const b of bills) {
    if (!b.last_paid_month) continue;
    if (scope === "this_month" && b.last_paid_month !== monthPrefix) continue;
    const poolUsed = Math.max(0, Math.min(b.amount, b.pool_amount_used ?? 0));
    const remainder = Math.max(0, b.amount - poolUsed);
    if (remainder <= 0) continue;
    const share = Math.round(remainder / memberCount);

    if (b.paid_mode === "single" && b.paid_by && byUser.has(b.paid_by)) {
      const payer = byUser.get(b.paid_by)!;
      const settledSet = new Set(b.settled_by ?? []);
      let paidBackByOthers = 0;
      for (const m of members) {
        if (m.user_id === b.paid_by) continue;
        const other = byUser.get(m.user_id)!;
        const paidBack = settledSet.has(m.user_id)
          ? share
          : getDebtItemPaymentStatus(
              "bill",
              b.id,
              m.user_id,
              b.paid_by,
              share,
              debtPayments,
              `${b.last_paid_month}-01`,
            ).paidAmount;
        if (paidBack > 0) {
          paidBackByOthers += paidBack;
          other.billsPaid += paidBack;
          other.items.push({
            source: "bill",
            label: `${b.title} (paid back)`,
            amount: paidBack,
            dateLabel: b.last_paid_month,
          });
        }
      }
      const payerNet = Math.max(0, remainder - paidBackByOthers);
      payer.billsPaid += payerNet;
      payer.items.push({
        source: "bill",
        label: paidBackByOthers > 0 ? `${b.title} (net after payback)` : `${b.title} (covered)`,
        amount: payerNet,
        dateLabel: b.last_paid_month,
      });
    } else {
      for (const m of members) {
        const entry = byUser.get(m.user_id)!;
        entry.billsPaid += share;
        entry.items.push({
          source: "bill",
          label: `${b.title} (split)`,
          amount: share,
          dateLabel: b.last_paid_month,
        });
      }
    }
  }

  // 3. Bought Needs (non-pool remainder only)
  for (const n of needs) {
    if (!n.is_bought) continue;
    const finalAmt = n.actual_amount ?? n.estimated_amount ?? 0;
    if (finalAmt <= 0) continue;
    const dateStr = (n.bought_at || n.created_at || "").slice(0, 10);
    if (scope === "this_month" && !dateStr.startsWith(monthPrefix)) continue;
    const poolUsed = Math.max(0, Math.min(finalAmt, n.pool_amount_used ?? 0));
    const remainder = Math.max(0, finalAmt - poolUsed);
    if (remainder <= 0) continue;
    const share = Math.round(remainder / memberCount);

    if (n.paid_mode === "single" && n.paid_by && byUser.has(n.paid_by)) {
      const payer = byUser.get(n.paid_by)!;
      const settledSet = new Set(n.settled_by ?? []);
      let paidBackByOthers = 0;
      for (const m of members) {
        if (m.user_id === n.paid_by) continue;
        const other = byUser.get(m.user_id)!;
        const paidBack = settledSet.has(m.user_id)
          ? share
          : getDebtItemPaymentStatus(
              "need",
              n.id,
              m.user_id,
              n.paid_by,
              share,
              debtPayments,
              dateStr,
            ).paidAmount;
        if (paidBack > 0) {
          paidBackByOthers += paidBack;
          other.needsPaid += paidBack;
          other.items.push({
            source: "need",
            label: `${n.title} (paid back)`,
            amount: paidBack,
            dateLabel: dateStr,
          });
        }
      }
      const payerNet = Math.max(0, remainder - paidBackByOthers);
      payer.needsPaid += payerNet;
      payer.items.push({
        source: "need",
        label: paidBackByOthers > 0 ? `${n.title} (net after payback)` : `${n.title} (covered)`,
        amount: payerNet,
        dateLabel: dateStr,
      });
    } else {
      for (const m of members) {
        const entry = byUser.get(m.user_id)!;
        entry.needsPaid += share;
        entry.items.push({
          source: "need",
          label: `${n.title} (split)`,
          amount: share,
          dateLabel: dateStr,
        });
      }
    }
  }

  const scopedBills =
    scope === "this_month" ? bills.filter((bill) => bill.last_paid_month === monthPrefix) : bills;
  const scopedNeeds =
    scope === "this_month"
      ? needs.filter((need) =>
          (need.bought_at || need.created_at || "").startsWith(monthPrefix),
        )
      : needs;
  const scopedBillIds = new Set(scopedBills.map((bill) => bill.id));
  const scopedNeedIds = new Set(scopedNeeds.map((need) => need.id));
  const scopedDebtPayments =
    scope === "this_month"
      ? debtPayments.filter(
          (payment) =>
            (payment.bill_id !== null && payment.bill_id !== undefined &&
              scopedBillIds.has(payment.bill_id)) ||
            (payment.need_id !== null && payment.need_id !== undefined &&
              scopedNeedIds.has(payment.need_id)),
        )
      : debtPayments;
  for (const settlement of computeWhoOwesWhom(
    members,
    scopedBills,
    scopedNeeds,
    scopedDebtPayments,
  )) {
    const debtor = byUser.get(settlement.from.user_id);
    const creditor = byUser.get(settlement.to.user_id);
    if (debtor) debtor.netPayback -= settlement.amount;
    if (creditor) creditor.netPayback += settlement.amount;
  }

  return Array.from(byUser.values())
    .map((s) => ({
      ...s,
      totalPaid: s.contributionsPaid + s.billsPaid + s.needsPaid,
    }))
    .sort((a, b) => b.totalPaid - a.totalPaid);
}

export interface PairwiseSettlement {
  from: HouseholdMember;
  to: HouseholdMember;
  amount: number;
  grossAmount: number;
  paidAmount: number;
  payments: DebtPayment[];
  billIds: string[];
  needIds: string[];
  itemCount: number;
}

export interface DebtPaymentTarget {
  billId?: string;
  needId?: string;
  sourceDate: string;
  fromUserId: string;
  toUserId: string;
  grossAmount: number;
  sortDate: string;
}

export interface DebtPaymentAllocation {
  billId?: string;
  needId?: string;
  sourceDate: string;
  amount: number;
}

export function getDebtItemPaymentStatus(
  kind: "bill" | "need",
  itemId: string,
  fromUserId: string,
  toUserId: string,
  grossAmount: number,
  debtPayments: DebtPayment[],
  sourceDate?: string,
): { paidAmount: number; remaining: number } {
  const paidAmount = Math.min(
    Math.max(0, grossAmount),
    debtPayments.reduce((sum, payment) => {
      if (
        payment.settled_at ||
        payment.from_user_id !== fromUserId ||
        payment.to_user_id !== toUserId
      ) {
        return sum;
      }
      if (
        kind === "bill" &&
        payment.bill_id === itemId &&
        (!sourceDate || payment.source_date === sourceDate)
      ) {
        return sum + payment.amount;
      }
      if (
        kind === "need" &&
        payment.need_id === itemId &&
        (!sourceDate || payment.source_date === sourceDate)
      ) {
        return sum + payment.amount;
      }
      return sum;
    }, 0),
  );
  return { paidAmount, remaining: Math.max(0, grossAmount - paidAmount) };
}

export function allocateDebtPayment(
  amount: number,
  targets: DebtPaymentTarget[],
  debtPayments: DebtPayment[],
): DebtPaymentAllocation[] | null {
  let remaining = amount;
  const allocations: DebtPaymentAllocation[] = [];

  for (const target of [...targets].sort((a, b) => a.sortDate.localeCompare(b.sortDate))) {
    if (remaining <= 0) break;
    if (Boolean(target.billId) === Boolean(target.needId)) continue;
    const status = getDebtItemPaymentStatus(
      target.billId ? "bill" : "need",
      target.billId ?? target.needId!,
      target.fromUserId,
      target.toUserId,
      target.grossAmount,
      debtPayments,
      target.sourceDate,
    );
    const applied = Math.min(remaining, status.remaining);
    if (applied <= 0) continue;
    allocations.push({
      billId: target.billId,
      needId: target.needId,
      sourceDate: target.sourceDate,
      amount: applied,
    });
    remaining -= applied;
  }

  return remaining === 0 ? allocations : null;
}

/**
 * Aggregates all unsettled 1-member bills and bought needs into net roommate-to-roommate
 * transfers so roommates can settle full or partial amounts.
 */
export function computeWhoOwesWhom(
  members: HouseholdMember[],
  bills: RecurringBill[],
  needs: HouseholdNeed[],
  debtPayments: DebtPayment[] = [],
): PairwiseSettlement[] {
  const memberCount = Math.max(1, members.length);
  const memberById = new Map(members.map((m) => [m.user_id, m]));

  // Track directed debts: key = `${debtorId}->${creditorId}`
  const directed = new Map<
    string,
    {
      amount: number;
      grossAmount: number;
      paidAmount: number;
      billIds: Set<string>;
      needIds: Set<string>;
    }
  >();

  const addDebt = (
    debtorId: string,
    creditorId: string,
    share: number,
    source: { billId?: string; needId?: string; sourceDate: string },
  ) => {
    if (debtorId === creditorId || share <= 0) return;
    const paymentStatus = getDebtItemPaymentStatus(
      source.billId ? "bill" : "need",
      source.billId ?? source.needId!,
      debtorId,
      creditorId,
      share,
      debtPayments,
      source.sourceDate,
    );
    const key = `${debtorId}->${creditorId}`;
    const entry = directed.get(key) ?? {
      amount: 0,
      grossAmount: 0,
      paidAmount: 0,
      billIds: new Set<string>(),
      needIds: new Set<string>(),
    };
    entry.amount += paymentStatus.remaining;
    entry.grossAmount += share;
    entry.paidAmount += paymentStatus.paidAmount;
    if (source.billId) entry.billIds.add(source.billId);
    if (source.needId) entry.needIds.add(source.needId);
    directed.set(key, entry);
  };

  for (const b of bills) {
    if (!b.last_paid_month || b.paid_mode !== "single" || !b.paid_by) continue;
    if (!memberById.has(b.paid_by)) continue;
    const poolUsed = Math.max(0, Math.min(b.amount, b.pool_amount_used ?? 0));
    const remainder = Math.max(0, b.amount - poolUsed);
    if (remainder <= 0) continue;
    const share = Math.round(remainder / memberCount);
    const settled = new Set(b.settled_by ?? []);
    for (const m of members) {
      if (m.user_id === b.paid_by || settled.has(m.user_id)) continue;
      addDebt(m.user_id, b.paid_by, share, {
        billId: b.id,
        sourceDate: `${b.last_paid_month}-01`,
      });
    }
  }

  for (const n of needs) {
    if (!n.is_bought || n.paid_mode !== "single" || !n.paid_by) continue;
    if (!memberById.has(n.paid_by)) continue;
    const finalAmt = n.actual_amount ?? n.estimated_amount ?? 0;
    const poolUsed = Math.max(0, Math.min(finalAmt, n.pool_amount_used ?? 0));
    const remainder = Math.max(0, finalAmt - poolUsed);
    if (remainder <= 0) continue;
    const share = Math.round(remainder / memberCount);
    const settled = new Set(n.settled_by ?? []);
    const sourceDate = (n.bought_at || n.created_at || "").slice(0, 10);
    for (const m of members) {
      if (m.user_id === n.paid_by || settled.has(m.user_id)) continue;
      addDebt(m.user_id, n.paid_by, share, { needId: n.id, sourceDate });
    }
  }

  // Keep unallocated legacy payments as pair-level credits; new payments are item-linked.
  const openPaymentsByPair = new Map<string, DebtPayment[]>();
  for (const p of debtPayments) {
    if (p.settled_at || p.amount <= 0 || p.from_user_id === p.to_user_id) continue;
    const canonical =
      p.from_user_id < p.to_user_id
        ? `${p.from_user_id}|${p.to_user_id}`
        : `${p.to_user_id}|${p.from_user_id}`;
    const list = openPaymentsByPair.get(canonical) ?? [];
    list.push(p);
    openPaymentsByPair.set(canonical, list);
  }

  // Net opposing pairs (A->B vs B->A) so roommates only make one net transfer
  const visitedPairs = new Set<string>();
  const settlements: PairwiseSettlement[] = [];

  for (const [key, ab] of directed.entries()) {
    const [aId, bId] = key.split("->");
    const canonical = aId < bId ? `${aId}|${bId}` : `${bId}|${aId}`;
    if (visitedPairs.has(canonical)) continue;
    visitedPairs.add(canonical);

    const ba = directed.get(`${bId}->${aId}`);
    const netOutstanding = ab.amount - (ba?.amount ?? 0);
    if (netOutstanding === 0) continue;

    const fromId = netOutstanding > 0 ? aId : bId;
    const toId = netOutstanding > 0 ? bId : aId;
    const pairPayments = (openPaymentsByPair.get(canonical) ?? []).sort((x, y) =>
      y.created_at.localeCompare(x.created_at),
    );
    const netUnallocatedPaid = pairPayments.reduce((sum, p) => {
      if (p.bill_id || p.need_id) return sum;
      if (p.from_user_id === fromId && p.to_user_id === toId) return sum + p.amount;
      if (p.from_user_id === toId && p.to_user_id === fromId) return sum - p.amount;
      return sum;
    }, 0);
    const grossRemaining = Math.abs(netOutstanding);
    const paidFromUnallocated = Math.min(grossRemaining, Math.max(0, netUnallocatedPaid));
    const remaining = grossRemaining - paidFromUnallocated;
    if (remaining === 0) continue;

    const grossNet = ab.grossAmount - (ba?.grossAmount ?? 0);
    const paidAmount =
      Math.sign(grossNet) === Math.sign(netOutstanding)
        ? Math.max(0, Math.abs(grossNet) - remaining)
        : 0;
    const grossAmount = paidAmount + remaining;
    const from = memberById.get(fromId);
    const to = memberById.get(toId);
    if (!from || !to) continue;

    const allBillIds = new Set([...ab.billIds, ...(ba?.billIds ?? [])]);
    const allNeedIds = new Set([...ab.needIds, ...(ba?.needIds ?? [])]);
    const itemCount = allBillIds.size + allNeedIds.size;

    settlements.push({
      from,
      to,
      amount: remaining,
      grossAmount,
      paidAmount,
      payments: pairPayments.filter(
        (p) => p.from_user_id === fromId && p.to_user_id === toId,
      ),
      billIds: Array.from(allBillIds),
      needIds: Array.from(allNeedIds),
      itemCount,
    });
  }

  return settlements.sort((a, b) => b.amount - a.amount);
}

export interface MonthlyRecap {
  monthKey: string;
  monthLabel: string;
  monthShort: string;
  prevMonthShort: string;
  entryCount: number;
  totalPooled: number;
  totalSpent: number;
  prevSpent: number;
  spentDeltaPercent: number | null;
  topCategory: {
    id: ExpenseCategoryId;
    label: string;
    amount: number;
    prevAmount: number;
    deltaPercent: number | null;
  } | null;
  monthTransactions: Transaction[];
}

export function computeMonthlyRecap(
  transactions: Transaction[],
  referenceDate = new Date(),
): MonthlyRecap {
  const year = referenceDate.getFullYear();
  const monthIdx = referenceDate.getMonth();
  const currentStart = new Date(year, monthIdx, 1);
  const prevStart = new Date(year, monthIdx - 1, 1);

  const monthKey = `${currentStart.getFullYear()}-${String(currentStart.getMonth() + 1).padStart(2, "0")}`;
  const prevMonthKey = `${prevStart.getFullYear()}-${String(prevStart.getMonth() + 1).padStart(2, "0")}`;
  const monthLabel = currentStart.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  const monthShort = currentStart.toLocaleDateString("en-US", { month: "short" });
  const prevMonthShort = prevStart.toLocaleDateString("en-US", { month: "short" });

  const monthTransactions: Transaction[] = [];
  let totalPooled = 0;
  let totalSpent = 0;
  let prevSpent = 0;
  const catCurr = new Map<ExpenseCategoryId, number>();
  const catPrev = new Map<ExpenseCategoryId, number>();

  for (const tx of transactions) {
    const key = tx.transaction_date.slice(0, 7);
    if (key === monthKey) {
      monthTransactions.push(tx);
      if (tx.type === "contribution") {
        totalPooled += tx.amount;
      } else {
        totalSpent += tx.amount;
        if (isOwnPocketExpense(tx)) totalPooled += tx.amount;
        if (tx.category !== "contribution") {
          catCurr.set(tx.category, (catCurr.get(tx.category) ?? 0) + tx.amount);
        }
      }
    } else if (key === prevMonthKey && tx.type === "expense") {
      prevSpent += tx.amount;
      if (tx.category !== "contribution") {
        catPrev.set(tx.category, (catPrev.get(tx.category) ?? 0) + tx.amount);
      }
    }
  }

  const spentDeltaPercent =
    prevSpent > 0 ? Math.round(((totalSpent - prevSpent) / prevSpent) * 100) : null;

  let topCategory: MonthlyRecap["topCategory"] = null;
  for (const [id, amount] of catCurr.entries()) {
    if (!topCategory || amount > topCategory.amount) {
      const prevAmount = catPrev.get(id) ?? 0;
      const deltaPercent =
        prevAmount > 0 ? Math.round(((amount - prevAmount) / prevAmount) * 100) : null;
      topCategory = {
        id,
        label: getCategoryMeta(id).label,
        amount,
        prevAmount,
        deltaPercent,
      };
    }
  }

  return {
    monthKey,
    monthLabel,
    monthShort,
    prevMonthShort,
    entryCount: monthTransactions.length,
    totalPooled,
    totalSpent,
    prevSpent,
    spentDeltaPercent,
    topCategory,
    monthTransactions,
  };
}

export interface FrequentExpensePick {
  description: string;
  category: ExpenseCategoryId;
  amount: number;
  count: number;
}

/**
 * Computes the household's top frequent expenses (sorted by repeat count, then recency)
 * so Add Entry can offer one-tap quick picks for routine purchases.
 */
export function computeFrequentExpenses(
  transactions: Transaction[],
  limit = 4,
): FrequentExpensePick[] {
  const map = new Map<
    string,
    {
      description: string;
      category: ExpenseCategoryId;
      amount: number;
      count: number;
      latestMs: number;
    }
  >();

  for (const tx of transactions) {
    if (tx.type !== "expense") continue;
    if (tx.category === "contribution") continue;
    const desc = tx.description.trim();
    if (!desc) continue;
    const key = desc.toLowerCase();
    const ts = new Date(tx.created_at || tx.transaction_date).getTime() || 0;
    const prev = map.get(key);
    if (!prev) {
      map.set(key, {
        description: desc,
        category: tx.category,
        amount: tx.amount,
        count: 1,
        latestMs: ts,
      });
    } else {
      prev.count += 1;
      if (ts >= prev.latestMs) {
        prev.description = desc;
        prev.category = tx.category;
        prev.amount = tx.amount;
        prev.latestMs = ts;
      }
    }
  }

  return Array.from(map.values())
    .sort((a, b) => (b.count !== a.count ? b.count - a.count : b.latestMs - a.latestMs))
    .slice(0, limit)
    .map(({ description, category, amount, count }) => ({
      description,
      category,
      amount,
      count,
    }));
}
