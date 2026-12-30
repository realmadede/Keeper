import { useCallback, useEffect, useRef, useState } from "react";
import {
  allocateDebtPayment,
  computeAllTimeBalance,
  computePoolLoanCashAdjustment,
  computeWeekCycleStartISO,
  computeWhoOwesWhom,
  getDebtItemPaymentStatus,
  JS_DAY_FULL,
  getMonthKey,
  resolveWeekStartDay,
  type DebtPaymentTarget,
} from "../lib/analytics";
import type { KeeperBackupPayload } from "../lib/backup";
import { createDemoSeed } from "../lib/demoData";
import { formatTZS, toISODate } from "../lib/format";
import { notifyHouseholdChange } from "../lib/notifications";
import { unregisterCurrentPushDevice } from "../lib/pushNotifications";
import {
  clearLastUserId,
  enqueueOfflineItem,
  isLikelyNetworkError,
  loadHouseholdSnapshot,
  loadLastHouseholdSnapshot,
  loadOfflineQueue,
  removeOfflineItem,
  saveHouseholdSnapshot,
  type OfflineHouseholdSnapshot,
  type OfflineQueueItem,
} from "../lib/offlineQueue";
import {
  loadLocalOverspendPlan,
  loadLocalSurplusPlan,
  loadLocalWeeklyBoosts,
  removeWeeklyBoost,
  saveLocalOverspendPlan,
  saveLocalSurplusPlan,
  saveLocalWeeklyBoosts,
  upsertWeeklyBoost,
} from "../lib/overspendPlan";
import {
  clearLastAuthMethod,
  clearPendingAuthMethod,
  consumePendingAuthMethod,
  createRateLimiter,
  generateClientInviteCode,
  getLastAuthMethod,
  sanitizeInviteCode,
  setLastAuthMethod,
  setPendingAuthMethod,
} from "../lib/security";
import {
  computeStatementDigest,
  generateStatementCode,
  sanitizeStatementCode,
} from "../lib/pdfStatement";
import {
  canConfirmPayback,
  canModifyTransaction,
  getDebtItemDeletePermission,
} from "../lib/recordGuards";
import { isSupabaseConfigured, supabase } from "../lib/supabase";
import type {
  BillPaymentRecord,
  BudgetCycle,
  DebtPayment,
  ExpenseCategoryId,
  Household,
  HouseholdActivityLog,
  HouseholdLoan,
  HouseholdLoanRepayment,
  HouseholdMember,
  HouseholdNeed,
  OverspendRecoveryPlan,
  Profile,
  RecurringBill,
  StatementVerificationRecord,
  Transaction,
  TransactionCategory,
  TransactionFundingSource,
  TransactionType,
  WeeklyBoostEntry,
  WeeklySurplusPlan,
} from "../types";

const BUDGET_CYCLE_LOCAL_PREFIX = "keeper_budget_cycle_v1:";

function loadLocalBudgetCycle(
  householdId: string,
): { budget_cycle: BudgetCycle; month_start_day: number } | null {
  try {
    const raw = localStorage.getItem(`${BUDGET_CYCLE_LOCAL_PREFIX}${householdId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { budget_cycle?: unknown; month_start_day?: unknown };
    const cycle: BudgetCycle = parsed.budget_cycle === "monthly" ? "monthly" : "weekly";
    const rawDay = Number(parsed.month_start_day);
    const day = Number.isFinite(rawDay) ? Math.min(28, Math.max(1, Math.round(rawDay))) : 1;
    return { budget_cycle: cycle, month_start_day: day };
  } catch {
    return null;
  }
}

function saveLocalBudgetCycle(
  householdId: string,
  budgetCycle: BudgetCycle,
  monthStartDay: number,
): void {
  try {
    localStorage.setItem(
      `${BUDGET_CYCLE_LOCAL_PREFIX}${householdId}`,
      JSON.stringify({ budget_cycle: budgetCycle, month_start_day: monthStartDay }),
    );
  } catch {
    // Ignore storage errors
  }
}

const authRateLimiter = createRateLimiter(5, 5 * 60 * 1000);
const resetRateLimiter = createRateLimiter(3, 10 * 60 * 1000);
const joinRateLimiter = createRateLimiter(5, 15 * 60 * 1000);

export interface TransactionInput {
  type: TransactionType;
  amount: number;
  category: TransactionCategory;
  description: string;
  transaction_date: string;
  paid_by?: string;
  funding_source?: TransactionFundingSource;
}

export interface KeeperStore {
  loading: boolean;
  refreshing: boolean;
  isDemoMode: boolean;
  isSupabaseReady: boolean;
  passwordRecoveryMode: boolean;
  realtimeConnected: boolean;
  pendingSyncCount: number;
  error: string | null;
  clearError: () => void;
  refresh: () => Promise<void>;
  syncOfflineQueue: () => Promise<number>;
  profile: Profile | null;
  household: Household | null;
  members: HouseholdMember[];
  transactions: Transaction[];
  needs: HouseholdNeed[];
  bills: RecurringBill[];
  billPayments: BillPaymentRecord[];
  debtPayments: DebtPayment[];
  activityLogs: HouseholdActivityLog[];
  householdLoans: HouseholdLoan[];
  householdLoanRepayments: HouseholdLoanRepayment[];
  enterDemoMode: () => void;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (fullName: string, email: string, password: string) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  signInWithGoogleIdToken: (idToken: string, nonce: string) => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  updatePassword: (newPassword: string) => Promise<void>;
  updateProfile: (fullName: string, avatarColor: string) => Promise<void>;
  deleteAccount: () => Promise<void>;
  signOut: () => Promise<void>;
  signOutOtherDevices: () => Promise<void>;
  createHousehold: (name: string, weeklyBudget: number, memberShare: number) => Promise<void>;
  joinHousehold: (inviteCode: string) => Promise<void>;
  regenerateInviteCode: () => Promise<void>;
  renameHousehold: (newName: string) => Promise<void>;
  promoteMember: (userId: string) => Promise<void>;
  removeMember: (userId: string) => Promise<void>;
  addTransaction: (input: TransactionInput) => Promise<void>;
  updateTransaction: (id: string, input: TransactionInput) => Promise<void>;
  deleteTransaction: (id: string) => Promise<void>;
  addNeed: (
    title: string,
    category: ExpenseCategoryId,
    options?: { quantity?: string | null; estimatedAmount?: number | null },
  ) => Promise<void>;
  markNeedBought: (
    id: string,
    options: {
      actualAmount?: number | null;
      paidMode?: "all" | "single";
      paidBy?: string | null;
      poolAmountUsed?: number;
      boughtDateISO?: string | null;
    },
  ) => Promise<void>;
  toggleNeedMemberSettled: (needId: string, memberUserId: string) => Promise<void>;
  toggleNeed: (id: string, isBought: boolean) => Promise<void>;
  deleteNeed: (id: string) => Promise<void>;
  addBill: (
    title: string,
    amount: number,
    category: ExpenseCategoryId,
    dueDay: number,
    intervalMonths?: number,
    paidDateISO?: string | null,
    paidMode?: "all" | "single",
    paidBy?: string | null,
    poolAmountUsed?: number,
  ) => Promise<void>;
  markBillPaid: (
    id: string,
    paidDateOrMonthKey?: string,
    paidMode?: "all" | "single",
    paidBy?: string | null,
    poolAmountUsed?: number,
  ) => Promise<void>;
  toggleBillMemberSettled: (billId: string, memberUserId: string) => Promise<void>;
  settlePairwiseDebts: (
    fromUserId: string,
    toUserId: string,
    billIds: string[],
    needIds: string[],
  ) => Promise<void>;
  recordDebtPayment: (input: {
    fromUserId: string;
    toUserId: string;
    amount: number;
    billIds: string[];
    needIds: string[];
    billId?: string;
    needId?: string;
    note?: string;
  }) => Promise<{ fullySettled: boolean; remainingAfter: number }>;
  requestHouseholdLoan: (input: {
    source: "pool" | "member";
    lenderUserId: string | null;
    amount: number;
    purpose: string;
  }) => Promise<void>;
  decideHouseholdLoan: (loanId: string, approve: boolean) => Promise<void>;
  requestHouseholdLoanRepayment: (
    loanId: string,
    amount: number,
    note?: string,
  ) => Promise<void>;
  decideHouseholdLoanRepayment: (repaymentId: string, confirm: boolean) => Promise<void>;
  cancelHouseholdLoanRepayment: (repaymentId: string) => Promise<void>;
  deleteBill: (id: string) => Promise<void>;
  updateBudget: (
    weeklyBudget: number,
    memberShare: number,
    options?: { budgetCycle?: BudgetCycle; monthStartDay?: number },
  ) => Promise<void>;
  updateWeekStart: (day: number | null) => Promise<void>;
  updateOverspendPlan: (plan: OverspendRecoveryPlan | null) => Promise<void>;
  updateSurplusPlan: (plan: WeeklySurplusPlan | null) => Promise<void>;
  setWeeklyBoost: (entry: WeeklyBoostEntry | null, weekStartISO: string) => Promise<void>;
  submitAppFeedback: (input: {
    kind: "rating" | "bug" | "feature";
    rating?: number | null;
    comment: string;
    platform: string;
    appVersion: string;
  }) => Promise<void>;
  createStatementVerification: (
    exportedTransactions: Transaction[],
    filterLabel: string,
  ) => Promise<{
    verified: boolean;
    code: string | null;
    contentHash: string;
    filterLabel: string;
  }>;
  verifyStatementCode: (code: string) => Promise<{
    found: boolean;
    record: StatementVerificationRecord | null;
    liveMatches: boolean;
    reason?: string;
  }>;
  restoreFromKeeperBackup: (payload: KeeperBackupPayload) => Promise<{
    restoredTransactions: number;
    restoredNeeds: number;
    restoredBills: number;
  }>;
  leaveHousehold: () => Promise<void>;
}

const DEMO_STORAGE_KEY = "keeper_demo_state_v1";

type DemoState = ReturnType<typeof createDemoSeed> & {
  debtPayments: DebtPayment[];
  householdLoans: HouseholdLoan[];
  householdLoanRepayments: HouseholdLoanRepayment[];
};

function loadDemoState(): DemoState {
  const fresh: DemoState = {
    ...createDemoSeed(),
    debtPayments: [],
    householdLoans: [],
    householdLoanRepayments: [],
  };
  try {
    const raw = localStorage.getItem(DEMO_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.household && Array.isArray(parsed?.transactions)) {
        return {
          ...fresh,
          ...parsed,
          needs: Array.isArray(parsed.needs) ? parsed.needs : fresh.needs,
          bills: Array.isArray(parsed.bills) ? parsed.bills : fresh.bills,
          debtPayments: Array.isArray(parsed.debtPayments) ? parsed.debtPayments : [],
          householdLoans: Array.isArray(parsed.householdLoans) ? parsed.householdLoans : [],
          householdLoanRepayments: Array.isArray(parsed.householdLoanRepayments)
            ? parsed.householdLoanRepayments
            : [],
        } as DemoState;
      }
    }
  } catch {
    // Ignore storage read errors
  }
  return fresh;
}

function mergeQueuedIntoSnapshot(
  cached: OfflineHouseholdSnapshot,
): OfflineHouseholdSnapshot {
  if (!cached.household || !cached.profile) return cached;
  const houseId = cached.household.id;
  const userId = cached.profile.id;
  const queued = loadOfflineQueue().filter((q) => q.householdId === houseId);
  if (queued.length === 0) return cached;

  const memberProfiles = new Map<string, Profile>();
  for (const m of cached.members) {
    memberProfiles.set(m.profile.id, m.profile);
  }

  const existingTxIds = new Set(cached.transactions.map((t) => t.id));
  const pendingTx: Transaction[] = queued
    .filter(
      (q): q is Extract<OfflineQueueItem, { kind: "add_transaction" }> =>
        q.kind === "add_transaction",
    )
    .filter((q) => !existingTxIds.has(q.id))
    .map((q) => ({
      id: q.id,
      household_id: houseId,
      recorded_by: userId,
      paid_by: q.payload.paid_by,
      type: q.payload.type,
      amount: q.payload.amount,
      category: q.payload.category,
      description: q.payload.description,
      transaction_date: q.payload.transaction_date,
      created_at: q.createdAt,
      updated_at: null,
      recorder: cached.profile ?? undefined,
      payer: memberProfiles.get(q.payload.paid_by) ?? cached.profile ?? undefined,
    }));

  const existingNeedIds = new Set(cached.needs.map((n) => n.id));
  const pendingNeeds: HouseholdNeed[] = queued
    .filter((q): q is Extract<OfflineQueueItem, { kind: "add_need" }> => q.kind === "add_need")
    .filter((q) => !existingNeedIds.has(q.id))
    .map((q) => ({
      id: q.id,
      household_id: houseId,
      added_by: userId,
      title: q.payload.title,
      quantity: q.payload.quantity,
      estimated_amount: q.payload.estimatedAmount,
      actual_amount: null,
      paid_mode: "all",
      paid_by: null,
      settled_by: [],
      pool_amount_used: 0,
      category: q.payload.category,
      is_bought: false,
      bought_at: null,
      created_at: q.createdAt,
      adder: cached.profile ?? undefined,
    }));

  return {
    ...cached,
    transactions: [...pendingTx, ...cached.transactions].sort(
      (a, b) =>
        b.transaction_date.localeCompare(a.transaction_date) ||
        b.created_at.localeCompare(a.created_at),
    ),
    needs: [...pendingNeeds, ...cached.needs],
  };
}

function hasStoredSupabaseSession(): boolean {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && /^sb-.*-auth-token$/.test(key) && localStorage.getItem(key)) {
        return true;
      }
    }
  } catch {
    // Ignore storage read errors
  }
  return false;
}

export function useKeeperStore(): KeeperStore {
  const initialSnapshotRef = useRef<OfflineHouseholdSnapshot | null | undefined>(undefined);
  if (initialSnapshotRef.current === undefined) {
    const rawSnap = isSupabaseConfigured ? loadLastHouseholdSnapshot() : null;
    initialSnapshotRef.current =
      rawSnap && rawSnap.profile && rawSnap.household
        ? mergeQueuedIntoSnapshot(rawSnap)
        : null;
  }
  const bootSnap = initialSnapshotRef.current;

  const [loading, setLoading] = useState(isSupabaseConfigured && !bootSnap);
  const [refreshing, setRefreshing] = useState(false);
  const [isDemoMode, setIsDemoMode] = useState(false);
  const [passwordRecoveryMode, setPasswordRecoveryMode] = useState(false);
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const [pendingSyncCount, setPendingSyncCount] = useState(() => loadOfflineQueue().length);
  const [error, setError] = useState<string | null>(null);

  const [profile, setProfile] = useState<Profile | null>(() => bootSnap?.profile ?? null);
  const [household, setHousehold] = useState<Household | null>(() => bootSnap?.household ?? null);
  const [members, setMembers] = useState<HouseholdMember[]>(() => bootSnap?.members ?? []);
  const [transactions, setTransactions] = useState<Transaction[]>(
    () => bootSnap?.transactions ?? [],
  );
  const [needs, setNeeds] = useState<HouseholdNeed[]>(() => bootSnap?.needs ?? []);
  const [bills, setBills] = useState<RecurringBill[]>(() => bootSnap?.bills ?? []);
  const [billPayments, setBillPayments] = useState<BillPaymentRecord[]>(
    () => bootSnap?.billPayments ?? [],
  );
  const [debtPayments, setDebtPayments] = useState<DebtPayment[]>(
    () => bootSnap?.debtPayments ?? [],
  );
  const [activityLogs, setActivityLogs] = useState<HouseholdActivityLog[]>(
    () => bootSnap?.activityLogs ?? [],
  );
  const [householdLoans, setHouseholdLoans] = useState<HouseholdLoan[]>(
    () => bootSnap?.householdLoans ?? [],
  );
  const [householdLoanRepayments, setHouseholdLoanRepayments] = useState<
    HouseholdLoanRepayment[]
  >(() => bootSnap?.householdLoanRepayments ?? []);
  const snapshotSyncReadyRef = useRef(false);

  const recordActivityLog = useCallback(
    async (
      action: string,
      entityType: string,
      summary: string,
      details?: Record<string, unknown>,
      overrideHouseholdId?: string,
    ) => {
      const targetHouseId = overrideHouseholdId ?? household?.id;
      if (!targetHouseId || !profile) return;
      const entry: HouseholdActivityLog = {
        id:
          typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        household_id: targetHouseId,
        actor_id: profile.id,
        actor_name: profile.full_name,
        action,
        entity_type: entityType,
        summary,
        details: details ?? null,
        created_at: new Date().toISOString(),
      };
      setActivityLogs((prev) => [entry, ...prev].slice(0, 80));
      try {
        const raw = localStorage.getItem("keeper_activity_logs_v1");
        const existing: HouseholdActivityLog[] = raw ? (JSON.parse(raw) as HouseholdActivityLog[]) : [];
        localStorage.setItem(
          "keeper_activity_logs_v1",
          JSON.stringify([entry, ...existing].slice(0, 120)),
        );
      } catch {
        // Ignore storage quota errors
      }
      if (!isDemoMode && supabase) {
        try {
          await supabase.from("household_activity_logs").insert({
            household_id: targetHouseId,
            actor_id: profile.id,
            actor_name: profile.full_name,
            action,
            entity_type: entityType,
            summary,
            details: details ?? null,
          });
        } catch {
          // Ignore if household_activity_logs table is not migrated yet
        }
      }
    },
    [household?.id, isDemoMode, profile],
  );

  const inFlightFetchRef = useRef<Promise<void> | null>(null);
  const realtimeTimerRef = useRef<number | null>(null);
  const recentLocalWriteIdsRef = useRef<Map<string, number>>(new Map());

  const markLocalWrite = useCallback((id: string) => {
    const now = Date.now();
    recentLocalWriteIdsRef.current.set(id, now);
    for (const [k, ts] of recentLocalWriteIdsRef.current.entries()) {
      if (now - ts > 15_000) recentLocalWriteIdsRef.current.delete(k);
    }
  }, []);

  const isRecentLocalWrite = useCallback((id: string | null | undefined) => {
    if (!id) return false;
    const ts = recentLocalWriteIdsRef.current.get(id);
    if (!ts) return false;
    if (Date.now() - ts > 8_000) {
      recentLocalWriteIdsRef.current.delete(id);
      return false;
    }
    return true;
  }, []);

  const clearError = useCallback(() => setError(null), []);

  const fetchHouseholdBundle = useCallback(
    async (
      userId: string,
      fallbackUser?: { email?: string | null; user_metadata?: Record<string, unknown> },
    ) => {
      if (!supabase) return;
      if (inFlightFetchRef.current) {
        return inFlightFetchRef.current;
      }

      const task = (async () => {
        const hydrateFromCache = () => {
          const rawCached = loadHouseholdSnapshot(userId);
          if (!rawCached) return false;
          const cached = mergeQueuedIntoSnapshot(rawCached);
          if (cached.profile) setProfile(cached.profile);
          if (cached.household) setHousehold(cached.household);
          setMembers(cached.members);
          setTransactions(cached.transactions);
          setNeeds(cached.needs);
          setBills(cached.bills);
          setBillPayments(cached.billPayments);
          if (Array.isArray(cached.debtPayments)) {
            setDebtPayments(cached.debtPayments);
          }
          if (Array.isArray(cached.activityLogs)) {
            setActivityLogs(cached.activityLogs);
          }
          setHouseholdLoans(cached.householdLoans ?? []);
          setHouseholdLoanRepayments(cached.householdLoanRepayments ?? []);
          setPendingSyncCount(loadOfflineQueue().length);
          return true;
        };

        // Hydrate from cached offline snapshot if offline so the app still opens cleanly
        if (typeof navigator !== "undefined" && navigator.onLine === false) {
          hydrateFromCache();
          return;
        }

        try {
        // Roundtrip 1 (parallelized): profile + active household membership
        const [profileRes, membershipRes] = await Promise.all([
          supabase
            .from("profiles")
            .select("id, full_name, email, avatar_color")
            .eq("id", userId)
            .maybeSingle(),
          supabase
            .from("household_members")
            .select("household_id")
            .eq("user_id", userId)
            .order("joined_at", { ascending: false })
            .limit(1),
        ]);

        if (membershipRes.error) {
          if (isLikelyNetworkError(membershipRes.error) && hydrateFromCache()) {
            return;
          }
          setError(membershipRes.error.message);
          return;
        }

        let fallbackProfile: Profile | null = null;
        if (profileRes.data) {
          setProfile(profileRes.data as Profile);
        } else if (fallbackUser) {
          const meta = fallbackUser.user_metadata ?? {};
          const rawName =
            (typeof meta.full_name === "string" && meta.full_name.trim()) ||
            (typeof meta.name === "string" && meta.name.trim()) ||
            (fallbackUser.email ? fallbackUser.email.split("@")[0] : "Member");
          fallbackProfile = {
            id: userId,
            full_name: rawName.slice(0, 80),
            email: fallbackUser.email ?? "",
            avatar_color: "#BFA377",
          };
          setProfile(fallbackProfile);
        }

        const activeHouseholdId = membershipRes.data?.[0]?.household_id as string | undefined;
        if (!activeHouseholdId) {
          setHousehold(null);
          setMembers([]);
          setTransactions([]);
          setNeeds([]);
          setBills([]);
          setBillPayments([]);
          setDebtPayments([]);
          setHouseholdLoans([]);
          setHouseholdLoanRepayments([]);
          setActivityLogs([]);
          return;
        }

        // Roundtrip 2 (parallelized): all household tables at once (2 RTTs total instead of 4)
        const [
          householdRes,
          membersRes,
          txRes,
          needsRes,
          billsRes,
          bpRes,
          actRes,
          debtPayRes,
          householdLoansRes,
          loanRepaymentsRes,
        ] =
          await Promise.all([
            supabase.from("households").select("*").eq("id", activeHouseholdId).single(),
            supabase
              .from("household_members")
              .select("household_id, user_id, role, joined_at, profile:profiles(id, full_name, email, avatar_color)")
              .eq("household_id", activeHouseholdId)
              .order("joined_at", { ascending: true }),
            supabase
              .from("transactions")
              .select(
                "*, recorder:profiles!transactions_recorded_by_fkey(id, full_name, email, avatar_color), payer:profiles!transactions_paid_by_fkey(id, full_name, email, avatar_color)",
              )
              .eq("household_id", activeHouseholdId)
              .order("transaction_date", { ascending: false })
              .order("created_at", { ascending: false })
              .limit(500),
            supabase
              .from("household_needs")
              .select("*, adder:profiles!household_needs_added_by_fkey(id, full_name, email, avatar_color)")
              .eq("household_id", activeHouseholdId)
              .order("is_bought", { ascending: true })
              .order("created_at", { ascending: false })
              .limit(200),
            supabase
              .from("recurring_bills")
              .select("*")
              .eq("household_id", activeHouseholdId)
              .order("due_day", { ascending: true })
              .limit(100),
            supabase
              .from("bill_payments")
              .select("*")
              .eq("household_id", activeHouseholdId)
              .order("paid_date", { ascending: false })
              .order("created_at", { ascending: false })
              .limit(200),
            supabase
              .from("household_activity_logs")
              .select("*")
              .eq("household_id", activeHouseholdId)
              .order("created_at", { ascending: false })
              .limit(80),
            supabase
              .from("debt_payments")
              .select("*")
              .eq("household_id", activeHouseholdId)
              .order("created_at", { ascending: false })
              .limit(200),
            supabase
              .from("household_loans")
              .select("*")
              .eq("household_id", activeHouseholdId)
              .order("created_at", { ascending: false })
              .limit(300),
            supabase
              .from("household_loan_repayments")
              .select("*, loan:household_loans!inner(household_id)")
              .eq("loan.household_id", activeHouseholdId)
              .order("created_at", { ascending: false })
              .limit(500),
          ]);

        if (householdRes.error) {
          if (isLikelyNetworkError(householdRes.error) && hydrateFromCache()) {
            return;
          }
          const loanError = householdLoansRes.error ?? loanRepaymentsRes.error;
          if (loanError) {
            setError(loanError.message);
            return;
          }
          setError(householdRes.error.message);
          return;
        }

        const h = householdRes.data;
        const resolvedOverspendPlan =
          (h.overspend_plan as OverspendRecoveryPlan | null | undefined) ??
          loadLocalOverspendPlan(String(h.id));
        const resolvedSurplusPlan =
          (h.surplus_plan as WeeklySurplusPlan | null | undefined) ??
          loadLocalSurplusPlan(String(h.id));
        const resolvedWeeklyBoosts = Array.isArray(h.weekly_boosts)
          ? (h.weekly_boosts as WeeklyBoostEntry[])
          : loadLocalWeeklyBoosts(String(h.id));
        const localCycle = loadLocalBudgetCycle(String(h.id));
        const resolvedBudgetCycle: BudgetCycle =
          h.budget_cycle === "monthly" || h.budget_cycle === "weekly"
            ? h.budget_cycle
            : (localCycle?.budget_cycle ?? "weekly");
        const rawMonthStart = Number(h.month_start_day ?? localCycle?.month_start_day ?? 1);
        const resolvedMonthStartDay = Number.isFinite(rawMonthStart)
          ? Math.min(28, Math.max(1, Math.round(rawMonthStart)))
          : 1;
        const resolvedHousehold: Household = {
          ...h,
          currency: "TZS",
          weekly_budget_target: Number(h.weekly_budget_target),
          member_weekly_share: Number(h.member_weekly_share),
          budget_cycle: resolvedBudgetCycle,
          month_start_day: resolvedMonthStartDay,
          overspend_plan: resolvedOverspendPlan,
          surplus_plan: resolvedSurplusPlan,
          weekly_boosts: resolvedWeeklyBoosts,
        };
        setHousehold(resolvedHousehold);

        const profileMap = new Map<string, Profile>();
        let normalizedMembers: HouseholdMember[] = [];
        if (membersRes.data) {
          normalizedMembers = membersRes.data
            .map((row: Record<string, unknown>) => {
              const prof = Array.isArray(row.profile) ? row.profile[0] : row.profile;
              if (!prof) return null;
              const typedProf = prof as Profile;
              profileMap.set(typedProf.id, typedProf);
              return {
                household_id: String(row.household_id),
                user_id: String(row.user_id),
                role: row.role === "admin" ? "admin" : "member",
                joined_at: String(row.joined_at),
                profile: typedProf,
              };
            })
            .filter((m): m is HouseholdMember => m !== null);
          setMembers(normalizedMembers);
        }

        let normalizedTx: Transaction[] = [];
        if (txRes.data) {
          normalizedTx = txRes.data.map((row: Record<string, unknown>) => {
            const rec = Array.isArray(row.recorder) ? row.recorder[0] : row.recorder;
            const pay = Array.isArray(row.payer) ? row.payer[0] : row.payer;
            const recordedById = String(row.recorded_by);
            const paidById = row.paid_by ? String(row.paid_by) : null;
            return {
              id: String(row.id),
              household_id: String(row.household_id),
              recorded_by: recordedById,
              paid_by: paidById,
              type: row.type === "contribution" ? "contribution" : "expense",
              funding_source: row.funding_source === "own_pocket" ? "own_pocket" : "pool",
              amount: Number(row.amount),
              category: row.category as TransactionCategory,
              description: String(row.description),
              transaction_date: String(row.transaction_date),
              created_at: String(row.created_at),
              updated_at: row.updated_at ? String(row.updated_at) : null,
              recorder: (rec as Profile | undefined) ?? profileMap.get(recordedById),
              payer: (pay as Profile | undefined) ?? (paidById ? profileMap.get(paidById) : undefined),
            };
          });
        }

        let normalizedNeeds: HouseholdNeed[] = [];
        if (needsRes.data) {
          type LocalNeedMeta = {
            quantity?: string | null;
            estimated_amount?: number | null;
            actual_amount?: number | null;
            paid_mode?: "all" | "single";
            paid_by?: string | null;
            settled_by?: string[];
            pool_amount_used?: number;
          };
          let localNeedMeta: Record<string, LocalNeedMeta> = {};
          try {
            const rawNeedMeta = localStorage.getItem("keeper_need_meta_v1");
            if (rawNeedMeta) localNeedMeta = JSON.parse(rawNeedMeta) as Record<string, LocalNeedMeta>;
          } catch {
            // Ignore localStorage parse error
          }
          normalizedNeeds = needsRes.data.map((row: Record<string, unknown>) => {
            const id = String(row.id);
            const adder = Array.isArray(row.adder) ? row.adder[0] : row.adder;
            const addedBy = row.added_by ? String(row.added_by) : null;
            const meta = localNeedMeta[id];
            const dbEst = row.estimated_amount != null ? Number(row.estimated_amount) : null;
            const dbAct = row.actual_amount != null ? Number(row.actual_amount) : null;
            const dbPool = row.pool_amount_used != null ? Number(row.pool_amount_used) : null;
            const paidMode: "all" | "single" =
              row.paid_mode === "single" || row.paid_mode === "all"
                ? row.paid_mode
                : meta?.paid_mode ?? "all";
            const paidBy =
              typeof row.paid_by === "string" ? row.paid_by : meta?.paid_by ?? null;
            const settledBy = Array.isArray(row.settled_by)
              ? row.settled_by.map(String)
              : Array.isArray(meta?.settled_by)
                ? meta.settled_by
                : [];
            return {
              id,
              household_id: String(row.household_id),
              added_by: addedBy,
              title: String(row.title),
              quantity:
                typeof row.quantity === "string"
                  ? row.quantity
                  : meta?.quantity ?? null,
              estimated_amount:
                dbEst !== null && Number.isFinite(dbEst) && dbEst > 0
                  ? dbEst
                  : meta?.estimated_amount ?? null,
              actual_amount:
                dbAct !== null && Number.isFinite(dbAct) && dbAct > 0
                  ? dbAct
                  : meta?.actual_amount ?? null,
              paid_mode: paidMode,
              paid_by: paidMode === "single" ? paidBy : null,
              settled_by: settledBy,
              pool_amount_used:
                dbPool !== null && Number.isFinite(dbPool) && dbPool >= 0
                  ? dbPool
                  : meta?.pool_amount_used ?? 0,
              category: row.category as ExpenseCategoryId,
              is_bought: Boolean(row.is_bought),
              bought_at: row.bought_at ? String(row.bought_at) : null,
              created_at: String(row.created_at),
              adder: (adder as Profile | undefined) ?? (addedBy ? profileMap.get(addedBy) : undefined),
            };
          });
        }

        let normalizedBills: RecurringBill[] = [];
        if (billsRes.data) {
          let localIntervals: Record<string, number> = {};
          let localMeta: Record<
            string,
            {
              paid_mode?: "all" | "single";
              paid_by?: string | null;
              settled_by?: string[];
              pool_amount_used?: number;
            }
          > = {};
          try {
            const rawMap = localStorage.getItem("keeper_bill_intervals_v1");
            if (rawMap) localIntervals = JSON.parse(rawMap) as Record<string, number>;
            const rawMeta = localStorage.getItem("keeper_bill_meta_v1");
            if (rawMeta) {
              localMeta = JSON.parse(rawMeta) as Record<
                string,
                {
                  paid_mode?: "all" | "single";
                  paid_by?: string | null;
                  settled_by?: string[];
                  pool_amount_used?: number;
                }
              >;
            }
          } catch {
            // Ignore localStorage parse error
          }
          normalizedBills = billsRes.data.map((row: Record<string, unknown>) => {
            const id = String(row.id);
            const dbInterval = Number(row.interval_months);
            const intervalMonths =
              Number.isFinite(dbInterval) && dbInterval >= 1
                ? dbInterval
                : localIntervals[id] ?? 1;
            const meta = localMeta[id];
            const paidMode: "all" | "single" =
              row.paid_mode === "single" || row.paid_mode === "all"
                ? row.paid_mode
                : meta?.paid_mode ?? "all";
            const paidBy =
              typeof row.paid_by === "string"
                ? row.paid_by
                : row.paid_by === null
                  ? meta?.paid_by ?? null
                  : meta?.paid_by ?? null;
            const settledBy = Array.isArray(row.settled_by)
              ? row.settled_by.map(String)
              : Array.isArray(meta?.settled_by)
                ? meta.settled_by
                : [];
            const dbPool = row.pool_amount_used != null ? Number(row.pool_amount_used) : null;
            const poolAmountUsed =
              dbPool !== null && Number.isFinite(dbPool) && dbPool >= 0
                ? dbPool
                : meta?.pool_amount_used ?? 0;
            return {
              id,
              household_id: String(row.household_id),
              created_by: row.created_by ? String(row.created_by) : null,
              title: String(row.title),
              amount: Number(row.amount),
              category: row.category as ExpenseCategoryId,
              due_day: Number(row.due_day),
              interval_months: intervalMonths,
              last_paid_month: row.last_paid_month ? String(row.last_paid_month) : null,
              paid_mode: paidMode,
              paid_by: paidMode === "single" ? paidBy : null,
              settled_by: settledBy,
              pool_amount_used: poolAmountUsed,
              created_at: String(row.created_at),
            };
          });
          setBills(normalizedBills);
        }

        let resolvedBillPayments: BillPaymentRecord[] = [];
        try {
          if (bpRes.data && !bpRes.error) {
            resolvedBillPayments = bpRes.data.map((row: Record<string, unknown>) => ({
              id: String(row.id),
              household_id: String(row.household_id),
              bill_id: String(row.bill_id),
              bill_title: String(row.bill_title),
              amount: Number(row.amount),
              pool_amount_used: Number(row.pool_amount_used ?? 0),
              paid_date: String(row.paid_date),
              paid_mode: row.paid_mode === "single" ? "single" : "all",
              paid_by: row.paid_by ? String(row.paid_by) : null,
              recorded_by: row.recorded_by ? String(row.recorded_by) : null,
              created_at: String(row.created_at),
            }));
            setBillPayments(resolvedBillPayments);
          } else {
            const rawLocal = localStorage.getItem("keeper_bill_payments_v1");
            if (rawLocal) {
              const parsed = JSON.parse(rawLocal) as BillPaymentRecord[];
              resolvedBillPayments = parsed.filter((p) => p.household_id === activeHouseholdId);
              setBillPayments(resolvedBillPayments);
            }
          }
        } catch {
          // Ignore if bill_payments table not created yet
        }

        let resolvedActivityLogs: HouseholdActivityLog[] = [];
        try {
          if (actRes.data && !actRes.error) {
            resolvedActivityLogs = actRes.data.map((row: Record<string, unknown>) => ({
              id: String(row.id),
              household_id: String(row.household_id),
              actor_id: row.actor_id ? String(row.actor_id) : null,
              actor_name: String(row.actor_name ?? "Member"),
              action: String(row.action ?? ""),
              entity_type: String(row.entity_type ?? ""),
              summary: String(row.summary ?? ""),
              details:
                row.details && typeof row.details === "object"
                  ? (row.details as Record<string, unknown>)
                  : null,
              created_at: String(row.created_at),
            }));
            setActivityLogs(resolvedActivityLogs);
          } else {
            const rawLocal = localStorage.getItem("keeper_activity_logs_v1");
            if (rawLocal) {
              const parsed = JSON.parse(rawLocal) as HouseholdActivityLog[];
              resolvedActivityLogs = parsed.filter(
                (item) => item.household_id === activeHouseholdId,
              );
              setActivityLogs(resolvedActivityLogs);
            }
          }
        } catch {
          // Ignore if household_activity_logs table not created yet
        }

        const resolvedDebtPayments: DebtPayment[] =
          debtPayRes.data && !debtPayRes.error
            ? debtPayRes.data.map((row: Record<string, unknown>) => ({
                id: String(row.id),
                household_id: String(row.household_id),
                from_user_id: String(row.from_user_id),
                to_user_id: String(row.to_user_id),
                amount: Number(row.amount),
                bill_id: row.bill_id ? String(row.bill_id) : null,
                need_id: row.need_id ? String(row.need_id) : null,
                source_date: row.source_date ? String(row.source_date) : null,
                note: row.note ? String(row.note) : null,
                recorded_by: String(row.recorded_by),
                settled_at: row.settled_at ? String(row.settled_at) : null,
                created_at: String(row.created_at),
              }))
            : [];
        setDebtPayments(resolvedDebtPayments);
        const resolvedHouseholdLoans: HouseholdLoan[] = (householdLoansRes.data ?? []).map(
          (row: Record<string, unknown>) => ({
            id: String(row.id),
            household_id: String(row.household_id),
            source: row.source === "member" ? "member" : "pool",
            borrower_user_id: String(row.borrower_user_id),
            lender_user_id: row.lender_user_id ? String(row.lender_user_id) : null,
            amount: Number(row.amount),
            purpose: String(row.purpose),
            status:
              row.status === "active" ||
              row.status === "rejected" ||
              row.status === "settled"
                ? row.status
                : "pending",
            decided_by: row.decided_by ? String(row.decided_by) : null,
            created_at: String(row.created_at),
            updated_at: String(row.updated_at),
          }),
        );
        const resolvedLoanRepayments: HouseholdLoanRepayment[] = (
          loanRepaymentsRes.data ?? []
        ).map((row: Record<string, unknown>) => ({
          id: String(row.id),
          loan_id: String(row.loan_id),
          amount: Number(row.amount),
          note: row.note ? String(row.note) : null,
          status:
            row.status === "confirmed" ||
            row.status === "rejected" ||
            row.status === "cancelled"
              ? row.status
              : "pending",
          recorded_by: String(row.recorded_by),
          confirmed_by: row.confirmed_by ? String(row.confirmed_by) : null,
          decided_by: row.decided_by ? String(row.decided_by) : null,
          created_at: String(row.created_at),
          updated_at: String(row.updated_at),
        }));
        setHouseholdLoans(resolvedHouseholdLoans);
        setHouseholdLoanRepayments(resolvedLoanRepayments);

        // Merge any pending offline-queued entries directly into local arrays before updating state & snapshot
        const queuedForHouse = loadOfflineQueue().filter((q) => q.householdId === activeHouseholdId);
        setPendingSyncCount(loadOfflineQueue().length);
        const activeProf =
          (profileRes.data as Profile | null) ?? profileMap.get(userId) ?? fallbackProfile;

        const existingTxIds = new Set(normalizedTx.map((t) => t.id));
        const pendingTx: Transaction[] = queuedForHouse
          .filter(
            (q): q is Extract<OfflineQueueItem, { kind: "add_transaction" }> =>
              q.kind === "add_transaction",
          )
          .filter((q) => !existingTxIds.has(q.id))
          .map((q) => ({
            id: q.id,
            household_id: activeHouseholdId,
            recorded_by: userId,
            paid_by: q.payload.paid_by,
            type: q.payload.type,
            amount: q.payload.amount,
            category: q.payload.category,
            description: q.payload.description,
            transaction_date: q.payload.transaction_date,
            created_at: q.createdAt,
            updated_at: null,
            recorder: activeProf ?? undefined,
            payer: profileMap.get(q.payload.paid_by) ?? activeProf ?? undefined,
          }));
        const mergedTx = [...pendingTx, ...normalizedTx].sort(
          (a, b) =>
            b.transaction_date.localeCompare(a.transaction_date) ||
            b.created_at.localeCompare(a.created_at),
        );
        setTransactions(mergedTx);

        const existingNeedIds = new Set(normalizedNeeds.map((n) => n.id));
        const pendingNeeds: HouseholdNeed[] = queuedForHouse
          .filter(
            (q): q is Extract<OfflineQueueItem, { kind: "add_need" }> => q.kind === "add_need",
          )
          .filter((q) => !existingNeedIds.has(q.id))
          .map((q) => ({
            id: q.id,
            household_id: activeHouseholdId,
            added_by: userId,
            title: q.payload.title,
            quantity: q.payload.quantity,
            estimated_amount: q.payload.estimatedAmount,
            actual_amount: null,
            paid_mode: "all",
            paid_by: null,
            settled_by: [],
            pool_amount_used: 0,
            category: q.payload.category,
            is_bought: false,
            bought_at: null,
            created_at: q.createdAt,
            adder: activeProf ?? undefined,
          }));
        const mergedNeeds = [...pendingNeeds, ...normalizedNeeds];
        setNeeds(mergedNeeds);

        saveHouseholdSnapshot(userId, {
          profile: activeProf,
          household: resolvedHousehold,
          members: normalizedMembers,
          transactions: mergedTx,
          needs: mergedNeeds,
          bills: normalizedBills,
          billPayments: resolvedBillPayments,
          debtPayments: resolvedDebtPayments,
          activityLogs: resolvedActivityLogs,
          householdLoans: resolvedHouseholdLoans,
          householdLoanRepayments: resolvedLoanRepayments,
        });
        } catch (err) {
          if (isLikelyNetworkError(err) && hydrateFromCache()) {
            return;
          }
          throw err;
        }
      })();

      inFlightFetchRef.current = task;
      try {
        await task;
      } finally {
        if (inFlightFetchRef.current === task) {
          inFlightFetchRef.current = null;
        }
      }
    },
    [],
  );

  // Bootstrap Supabase session listener (defer Supabase queries outside callback to avoid navigator.locks deadlock)
  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }

    let mounted = true;
    let deferredFetchTimer: number | null = null;
    const { data: authSub } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      if (event === "PASSWORD_RECOVERY") {
        setPasswordRecoveryMode(true);
      }
      if (session?.user) {
        const pendingMethod = consumePendingAuthMethod();
        if (pendingMethod) {
          setLastAuthMethod(pendingMethod);
        } else if (!getLastAuthMethod()) {
          const provider = session.user.app_metadata?.provider;
          if (provider === "google") setLastAuthMethod("google");
          else if (provider === "email") setLastAuthMethod("email");
        }
        setIsDemoMode(false);
        const userId = session.user.id;
        const userMeta = session.user;
        if (deferredFetchTimer) window.clearTimeout(deferredFetchTimer);
        deferredFetchTimer = window.setTimeout(() => {
          deferredFetchTimer = null;
          if (!mounted) return;
          void fetchHouseholdBundle(userId, userMeta)
            .catch(() => {
              // Network or timeout errors are handled inside fetchHouseholdBundle
            })
            .finally(() => {
              if (mounted) setLoading(false);
            });
        }, 0);
      } else {
        if (deferredFetchTimer) {
          window.clearTimeout(deferredFetchTimer);
          deferredFetchTimer = null;
        }
        // Keep the cached snapshot hydrated on offline or transient network hiccups unless signed out or no auth session exists
        const isOffline = typeof navigator !== "undefined" && navigator.onLine === false;
        const keepCachedSnapshot =
          event !== "SIGNED_OUT" &&
          Boolean(loadLastHouseholdSnapshot()) &&
          (isOffline || hasStoredSupabaseSession());
        if (!keepCachedSnapshot) {
          if (event === "SIGNED_OUT") clearLastUserId();
          setProfile(null);
          setHousehold(null);
          setMembers([]);
          setTransactions([]);
          setNeeds([]);
          setBills([]);
          setBillPayments([]);
          setHouseholdLoans([]);
          setHouseholdLoanRepayments([]);
          setDebtPayments([]);
          setActivityLogs([]);
        }
        if (mounted) setLoading(false);
      }
    });

    return () => {
      mounted = false;
      if (deferredFetchTimer) window.clearTimeout(deferredFetchTimer);
      authSub.subscription.unsubscribe();
    };
  }, [fetchHouseholdBundle]);

  // Supabase Realtime sync for the active household (debounced to coalesce bursts)
  useEffect(() => {
    if (!supabase || isDemoMode || !household?.id || !profile?.id) {
      setRealtimeConnected(false);
      return;
    }

    const householdId = household.id;
    const userId = profile.id;

    const scheduleSync = () => {
      if (realtimeTimerRef.current) window.clearTimeout(realtimeTimerRef.current);
      realtimeTimerRef.current = window.setTimeout(() => {
        void fetchHouseholdBundle(userId);
      }, 250);
    };

    const channel = supabase
      .channel(`keeper-household-${householdId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "transactions", filter: `household_id=eq.${householdId}` },
        (payload) => {
          scheduleSync();
          const row = payload.new as Record<string, unknown> | null;
          if (!row) return;
          if (payload.eventType === "INSERT" || payload.eventType === "UPDATE") {
            const rowId = row.id ? String(row.id) : null;
            if (isRecentLocalWrite(rowId)) return;
            const actorId = row.recorded_by ? String(row.recorded_by) : null;
            if (actorId && actorId === userId && payload.eventType === "INSERT") return;
            const amt = Number(row.amount) || 0;
            const desc = String(row.description || "Household entry");
            const title =
              payload.eventType === "UPDATE" ? "Entry edited" : "New household entry";
            const body =
              payload.eventType === "UPDATE"
                ? `${formatTZS(amt)} · ${desc} was updated`
                : `${formatTZS(amt)} · ${desc}`;
            void notifyHouseholdChange(title, body);
          }
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "households", filter: `id=eq.${householdId}` },
        scheduleSync,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "household_members", filter: `household_id=eq.${householdId}` },
        scheduleSync,
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "profiles" },
        scheduleSync,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "household_needs", filter: `household_id=eq.${householdId}` },
        (payload) => {
          scheduleSync();
          const row = payload.new as Record<string, unknown> | null;
          if (!row) return;
          const rowId = row.id ? String(row.id) : null;
          if (isRecentLocalWrite(rowId)) return;
          const itemTitle = String(row.title || "House item");
          if (payload.eventType === "INSERT") {
            const actorId = row.added_by ? String(row.added_by) : null;
            if (actorId && actorId === userId) return;
            const est = Number(row.estimated_amount) || 0;
            const body = est > 0 ? `${itemTitle} · Est. ${formatTZS(est)}` : itemTitle;
            void notifyHouseholdChange("New house need", body);
          } else if (payload.eventType === "UPDATE" && Boolean(row.is_bought)) {
            const amt = Number(row.actual_amount ?? row.estimated_amount) || 0;
            const body = amt > 0 ? `${itemTitle} · ${formatTZS(amt)}` : itemTitle;
            void notifyHouseholdChange("House need bought", body);
          }
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "recurring_bills", filter: `household_id=eq.${householdId}` },
        (payload) => {
          scheduleSync();
          const row = payload.new as Record<string, unknown> | null;
          if (!row) return;
          const rowId = row.id ? String(row.id) : null;
          if (isRecentLocalWrite(rowId)) return;
          const billTitle = String(row.title || "Household bill");
          const amt = Number(row.amount) || 0;
          if (payload.eventType === "INSERT") {
            const actorId = row.created_by ? String(row.created_by) : null;
            if (actorId && actorId === userId) return;
            void notifyHouseholdChange("New recurring bill", `${formatTZS(amt)} · ${billTitle}`);
          } else if (payload.eventType === "UPDATE") {
            void notifyHouseholdChange("Bill updated", `${formatTZS(amt)} · ${billTitle}`);
          }
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "debt_payments", filter: `household_id=eq.${householdId}` },
        scheduleSync,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "household_loans", filter: `household_id=eq.${householdId}` },
        scheduleSync,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "household_loan_repayments" },
        scheduleSync,
      )
      .subscribe((status) => {
        setRealtimeConnected(status === "SUBSCRIBED");
      });

    return () => {
      if (realtimeTimerRef.current) window.clearTimeout(realtimeTimerRef.current);
      void supabase?.removeChannel(channel);
      setRealtimeConnected(false);
    };
  }, [fetchHouseholdBundle, household?.id, isDemoMode, isRecentLocalWrite, profile?.id]);

  // Keep local snapshot in sync immediately after local mutations so cold opens always show latest data
  useEffect(() => {
    if (!snapshotSyncReadyRef.current) {
      snapshotSyncReadyRef.current = true;
      return;
    }
    if (isDemoMode || loading || !profile || !household) return;
    saveHouseholdSnapshot(profile.id, {
      profile,
      household,
      members,
      transactions,
      needs,
      bills,
      billPayments,
      debtPayments,
      activityLogs,
      householdLoans,
      householdLoanRepayments,
    });
  }, [
    activityLogs,
    billPayments,
    bills,
    debtPayments,
    household,
    householdLoanRepayments,
    householdLoans,
    isDemoMode,
    loading,
    members,
    needs,
    profile,
    transactions,
  ]);

  // Persist demo state to localStorage when in demo mode
  useEffect(() => {
    if (!isDemoMode || !profile || !household) return;
    try {
      localStorage.setItem(
        DEMO_STORAGE_KEY,
        JSON.stringify({
          currentUser: profile,
          household,
          members,
          transactions,
          needs,
          bills,
          debtPayments,
          householdLoans,
          householdLoanRepayments,
        }),
      );
    } catch {
      // Ignore storage write errors
    }
  }, [
    bills,
    debtPayments,
    household,
    householdLoanRepayments,
    householdLoans,
    isDemoMode,
    members,
    needs,
    profile,
    transactions,
  ]);

  const enterDemoMode = useCallback(() => {
    const seed = loadDemoState();
    setError(null);
    setIsDemoMode(true);
    setProfile(seed.currentUser);
    setHousehold(seed.household);
    setMembers(seed.members);
    setTransactions(seed.transactions);
    setNeeds(seed.needs);
    setBills(seed.bills);
    setDebtPayments(seed.debtPayments);
    setHouseholdLoans(seed.householdLoans);
    setHouseholdLoanRepayments(seed.householdLoanRepayments);
  }, []);

  const refresh = useCallback(async () => {
    setError(null);
    if (isDemoMode) return;
    if (!supabase) return;
    setRefreshing(true);
    try {
      const { data } = await supabase.auth.getSession();
      if (data.session?.user) {
        await fetchHouseholdBundle(data.session.user.id, data.session.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sync household data.");
    } finally {
      setRefreshing(false);
      setLoading(false);
    }
  }, [fetchHouseholdBundle, isDemoMode]);

  const signIn = useCallback(async (email: string, password: string) => {
    setError(null);
    const rate = authRateLimiter.check();
    if (!rate.allowed) {
      const msg = `Too many sign-in attempts. Please wait ${rate.retryAfterSec}s and try again.`;
      setError(msg);
      throw new Error(msg);
    }
    if (!supabase) {
      setError("Supabase is not configured yet. Add your project URL and key in .env.");
      return;
    }
    authRateLimiter.record();
    setPendingAuthMethod("email");
    const { data, error: err } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (err) {
      clearPendingAuthMethod();
      setError(err.message);
      throw err;
    }
    authRateLimiter.reset();
    clearPendingAuthMethod();
    setLastAuthMethod("email");
    if (data.session?.user) {
      setIsDemoMode(false);
      await fetchHouseholdBundle(data.session.user.id, data.session.user);
    }
  }, [fetchHouseholdBundle]);

  const signUp = useCallback(async (fullName: string, email: string, password: string) => {
    setError(null);
    const rate = authRateLimiter.check();
    if (!rate.allowed) {
      const msg = `Too many attempts. Please wait ${rate.retryAfterSec}s and try again.`;
      setError(msg);
      throw new Error(msg);
    }
    if (!supabase) {
      setError("Supabase is not configured yet. Add your project URL and key in .env.");
      return;
    }
    authRateLimiter.record();
    const cleanEmail = email.trim();
    setPendingAuthMethod("email");
    const { data, error: err } = await supabase.auth.signUp({
      email: cleanEmail,
      password,
      options: {
        data: {
          full_name: fullName.trim().slice(0, 80),
          accepted_terms: true,
        },
      },
    });
    if (err) {
      clearPendingAuthMethod();
      setError(err.message);
      throw err;
    }

    if (data.session?.user) {
      authRateLimiter.reset();
      clearPendingAuthMethod();
      setLastAuthMethod("email");
      setIsDemoMode(false);
      await fetchHouseholdBundle(data.session.user.id, data.session.user);
      return;
    }

    // Attempt immediate sign-in if Supabase created the account without returning a session yet
    const { data: signInData, error: signInErr } = await supabase.auth.signInWithPassword({
      email: cleanEmail,
      password,
    });
    if (signInData.session?.user) {
      authRateLimiter.reset();
      clearPendingAuthMethod();
      setLastAuthMethod("email");
      setIsDemoMode(false);
      await fetchHouseholdBundle(signInData.session.user.id, signInData.session.user);
      return;
    }

    clearPendingAuthMethod();

    if (signInErr?.message.toLowerCase().includes("confirm")) {
      setError(
        "Email confirmation is still ON in Supabase. Turn off 'Confirm email' in Supabase Dashboard -> Authentication -> Providers -> Email to enter Keeper directly.",
      );
      return;
    }

    setError(signInErr?.message ?? "Account created! Please sign in to continue.");
  }, [fetchHouseholdBundle]);

  const signInWithGoogle = useCallback(async () => {
    setError(null);
    if (!supabase) {
      setError("Supabase is not configured yet. Add your project URL and key in .env.");
      return;
    }
    setPendingAuthMethod("google");
    const { error: err } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: window.location.origin,
      },
    });
    if (err) {
      clearPendingAuthMethod();
      setError(err.message);
      throw err;
    }
  }, []);

  const signInWithGoogleIdToken = useCallback(
    async (idToken: string, nonce: string) => {
      setError(null);
      if (!supabase) {
        setError("Supabase is not configured yet. Add your project URL and key in .env.");
        return;
      }
      setPendingAuthMethod("google");
      const { data, error: err } = await supabase.auth.signInWithIdToken({
        provider: "google",
        token: idToken,
        nonce,
      });
      if (err) {
        clearPendingAuthMethod();
        setError(err.message);
        throw err;
      }
      if (data.session?.user) {
        clearPendingAuthMethod();
        setLastAuthMethod("google");
        setIsDemoMode(false);
        await fetchHouseholdBundle(data.session.user.id, data.session.user);
      }
    },
    [fetchHouseholdBundle],
  );

  const resetPassword = useCallback(async (email: string) => {
    setError(null);
    const rate = resetRateLimiter.check();
    if (!rate.allowed) {
      const msg = `Too many reset requests. Please wait ${rate.retryAfterSec}s and try again.`;
      setError(msg);
      throw new Error(msg);
    }
    if (!supabase) {
      setError("Supabase is not configured yet. Add your project URL and key in .env.");
      throw new Error("Supabase not configured");
    }
    resetRateLimiter.record();
    const { error: err } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: window.location.origin,
    });
    if (err) {
      setError(err.message);
      throw err;
    }
  }, []);

  const updatePassword = useCallback(async (newPassword: string) => {
    setError(null);
    if (isDemoMode) {
      return;
    }
    if (!supabase) return;
    const { error: err } = await supabase.auth.updateUser({ password: newPassword });
    if (err) {
      setError(err.message);
      throw err;
    }
    setPasswordRecoveryMode(false);
  }, [isDemoMode]);

  const updateProfile = useCallback(
    async (fullName: string, avatarColor: string) => {
      setError(null);
      if (!profile) return;
      const cleanName = fullName.trim().slice(0, 80);
      if (!cleanName) {
        const msg = "Display name cannot be empty.";
        setError(msg);
        throw new Error(msg);
      }
      const cleanColor = /^#[0-9A-Fa-f]{6}$/.test(avatarColor)
        ? avatarColor
        : profile.avatar_color;

      if (isDemoMode) {
        const updated: Profile = {
          ...profile,
          full_name: cleanName,
          avatar_color: cleanColor,
        };
        setProfile(updated);
        setMembers((prev) =>
          prev.map((m) => (m.user_id === profile.id ? { ...m, profile: updated } : m)),
        );
        setTransactions((prev) =>
          prev.map((tx) => ({
            ...tx,
            recorder: tx.recorded_by === profile.id ? updated : tx.recorder,
            payer: tx.paid_by === profile.id ? updated : tx.payer,
          })),
        );
        return;
      }

      if (!supabase) return;
      const { error: err } = await supabase
        .from("profiles")
        .update({ full_name: cleanName, avatar_color: cleanColor })
        .eq("id", profile.id);
      if (err) {
        setError(err.message);
        throw err;
      }
      await fetchHouseholdBundle(profile.id);
    },
    [fetchHouseholdBundle, isDemoMode, profile],
  );

  const deleteAccount = useCallback(async () => {
    setError(null);
    if (isDemoMode) {
      localStorage.removeItem(DEMO_STORAGE_KEY);
      setIsDemoMode(false);
      setProfile(null);
      setHousehold(null);
      setMembers([]);
      setTransactions([]);
      return;
    }
    if (!supabase) return;
    const { error: err } = await supabase.rpc("delete_own_account");
    if (err) {
      setError(err.message);
      throw err;
    }
    clearLastUserId();
    clearPendingAuthMethod();
    clearLastAuthMethod();
    await supabase.auth.signOut({ scope: "local" });
  }, [isDemoMode]);

  const signOut = useCallback(async () => {
    setError(null);
    setPasswordRecoveryMode(false);
    clearLastUserId();
    clearPendingAuthMethod();
    if (isDemoMode) {
      setIsDemoMode(false);
      setProfile(null);
      setHousehold(null);
      setMembers([]);
      setTransactions([]);
      setDebtPayments([]);
      return;
    }
    const currentUserId = profile?.id ?? null;
    setProfile(null);
    setHousehold(null);
    setMembers([]);
    setTransactions([]);
    setNeeds([]);
    setBills([]);
    setBillPayments([]);
    if (supabase) {
      await unregisterCurrentPushDevice(currentUserId);
      await supabase.auth.signOut({ scope: "local" });
    }
  }, [isDemoMode, profile?.id]);

  const signOutOtherDevices = useCallback(async () => {
    setError(null);
    if (isDemoMode || !supabase) return;
    const { error: err } = await supabase.auth.signOut({ scope: "others" });
    if (err) {
      setError(err.message);
      throw err;
    }
  }, [isDemoMode]);

  const createHousehold = useCallback(
    async (name: string, weeklyBudget: number, memberShare: number) => {
      setError(null);
      if (!supabase || !profile) return;
      const { error: err } = await supabase.rpc("create_household", {
        household_name: name.trim(),
        budget_target: Math.round(weeklyBudget),
        member_share: Math.round(memberShare),
      });
      if (err) {
        setError(err.message);
        throw err;
      }
      await fetchHouseholdBundle(profile.id);
    },
    [fetchHouseholdBundle, profile],
  );

  const joinHousehold = useCallback(
    async (inviteCode: string) => {
      setError(null);
      const rate = joinRateLimiter.check();
      if (!rate.allowed) {
        const msg = `Too many invite attempts. Please wait ${rate.retryAfterSec}s and try again.`;
        setError(msg);
        throw new Error(msg);
      }
      const cleanCode = sanitizeInviteCode(inviteCode);
      if (!cleanCode) {
        joinRateLimiter.record();
        const msg = "Invalid invite code format. Use 6-12 letters and numbers.";
        setError(msg);
        throw new Error(msg);
      }
      if (!supabase || !profile) return;
      const { error: err } = await supabase.rpc("join_household_by_code", {
        code: cleanCode,
      });
      if (err) {
        joinRateLimiter.record();
        setError(err.message);
        throw err;
      }
      joinRateLimiter.reset();
      await fetchHouseholdBundle(profile.id);
    },
    [fetchHouseholdBundle, profile],
  );

  const regenerateInviteCode = useCallback(async () => {
    setError(null);
    if (!household) return;

    if (isDemoMode) {
      const nextCode = generateClientInviteCode();
      setHousehold((prev) => (prev ? { ...prev, invite_code: nextCode } : prev));
      return;
    }

    if (!supabase || !profile) return;
    const { error: err } = await supabase.rpc("regenerate_invite_code", {
      target_household_id: household.id,
    });
    if (err) {
      setError(err.message);
      throw err;
    }
    void recordActivityLog("rotate_invite", "household", "Rotated the household invite code");
    await fetchHouseholdBundle(profile.id);
  }, [fetchHouseholdBundle, household, isDemoMode, profile, recordActivityLog]);

  const renameHousehold = useCallback(
    async (newName: string) => {
      setError(null);
      if (!household) return;
      const cleanName = newName.trim().slice(0, 80);
      if (!cleanName) {
        const msg = "Household name cannot be empty.";
        setError(msg);
        throw new Error(msg);
      }

      if (isDemoMode) {
        setHousehold((prev) => (prev ? { ...prev, name: cleanName } : prev));
        return;
      }

      if (!supabase || !profile) return;
      const { error: err } = await supabase.rpc("rename_household", {
        target_household_id: household.id,
        new_name: cleanName,
      });
      if (err) {
        setError(err.message);
        throw err;
      }
      await fetchHouseholdBundle(profile.id);
    },
    [fetchHouseholdBundle, household, isDemoMode, profile],
  );

  const promoteMember = useCallback(
    async (userId: string) => {
      setError(null);
      if (!household) return;

      if (isDemoMode) {
        setMembers((prev) =>
          prev.map((m) => (m.user_id === userId ? { ...m, role: "admin" } : m)),
        );
        return;
      }

      if (!supabase || !profile) return;
      const { error: err } = await supabase.rpc("promote_household_member", {
        target_household_id: household.id,
        target_user_id: userId,
      });
      if (err) {
        setError(err.message);
        throw err;
      }
      const targetName = members.find((m) => m.user_id === userId)?.profile.full_name ?? "a roommate";
      void recordActivityLog("promote_member", "member", `Made ${targetName} a household admin`);
      await fetchHouseholdBundle(profile.id);
    },
    [fetchHouseholdBundle, household, isDemoMode, members, profile, recordActivityLog],
  );

  const removeMember = useCallback(
    async (userId: string) => {
      setError(null);
      if (!household) return;

      if (isDemoMode) {
        setMembers((prev) => prev.filter((m) => m.user_id !== userId));
        return;
      }

      if (!supabase || !profile) return;
      const targetName = members.find((m) => m.user_id === userId)?.profile.full_name ?? "a roommate";
      const { error: err } = await supabase.rpc("remove_household_member", {
        target_household_id: household.id,
        target_user_id: userId,
      });
      if (err) {
        setError(err.message);
        throw err;
      }
      void recordActivityLog("remove_member", "member", `Removed ${targetName} from the household`);
      await fetchHouseholdBundle(profile.id);
    },
    [fetchHouseholdBundle, household, isDemoMode, members, profile, recordActivityLog],
  );

  const addTransaction = useCallback(
    async (input: TransactionInput) => {
      setError(null);
      if (!household || !profile) return;
      const fundingSource: TransactionFundingSource =
        input.type === "expense" && input.funding_source === "own_pocket" ? "own_pocket" : "pool";
      const paidById =
        input.type === "contribution" || fundingSource === "own_pocket"
          ? input.paid_by || profile.id
          : profile.id;

      if (isDemoMode) {
        const payerProfile = members.find((m) => m.user_id === paidById)?.profile ?? profile;
        const newTx: Transaction = {
          id: `demo-${Date.now()}`,
          household_id: household.id,
          recorded_by: profile.id,
          paid_by: paidById,
          type: input.type,
          funding_source: fundingSource,
          amount: Math.round(input.amount),
          category: input.type === "contribution" ? "contribution" : input.category,
          description: input.description.trim(),
          transaction_date: input.transaction_date,
          created_at: new Date().toISOString(),
          updated_at: null,
          recorder: profile,
          payer: payerProfile,
        };
        setTransactions((prev) =>
          [newTx, ...prev].sort(
            (a, b) =>
              b.transaction_date.localeCompare(a.transaction_date) ||
              b.created_at.localeCompare(a.created_at),
          ),
        );
        return;
      }

      if (!supabase) return;
      const targetCategory = input.type === "contribution" ? "contribution" : input.category;
      const queueLocally = () => {
        const offlineId = `offline-tx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const nowIso = new Date().toISOString();
        const nextQueue = enqueueOfflineItem({
          id: offlineId,
          householdId: household.id,
          kind: "add_transaction",
          createdAt: nowIso,
          payload: {
            type: input.type,
            amount: Math.round(input.amount),
            category: targetCategory,
            description: input.description.trim(),
            transaction_date: input.transaction_date,
            paid_by: paidById,
            funding_source: fundingSource,
          },
        });
        setPendingSyncCount(nextQueue.length);
        const payerProfile = members.find((m) => m.user_id === paidById)?.profile ?? profile;
        const optimistic: Transaction = {
          id: offlineId,
          household_id: household.id,
          recorded_by: profile.id,
          paid_by: paidById,
          type: input.type,
          funding_source: fundingSource,
          amount: Math.round(input.amount),
          category: targetCategory,
          description: input.description.trim(),
          transaction_date: input.transaction_date,
          created_at: nowIso,
          updated_at: null,
          recorder: profile,
          payer: payerProfile,
        };
        setTransactions((prev) =>
          [optimistic, ...prev].sort(
            (a, b) =>
              b.transaction_date.localeCompare(a.transaction_date) ||
              b.created_at.localeCompare(a.created_at),
          ),
        );
      };

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        queueLocally();
        return;
      }

      try {
        let { error: err } = await supabase.from("transactions").insert({
          household_id: household.id,
          recorded_by: profile.id,
          paid_by: paidById,
          type: input.type,
          funding_source: fundingSource,
          amount: Math.round(input.amount),
          category: targetCategory,
          description: input.description.trim(),
          transaction_date: input.transaction_date,
        });
        if (err && targetCategory === "wifi_internet" && !isLikelyNetworkError(err)) {
          const retry = await supabase.from("transactions").insert({
            household_id: household.id,
            recorded_by: profile.id,
            paid_by: paidById,
            type: input.type,
            funding_source: fundingSource,
            amount: Math.round(input.amount),
            category: "security_internet",
            description: input.description.trim(),
            transaction_date: input.transaction_date,
          });
          err = retry.error;
        }
        if (err) {
          if (isLikelyNetworkError(err)) {
            queueLocally();
            return;
          }
          setError(err.message);
          throw err;
        }
        await fetchHouseholdBundle(profile.id);
      } catch (e) {
        if (isLikelyNetworkError(e)) {
          queueLocally();
          return;
        }
        throw e;
      }
    },
    [fetchHouseholdBundle, household, isDemoMode, members, profile],
  );

  const updateTransaction = useCallback(
    async (id: string, input: TransactionInput) => {
      setError(null);
      if (!household || !profile) return;
      const fundingSource: TransactionFundingSource =
        input.type === "expense" && input.funding_source === "own_pocket" ? "own_pocket" : "pool";
      const paidById =
        input.type === "contribution" || fundingSource === "own_pocket"
          ? input.paid_by || profile.id
          : profile.id;
      const nowIso = new Date().toISOString();

      const existingTx = transactions.find((tx) => tx.id === id) ?? null;
      if (existingTx && !isDemoMode) {
        const perm = canModifyTransaction(existingTx, profile.id);
        if (!perm.allowed) {
          const msg =
            perm.reason === "locked_after_24h"
              ? "Entries older than 24 hours are locked to protect house records."
              : "Only the roommate who recorded this entry can edit it.";
          setError(msg);
          throw new Error(msg);
        }
      }
      const nextAmount = Math.round(input.amount);
      const nextDesc = input.description.trim().slice(0, 200);

      if (isDemoMode) {
        const payerProfile = members.find((m) => m.user_id === paidById)?.profile ?? profile;
        setTransactions((prev) =>
          prev
            .map((tx) =>
              tx.id === id
                ? {
                    ...tx,
                    type: input.type,
                    funding_source: fundingSource,
                    amount: nextAmount,
                    category: input.type === "contribution" ? "contribution" : input.category,
                    description: nextDesc,
                    transaction_date: input.transaction_date,
                    paid_by: paidById,
                    payer: payerProfile,
                    updated_at: nowIso,
                  }
                : tx,
            )
            .sort(
              (a, b) =>
                b.transaction_date.localeCompare(a.transaction_date) ||
                b.created_at.localeCompare(a.created_at),
            ),
        );
        const changeSummary =
          existingTx && existingTx.amount !== nextAmount
            ? `Edited ${nextDesc}: ${formatTZS(existingTx.amount)} -> ${formatTZS(nextAmount)}`
            : `Edited ${nextDesc} (${formatTZS(nextAmount)})`;
        void recordActivityLog("edit_transaction", "transaction", changeSummary);
        return;
      }

      if (!supabase) return;
      markLocalWrite(id);
      const { error: err } = await supabase
        .from("transactions")
        .update({
          type: input.type,
          funding_source: fundingSource,
          amount: nextAmount,
          category: input.type === "contribution" ? "contribution" : input.category,
          description: nextDesc,
          transaction_date: input.transaction_date,
          paid_by: paidById,
        })
        .eq("id", id);
      if (err) {
        setError(err.message);
        throw err;
      }
      const changeSummary =
        existingTx && existingTx.amount !== nextAmount
          ? `Edited ${nextDesc}: ${formatTZS(existingTx.amount)} -> ${formatTZS(nextAmount)}`
          : `Edited ${nextDesc} (${formatTZS(nextAmount)})`;
      void recordActivityLog("edit_transaction", "transaction", changeSummary);
      await fetchHouseholdBundle(profile.id);
    },
    [fetchHouseholdBundle, household, isDemoMode, members, profile, recordActivityLog, transactions],
  );

  const deleteTransaction = useCallback(
    async (id: string) => {
      setError(null);
      const existingTx = transactions.find((t) => t.id === id) ?? null;
      if (isDemoMode) {
        setTransactions((prev) => prev.filter((t) => t.id !== id));
        if (existingTx) {
          void recordActivityLog(
            "delete_transaction",
            "transaction",
            `Deleted ${existingTx.type}: ${existingTx.description} (${formatTZS(existingTx.amount)})`,
          );
        }
        return;
      }
      if (!supabase || !profile) return;
      if (existingTx) {
        const perm = canModifyTransaction(existingTx, profile.id);
        if (!perm.allowed) {
          const msg =
            perm.reason === "locked_after_24h"
              ? "Entries older than 24 hours are locked to protect house records."
              : "Only the roommate who recorded this entry can delete it.";
          setError(msg);
          throw new Error(msg);
        }
      }
      const { error: err } = await supabase.from("transactions").delete().eq("id", id);
      if (err) {
        setError(err.message);
        throw err;
      }
      if (existingTx) {
        void recordActivityLog(
          "delete_transaction",
          "transaction",
          `Deleted ${existingTx.type}: ${existingTx.description} (${formatTZS(existingTx.amount)})`,
        );
      }
      await fetchHouseholdBundle(profile.id);
    },
    [fetchHouseholdBundle, isDemoMode, profile, recordActivityLog, transactions],
  );

  const addNeed = useCallback(
    async (
      title: string,
      category: ExpenseCategoryId,
      options?: { quantity?: string | null; estimatedAmount?: number | null },
    ) => {
      setError(null);
      if (!household || !profile) return;
      const cleanTitle = title.trim().slice(0, 120);
      if (!cleanTitle) return;
      const cleanQty = options?.quantity?.trim().slice(0, 40) || null;
      const estRaw = options?.estimatedAmount;
      const safeEst =
        typeof estRaw === "number" && Number.isFinite(estRaw) && estRaw > 0
          ? Math.round(estRaw)
          : null;

      if (isDemoMode) {
        const next: HouseholdNeed = {
          id: `need-${Date.now()}`,
          household_id: household.id,
          added_by: profile.id,
          title: cleanTitle,
          quantity: cleanQty,
          estimated_amount: safeEst,
          actual_amount: null,
          paid_mode: "all",
          paid_by: null,
          settled_by: [],
          pool_amount_used: 0,
          category,
          is_bought: false,
          bought_at: null,
          created_at: new Date().toISOString(),
          adder: profile,
        };
        setNeeds((prev) => [next, ...prev]);
        return;
      }

      if (!supabase) return;
      const queueNeedLocally = () => {
        const offlineId = `offline-need-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const nowIso = new Date().toISOString();
        const nextQueue = enqueueOfflineItem({
          id: offlineId,
          householdId: household.id,
          kind: "add_need",
          createdAt: nowIso,
          payload: {
            title: cleanTitle,
            category,
            quantity: cleanQty,
            estimatedAmount: safeEst,
          },
        });
        setPendingSyncCount(nextQueue.length);
        const optimistic: HouseholdNeed = {
          id: offlineId,
          household_id: household.id,
          added_by: profile.id,
          title: cleanTitle,
          quantity: cleanQty,
          estimated_amount: safeEst,
          actual_amount: null,
          paid_mode: "all",
          paid_by: null,
          settled_by: [],
          pool_amount_used: 0,
          category,
          is_bought: false,
          bought_at: null,
          created_at: nowIso,
          adder: profile,
        };
        setNeeds((prev) => [optimistic, ...prev]);
      };

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        queueNeedLocally();
        return;
      }

      try {
        let { data: inserted, error: err } = await supabase
          .from("household_needs")
          .insert({
            household_id: household.id,
            added_by: profile.id,
            title: cleanTitle,
            quantity: cleanQty,
            estimated_amount: safeEst,
            category,
          })
          .select("id")
          .single();
        if (err && !isLikelyNetworkError(err)) {
          const fallbackCategory = category === "wifi_internet" ? "security_internet" : category;
          const retry = await supabase
            .from("household_needs")
            .insert({
              household_id: household.id,
              added_by: profile.id,
              title: cleanTitle,
              category: fallbackCategory,
            })
            .select("id")
            .single();
          inserted = retry.data;
          err = retry.error;
        }
        if (err) {
          if (isLikelyNetworkError(err)) {
            queueNeedLocally();
            return;
          }
          setError(err.message);
          throw err;
        }
        if (inserted?.id && (cleanQty || safeEst)) {
          try {
            const raw = localStorage.getItem("keeper_need_meta_v1");
            const map = raw ? (JSON.parse(raw) as Record<string, Record<string, unknown>>) : {};
            map[String(inserted.id)] = {
              quantity: cleanQty,
              estimated_amount: safeEst,
            };
            localStorage.setItem("keeper_need_meta_v1", JSON.stringify(map));
          } catch {
            // Ignore storage error
          }
        }
        await fetchHouseholdBundle(profile.id);
      } catch (e) {
        if (isLikelyNetworkError(e)) {
          queueNeedLocally();
          return;
        }
        throw e;
      }
    },
    [fetchHouseholdBundle, household, isDemoMode, profile],
  );

  const markNeedBought = useCallback(
    async (
      id: string,
      options: {
        actualAmount?: number | null;
        paidMode?: "all" | "single";
        paidBy?: string | null;
        poolAmountUsed?: number;
        boughtDateISO?: string | null;
      },
    ) => {
      setError(null);
      if (!household || !profile) return;
      const existing = needs.find((n) => n.id === id);
      if (!existing) return;

      const rawAct = options.actualAmount ?? existing.actual_amount ?? existing.estimated_amount ?? null;
      const safeAct =
        typeof rawAct === "number" && Number.isFinite(rawAct) && rawAct > 0
          ? Math.round(rawAct)
          : null;
      const safePool = Math.max(
        0,
        Math.min(safeAct ?? 0, Math.round(options.poolAmountUsed ?? 0)),
      );
      const safeMode: "all" | "single" = options.paidMode === "single" ? "single" : "all";
      const safePaidBy = safeMode === "single" ? options.paidBy || profile.id : null;
      const todayISO = toISODate(new Date());
      const safeBoughtDateISO =
        options.boughtDateISO && /^\d{4}-\d{2}-\d{2}$/.test(options.boughtDateISO)
          ? options.boughtDateISO
          : todayISO;
      const boughtAt =
        safeBoughtDateISO === todayISO
          ? new Date().toISOString()
          : `${safeBoughtDateISO}T12:00:00.000Z`;
      const prevPool = existing.is_bought ? (existing.pool_amount_used ?? 0) : 0;
      const poolDelta = Math.max(0, safePool - prevPool);
      const resetSettled =
        !existing.is_bought ||
        existing.paid_mode !== safeMode ||
        existing.paid_by !== safePaidBy ||
        existing.actual_amount !== safeAct ||
        existing.pool_amount_used !== safePool;
      const nextSettled = resetSettled ? [] : existing.settled_by ?? [];

      if (isDemoMode) {
        setNeeds((prev) =>
          prev
            .map((n) =>
              n.id === id
                ? {
                    ...n,
                    is_bought: true,
                    bought_at: boughtAt,
                    actual_amount: safeAct,
                    paid_mode: safeMode,
                    paid_by: safePaidBy,
                    settled_by: nextSettled,
                    pool_amount_used: safePool,
                  }
                : n,
            )
            .sort((a, b) => Number(a.is_bought) - Number(b.is_bought)),
        );
        if (poolDelta > 0) {
          await addTransaction({
            type: "expense",
            amount: poolDelta,
            category: existing.category,
            description: `${existing.title}${existing.quantity ? ` (${existing.quantity})` : ""} (from pool)`.slice(0, 200),
            transaction_date: safeBoughtDateISO,
          });
        }
        return;
      }

      if (!supabase) return;
      markLocalWrite(id);
      let { error: err } = await supabase
        .from("household_needs")
        .update({
          is_bought: true,
          bought_at: boughtAt,
          actual_amount: safeAct,
          paid_mode: safeMode,
          paid_by: safePaidBy,
          settled_by: nextSettled,
          pool_amount_used: safePool,
        })
        .eq("id", id);

      if (err) {
        const retry = await supabase
          .from("household_needs")
          .update({ is_bought: true, bought_at: boughtAt })
          .eq("id", id);
        err = retry.error;
      }
      if (err) {
        setError(err.message);
        throw err;
      }

      try {
        const raw = localStorage.getItem("keeper_need_meta_v1");
        const map = raw ? (JSON.parse(raw) as Record<string, Record<string, unknown>>) : {};
        map[id] = {
          ...(map[id] ?? {}),
          quantity: existing.quantity ?? null,
          estimated_amount: existing.estimated_amount ?? null,
          actual_amount: safeAct,
          paid_mode: safeMode,
          paid_by: safePaidBy,
          settled_by: nextSettled,
          pool_amount_used: safePool,
        };
        localStorage.setItem("keeper_need_meta_v1", JSON.stringify(map));
      } catch {
        // Ignore storage error
      }

      if (poolDelta > 0) {
        await addTransaction({
          type: "expense",
          amount: poolDelta,
          category: existing.category,
          description: `${existing.title}${existing.quantity ? ` (${existing.quantity})` : ""} (from pool)`.slice(0, 200),
          transaction_date: safeBoughtDateISO,
        });
      } else {
        await fetchHouseholdBundle(profile.id);
      }
    },
    [addTransaction, fetchHouseholdBundle, household, isDemoMode, markLocalWrite, needs, profile],
  );

  const toggleNeedMemberSettled = useCallback(
    async (needId: string, memberUserId: string) => {
      setError(null);
      const target = needs.find((n) => n.id === needId);
      if (!target) return;
      if (!isDemoMode && profile && !canConfirmPayback(target.paid_by, profile.id)) {
        setError("Only the roommate who paid for this item can confirm payback.");
        return;
      }
      const current = target.settled_by ?? [];
      const nextSettled = current.includes(memberUserId)
        ? current.filter((uid) => uid !== memberUserId)
        : [...current, memberUserId];

      setNeeds((prev) =>
        prev.map((n) => (n.id === needId ? { ...n, settled_by: nextSettled } : n)),
      );

      try {
        const raw = localStorage.getItem("keeper_need_meta_v1");
        const map = raw ? (JSON.parse(raw) as Record<string, Record<string, unknown>>) : {};
        map[needId] = {
          ...(map[needId] ?? {}),
          quantity: target.quantity ?? null,
          estimated_amount: target.estimated_amount ?? null,
          actual_amount: target.actual_amount ?? null,
          paid_mode: target.paid_mode ?? "all",
          paid_by: target.paid_by ?? null,
          settled_by: nextSettled,
          pool_amount_used: target.pool_amount_used ?? 0,
        };
        localStorage.setItem("keeper_need_meta_v1", JSON.stringify(map));
      } catch {
        // Ignore storage error
      }

      if (isDemoMode || !supabase || !profile) return;
      const { error } = await supabase
        .from("household_needs")
        .update({ settled_by: nextSettled })
        .eq("id", needId);
      if (error) {
        setError(error.message);
        throw error;
      }
    },
    [isDemoMode, needs, profile],
  );

  const toggleNeed = useCallback(
    async (id: string, isBought: boolean) => {
      setError(null);
      const boughtAt = isBought ? new Date().toISOString() : null;
      if (isDemoMode) {
        setNeeds((prev) =>
          prev
            .map((n) => (n.id === id ? { ...n, is_bought: isBought, bought_at: boughtAt } : n))
            .sort((a, b) => Number(a.is_bought) - Number(b.is_bought)),
        );
        return;
      }
      if (!supabase || !profile) return;
      markLocalWrite(id);
      const { error: err } = await supabase
        .from("household_needs")
        .update({ is_bought: isBought, bought_at: boughtAt })
        .eq("id", id);
      if (err) {
        setError(err.message);
        throw err;
      }
      await fetchHouseholdBundle(profile.id);
    },
    [fetchHouseholdBundle, isDemoMode, markLocalWrite, profile],
  );

  const deleteNeed = useCallback(
    async (id: string) => {
      setError(null);
      const existingNeed = needs.find((n) => n.id === id) ?? null;
      if (isDemoMode) {
        setNeeds((prev) => prev.filter((n) => n.id !== id));
        if (existingNeed) {
          void recordActivityLog(
            "delete_need",
            "need",
            `Removed need: ${existingNeed.title}`,
          );
        }
        return;
      }
      if (!supabase || !profile) return;
      if (existingNeed) {
        const finalAmt = existingNeed.actual_amount ?? existingNeed.estimated_amount ?? 0;
        const poolUsed = Math.max(0, Math.min(finalAmt, existingNeed.pool_amount_used ?? 0));
        const isAdmin =
          members.find((m) => m.user_id === profile.id)?.role === "admin";
        const perm = getDebtItemDeletePermission({
          isActiveSinglePayerDebt:
            existingNeed.is_bought &&
            existingNeed.paid_mode === "single" &&
            finalAmt - poolUsed > 0,
          paidBy: existingNeed.paid_by,
          settledBy: existingNeed.settled_by,
          memberIds: members.map((m) => m.user_id),
          currentUserId: profile.id,
          isAdmin,
        });
        if (!perm.allowed) {
          const msg = "Only the roommate who paid (or a house admin) can remove this item.";
          setError(msg);
          throw new Error(msg);
        }
      }
      const { error: err } = await supabase.from("household_needs").delete().eq("id", id);
      if (err) {
        setError(err.message);
        throw err;
      }
      if (existingNeed) {
        void recordActivityLog(
          "delete_need",
          "need",
          existingNeed.is_bought
            ? `Removed bought item: ${existingNeed.title}`
            : `Removed need: ${existingNeed.title}`,
        );
      }
      await fetchHouseholdBundle(profile.id);
    },
    [fetchHouseholdBundle, isDemoMode, members, needs, profile, recordActivityLog],
  );

  const recordBillPaymentHistory = useCallback(
    async (entry: Omit<BillPaymentRecord, "id" | "created_at">) => {
      const localRecord: BillPaymentRecord = {
        ...entry,
        id: `bp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        created_at: new Date().toISOString(),
      };
      setBillPayments((prev) => [localRecord, ...prev]);
      try {
        const raw = localStorage.getItem("keeper_bill_payments_v1");
        const list = raw ? (JSON.parse(raw) as BillPaymentRecord[]) : [];
        localStorage.setItem(
          "keeper_bill_payments_v1",
          JSON.stringify([localRecord, ...list].slice(0, 200)),
        );
      } catch {
        // Ignore storage error
      }
      if (isDemoMode || !supabase) return;
      await supabase.from("bill_payments").insert({
        household_id: entry.household_id,
        bill_id: entry.bill_id,
        bill_title: entry.bill_title,
        amount: entry.amount,
        pool_amount_used: entry.pool_amount_used,
        paid_date: entry.paid_date,
        paid_mode: entry.paid_mode,
        paid_by: entry.paid_by,
        recorded_by: entry.recorded_by,
      });
    },
    [isDemoMode],
  );

  const addBill = useCallback(
    async (
      title: string,
      amount: number,
      category: ExpenseCategoryId,
      dueDay: number,
      intervalMonths = 1,
      paidDateISO: string | null = null,
      paidMode: "all" | "single" = "all",
      paidBy: string | null = null,
      poolAmountUsed = 0,
    ) => {
      setError(null);
      if (!household || !profile) return;
      const cleanTitle = title.trim().slice(0, 80);
      const safeAmount = Math.max(1, Math.round(amount));
      const dateDay =
        paidDateISO && /^\d{4}-\d{2}-\d{2}$/.test(paidDateISO)
          ? Number(paidDateISO.slice(8, 10))
          : dueDay;
      const safeDay = Math.min(31, Math.max(1, Math.round(dateDay || dueDay || 1)));
      const safeInterval = Math.min(60, Math.max(1, Math.round(intervalMonths || 1)));
      const paidMonthKey =
        paidDateISO && /^\d{4}-\d{2}/.test(paidDateISO) ? paidDateISO.slice(0, 7) : null;
      const safeMode: "all" | "single" = paidMode === "single" ? "single" : "all";
      const safePaidBy = safeMode === "single" ? paidBy || profile.id : null;
      const safePool = paidMonthKey
        ? Math.max(0, Math.min(safeAmount, Math.round(poolAmountUsed || 0)))
        : 0;
      if (!cleanTitle) return;

      if (isDemoMode) {
        const demoId = `bill-${Date.now()}`;
        const next: RecurringBill = {
          id: demoId,
          household_id: household.id,
          created_by: profile.id,
          title: cleanTitle,
          amount: safeAmount,
          category,
          due_day: safeDay,
          interval_months: safeInterval,
          last_paid_month: paidMonthKey,
          paid_mode: safeMode,
          paid_by: safePaidBy,
          settled_by: [],
          pool_amount_used: safePool,
          created_at: new Date().toISOString(),
        };
        setBills((prev) => [...prev, next].sort((a, b) => a.due_day - b.due_day));
        if (paidDateISO && paidMonthKey) {
          await recordBillPaymentHistory({
            household_id: household.id,
            bill_id: demoId,
            bill_title: cleanTitle,
            amount: safeAmount,
            pool_amount_used: safePool,
            paid_date: paidDateISO,
            paid_mode: safeMode,
            paid_by: safePaidBy,
            recorded_by: profile.id,
          });
        }
        if (safePool > 0 && paidDateISO) {
          await addTransaction({
            type: "expense",
            amount: safePool,
            category,
            description: `${cleanTitle} (from pool)`.slice(0, 200),
            transaction_date: paidDateISO,
          });
        }
        return;
      }

      if (!supabase) return;
      let { data: inserted, error: err } = await supabase
        .from("recurring_bills")
        .insert({
          household_id: household.id,
          created_by: profile.id,
          title: cleanTitle,
          amount: safeAmount,
          category,
          due_day: safeDay,
          interval_months: safeInterval,
          last_paid_month: paidMonthKey,
          paid_mode: safeMode,
          paid_by: safePaidBy,
          settled_by: [],
          pool_amount_used: safePool,
        })
        .select("id")
        .single();

      // Fallback if DB has not applied latest migrations yet
      if (err) {
        const fallbackCategory = category === "wifi_internet" ? "security_internet" : category;
        const retry = await supabase
          .from("recurring_bills")
          .insert({
            household_id: household.id,
            created_by: profile.id,
            title: cleanTitle,
            amount: safeAmount,
            category: fallbackCategory,
            due_day: safeDay,
            last_paid_month: paidMonthKey,
          })
          .select("id")
          .single();
        inserted = retry.data;
        err = retry.error;
      }

      if (err) {
        setError(err.message);
        throw err;
      }

      if (inserted?.id) {
        const billId = String(inserted.id);
        try {
          if (safeInterval > 1) {
            const rawMap = localStorage.getItem("keeper_bill_intervals_v1");
            const map = rawMap ? (JSON.parse(rawMap) as Record<string, number>) : {};
            map[billId] = safeInterval;
            localStorage.setItem("keeper_bill_intervals_v1", JSON.stringify(map));
          }
          const rawMeta = localStorage.getItem("keeper_bill_meta_v1");
          const metaMap = rawMeta
            ? (JSON.parse(rawMeta) as Record<
                string,
                {
                  paid_mode?: "all" | "single";
                  paid_by?: string | null;
                  settled_by?: string[];
                  pool_amount_used?: number;
                }
              >)
            : {};
          metaMap[billId] = {
            paid_mode: safeMode,
            paid_by: safePaidBy,
            settled_by: [],
            pool_amount_used: safePool,
          };
          localStorage.setItem("keeper_bill_meta_v1", JSON.stringify(metaMap));
        } catch {
          // Ignore storage error
        }
      }

      if (inserted?.id && paidDateISO && paidMonthKey) {
        await recordBillPaymentHistory({
          household_id: household.id,
          bill_id: String(inserted.id),
          bill_title: cleanTitle,
          amount: safeAmount,
          pool_amount_used: safePool,
          paid_date: paidDateISO,
          paid_mode: safeMode,
          paid_by: safePaidBy,
          recorded_by: profile.id,
        });
      }

      if (safePool > 0 && paidDateISO) {
        await addTransaction({
          type: "expense",
          amount: safePool,
          category,
          description: `${cleanTitle} (from pool)`.slice(0, 200),
          transaction_date: paidDateISO,
        });
      } else {
        await fetchHouseholdBundle(profile.id);
      }
    },
    [addTransaction, fetchHouseholdBundle, household, isDemoMode, profile, recordBillPaymentHistory],
  );

  const markBillPaid = useCallback(
    async (
      id: string,
      paidDateOrMonthKey = getMonthKey(),
      paidMode?: "all" | "single",
      paidBy?: string | null,
      poolAmountUsed = 0,
    ) => {
      setError(null);
      const monthKey = paidDateOrMonthKey.slice(0, 7);
      const parsedDay =
        paidDateOrMonthKey.length >= 10 ? Number(paidDateOrMonthKey.slice(8, 10)) : null;
      const nextDueDay =
        parsedDay && Number.isFinite(parsedDay) && parsedDay >= 1 && parsedDay <= 31
          ? parsedDay
          : null;
      const existing = bills.find((b) => b.id === id);
      const safeMode: "all" | "single" = paidMode ?? existing?.paid_mode ?? "all";
      const safePaidBy =
        safeMode === "single" ? paidBy ?? existing?.paid_by ?? profile?.id ?? null : null;
      const billAmount = existing?.amount ?? 0;
      const safePool = Math.max(0, Math.min(billAmount, Math.round(poolAmountUsed || 0)));
      const prevPool =
        existing && existing.last_paid_month === monthKey ? (existing.pool_amount_used ?? 0) : 0;
      const poolDelta = Math.max(0, safePool - prevPool);
      const txDateISO =
        paidDateOrMonthKey.length >= 10 ? paidDateOrMonthKey.slice(0, 10) : toISODate(new Date());
      const resetSettled =
        existing &&
        (existing.last_paid_month !== monthKey ||
          existing.paid_mode !== safeMode ||
          existing.paid_by !== safePaidBy ||
          existing.pool_amount_used !== safePool);
      const nextSettled = resetSettled ? [] : existing?.settled_by ?? [];

      if (isDemoMode) {
        setBills((prev) =>
          prev.map((b) =>
            b.id === id
              ? {
                  ...b,
                  last_paid_month: monthKey,
                  due_day: nextDueDay ?? b.due_day,
                  paid_mode: safeMode,
                  paid_by: safePaidBy,
                  settled_by: nextSettled,
                  pool_amount_used: safePool,
                }
              : b,
          ),
        );
        if (poolDelta > 0 && existing) {
          await addTransaction({
            type: "expense",
            amount: poolDelta,
            category: existing.category,
            description: `${existing.title} (from pool)`.slice(0, 200),
            transaction_date: txDateISO,
          });
        }
        return;
      }
      if (!supabase || !profile) return;
      markLocalWrite(id);
      const fullPayload: Record<string, unknown> = {
        last_paid_month: monthKey,
        paid_mode: safeMode,
        paid_by: safePaidBy,
        settled_by: nextSettled,
        pool_amount_used: safePool,
      };
      if (nextDueDay !== null) fullPayload.due_day = nextDueDay;

      let { error: err } = await supabase
        .from("recurring_bills")
        .update(fullPayload)
        .eq("id", id);

      if (err) {
        const basePayload: { last_paid_month: string; due_day?: number } = {
          last_paid_month: monthKey,
        };
        if (nextDueDay !== null) basePayload.due_day = nextDueDay;
        const retry = await supabase
          .from("recurring_bills")
          .update(basePayload)
          .eq("id", id);
        err = retry.error;
      }

      if (err) {
        setError(err.message);
        throw err;
      }

      try {
        const rawMeta = localStorage.getItem("keeper_bill_meta_v1");
        const metaMap = rawMeta
          ? (JSON.parse(rawMeta) as Record<
              string,
              {
                paid_mode?: "all" | "single";
                paid_by?: string | null;
                settled_by?: string[];
                pool_amount_used?: number;
              }
            >)
          : {};
        metaMap[id] = {
          paid_mode: safeMode,
          paid_by: safePaidBy,
          settled_by: nextSettled,
          pool_amount_used: safePool,
        };
        localStorage.setItem("keeper_bill_meta_v1", JSON.stringify(metaMap));
      } catch {
        // Ignore storage error
      }

      if (existing && household && profile && existing.last_paid_month !== monthKey) {
        await recordBillPaymentHistory({
          household_id: household.id,
          bill_id: existing.id,
          bill_title: existing.title,
          amount: existing.amount,
          pool_amount_used: safePool,
          paid_date: txDateISO,
          paid_mode: safeMode,
          paid_by: safePaidBy,
          recorded_by: profile.id,
        });
      }

      if (poolDelta > 0 && existing) {
        await addTransaction({
          type: "expense",
          amount: poolDelta,
          category: existing.category,
          description: `${existing.title} (from pool)`.slice(0, 200),
          transaction_date: txDateISO,
        });
      } else {
        await fetchHouseholdBundle(profile.id);
      }
    },
    [addTransaction, bills, fetchHouseholdBundle, household, isDemoMode, profile, recordBillPaymentHistory],
  );

  const toggleBillMemberSettled = useCallback(
    async (billId: string, memberUserId: string) => {
      setError(null);
      const target = bills.find((b) => b.id === billId);
      if (!target) return;
      if (!isDemoMode && profile && !canConfirmPayback(target.paid_by, profile.id)) {
        setError("Only the roommate who paid this bill can confirm payback.");
        return;
      }
      const current = target.settled_by ?? [];
      const nextSettled = current.includes(memberUserId)
        ? current.filter((uid) => uid !== memberUserId)
        : [...current, memberUserId];

      setBills((prev) =>
        prev.map((b) => (b.id === billId ? { ...b, settled_by: nextSettled } : b)),
      );

      try {
        const rawMeta = localStorage.getItem("keeper_bill_meta_v1");
        const metaMap = rawMeta
          ? (JSON.parse(rawMeta) as Record<
              string,
              {
                paid_mode?: "all" | "single";
                paid_by?: string | null;
                settled_by?: string[];
                pool_amount_used?: number;
              }
            >)
          : {};
        metaMap[billId] = {
          paid_mode: target.paid_mode ?? "all",
          paid_by: target.paid_by ?? null,
          settled_by: nextSettled,
          pool_amount_used: target.pool_amount_used ?? 0,
        };
        localStorage.setItem("keeper_bill_meta_v1", JSON.stringify(metaMap));
      } catch {
        // Ignore storage error
      }

      if (isDemoMode || !supabase || !profile) return;
      const { error } = await supabase
        .from("recurring_bills")
        .update({ settled_by: nextSettled })
        .eq("id", billId);
      if (error) {
        setError(error.message);
        throw error;
      }
    },
    [bills, isDemoMode, profile],
  );

  const settlePairwiseDebts = useCallback(
    async (fromUserId: string, toUserId: string, billIds: string[], needIds: string[]) => {
      if (!isDemoMode && profile && toUserId !== profile.id) {
        setError("Only the roommate who is owed money can confirm settlement.");
        throw new Error("Only the roommate who is owed money can confirm settlement.");
      }
      for (const billId of billIds) {
        const b = bills.find((x) => x.id === billId);
        if (
          b?.paid_mode === "single" &&
          b.paid_by === toUserId &&
          !(b.settled_by ?? []).includes(fromUserId)
        ) await toggleBillMemberSettled(billId, fromUserId);
      }
      for (const needId of needIds) {
        const n = needs.find((x) => x.id === needId);
        if (
          n?.paid_mode === "single" &&
          n.paid_by === toUserId &&
          !(n.settled_by ?? []).includes(fromUserId)
        ) await toggleNeedMemberSettled(needId, fromUserId);
      }
      const nowIso = new Date().toISOString();
      if (!isDemoMode && supabase && household) {
        if (billIds.length > 0) {
          const { error } = await supabase
            .from("debt_payments")
            .update({ settled_at: nowIso })
            .eq("household_id", household.id)
            .eq("from_user_id", fromUserId)
            .eq("to_user_id", toUserId)
            .is("settled_at", null)
            .in("bill_id", billIds);
          if (error) {
            setError(error.message);
            throw error;
          }
        }
        if (needIds.length > 0) {
          const { error } = await supabase
            .from("debt_payments")
            .update({ settled_at: nowIso })
            .eq("household_id", household.id)
            .eq("from_user_id", fromUserId)
            .eq("to_user_id", toUserId)
            .is("settled_at", null)
            .in("need_id", needIds);
          if (error) {
            setError(error.message);
            throw error;
          }
        }
      }
      setDebtPayments((prev) =>
        prev.map((payment) =>
          !payment.settled_at &&
          payment.from_user_id === fromUserId &&
          payment.to_user_id === toUserId &&
          ((payment.bill_id && billIds.includes(payment.bill_id)) ||
            (payment.need_id && needIds.includes(payment.need_id)))
            ? { ...payment, settled_at: nowIso }
            : payment,
        ),
      );
    },
    [bills, household, isDemoMode, needs, profile, toggleBillMemberSettled, toggleNeedMemberSettled],
  );

  const recordDebtPayment = useCallback(
    async ({
      fromUserId,
      toUserId,
      amount,
      billIds,
      needIds,
      billId,
      needId,
      note,
    }: {
      fromUserId: string;
      toUserId: string;
      amount: number;
      billIds: string[];
      needIds: string[];
      billId?: string;
      needId?: string;
      note?: string;
    }): Promise<{ fullySettled: boolean; remainingAfter: number }> => {
      setError(null);
      if (!isDemoMode && profile && toUserId !== profile.id) {
        const msg = "Only the roommate who is owed money can confirm payback.";
        setError(msg);
        throw new Error(msg);
      }
      const rounded = Math.round(amount);
      if (
        fromUserId === toUserId ||
        !Number.isFinite(rounded) ||
        rounded <= 0 ||
        Boolean(billId && needId)
      ) {
        const msg =
          Number.isFinite(rounded) && rounded > 0 && fromUserId !== toUserId
            ? "Choose exactly one bill or need for this payment."
            : "Enter a valid payment amount greater than zero.";
        setError(msg);
        throw new Error(msg);
      }

      const nowIso = new Date().toISOString();
      const debtorName =
        members.find((member) => member.user_id === fromUserId)?.profile.full_name.split(" ")[0] ??
        "Roommate";
      const cleanNote = note?.trim() || null;

      const memberCount = Math.max(1, members.length);
      const getBillTarget = (id: string): DebtPaymentTarget | null => {
        const bill = bills.find((item) => item.id === id);
        if (
          !bill ||
          bill.paid_mode !== "single" ||
          bill.paid_by !== toUserId ||
          !bill.last_paid_month
        ) {
          return null;
        }
        const remainder = Math.max(
          0,
          bill.amount - Math.max(0, Math.min(bill.amount, bill.pool_amount_used ?? 0)),
        );
        const share = Math.round(remainder / memberCount);
        if (share <= 0 || (bill.settled_by ?? []).includes(fromUserId)) return null;
        return {
          billId: bill.id,
          sourceDate: `${bill.last_paid_month}-01`,
          fromUserId,
          toUserId,
          grossAmount: share,
          sortDate: `${bill.last_paid_month}-01`,
        };
      };
      const getNeedTarget = (id: string): DebtPaymentTarget | null => {
        const need = needs.find((item) => item.id === id);
        if (
          !need ||
          !need.is_bought ||
          need.paid_mode !== "single" ||
          need.paid_by !== toUserId
        ) {
          return null;
        }
        const finalAmount = need.actual_amount ?? need.estimated_amount ?? 0;
        const remainder = Math.max(
          0,
          finalAmount - Math.max(0, Math.min(finalAmount, need.pool_amount_used ?? 0)),
        );
        const share = Math.round(remainder / memberCount);
        if (share <= 0 || (need.settled_by ?? []).includes(fromUserId)) return null;
        return {
          needId: need.id,
          sourceDate: (need.bought_at || need.created_at).slice(0, 10),
          fromUserId,
          toUserId,
          grossAmount: share,
          sortDate: need.bought_at || need.created_at,
        };
      };

      const exactItemPayment = Boolean(billId || needId);
      const targets: DebtPaymentTarget[] = [];
      if (exactItemPayment) {
        const target = billId ? getBillTarget(billId) : getNeedTarget(needId!);
        if (target) targets.push(target);
      } else {
        for (const id of billIds) {
          const target = getBillTarget(id);
          if (target) targets.push(target);
        }
        for (const id of needIds) {
          const target = getNeedTarget(id);
          if (target) targets.push(target);
        }
      }

      const targetStatus = (target: DebtPaymentTarget) =>
        getDebtItemPaymentStatus(
          target.billId ? "bill" : "need",
          target.billId ?? target.needId!,
          fromUserId,
          toUserId,
          target.grossAmount,
          debtPayments,
          target.sourceDate,
        );
      const outstanding = exactItemPayment
        ? (targets[0] ? targetStatus(targets[0]).remaining : 0)
        : (computeWhoOwesWhom(members, bills, needs, debtPayments).find(
            (settlement) =>
              settlement.from.user_id === fromUserId && settlement.to.user_id === toUserId,
          )?.amount ?? 0);

      if (outstanding <= 0 || rounded > outstanding) {
        const msg =
          outstanding <= 0
            ? "No outstanding balance remains for this payment."
            : `Payment cannot exceed the remaining balance of ${formatTZS(outstanding)}.`;
        setError(msg);
        throw new Error(msg);
      }

      const allocations = allocateDebtPayment(rounded, targets, debtPayments);
      if (!allocations) {
        const msg = "Could not allocate this payment to the selected outstanding debts.";
        setError(msg);
        throw new Error(msg);
      }
      const remainingAfter = outstanding - rounded;
      const fullySettled = remainingAfter === 0;
      const completedBillIds: string[] = [];
      const completedNeedIds: string[] = [];
      for (const allocation of allocations) {
        const target = targets.find(
          (item) => item.billId === allocation.billId && item.needId === allocation.needId,
        );
        if (!target || allocation.amount < targetStatus(target).remaining) continue;
        if (allocation.billId) completedBillIds.push(allocation.billId);
        if (allocation.needId) completedNeedIds.push(allocation.needId);
      }

      const payloads = allocations.map((allocation) => ({
        household_id: household?.id ?? "demo-house",
        from_user_id: fromUserId,
        to_user_id: toUserId,
        amount: allocation.amount,
        bill_id: allocation.billId ?? null,
        need_id: allocation.needId ?? null,
        source_date: allocation.sourceDate,
        note: cleanNote,
        recorded_by: profile?.id ?? toUserId,
        settled_at: null,
      }));

      if (isDemoMode) {
        if (completedBillIds.length > 0 || completedNeedIds.length > 0) {
          await settlePairwiseDebts(fromUserId, toUserId, completedBillIds, completedNeedIds);
        }
        const localPayments: DebtPayment[] = allocations.map((allocation, index) => ({
          id: `demo-dp-${Date.now()}-${index}`,
          ...payloads[index],
          household_id: household?.id ?? "demo-house",
          amount: allocation.amount,
          bill_id: allocation.billId ?? null,
          need_id: allocation.needId ?? null,
          recorded_by: profile?.id ?? toUserId,
          settled_at:
            (allocation.billId && completedBillIds.includes(allocation.billId)) ||
            (allocation.needId && completedNeedIds.includes(allocation.needId))
              ? nowIso
              : null,
          created_at: nowIso,
        }));
        setDebtPayments((prev) => [...localPayments, ...prev]);
        void recordActivityLog(
          "record_debt_payment",
          "settlement",
          fullySettled
            ? `Confirmed final ${formatTZS(rounded)} payback from ${debtorName}`
            : `Confirmed ${formatTZS(rounded)} partial payback from ${debtorName} (${formatTZS(remainingAfter)} left)`,
        );
        return { fullySettled, remainingAfter };
      }

      if (!supabase || !household || !profile) {
        const msg = "Could not record the payment because the household is unavailable.";
        setError(msg);
        throw new Error(msg);
      }

      const { data: inserted, error: insertErr } = await supabase
        .from("debt_payments")
        .insert(
          payloads.map((payload) => ({
            ...payload,
            household_id: household.id,
            recorded_by: profile.id,
          })),
        )
        .select("*");

      if (insertErr) {
        setError(insertErr.message);
        throw insertErr;
      }

      const savedPayments: DebtPayment[] = inserted.map((row: Record<string, unknown>) => ({
        id: String(row.id),
        household_id: String(row.household_id),
        from_user_id: String(row.from_user_id),
        to_user_id: String(row.to_user_id),
        amount: Number(row.amount),
        bill_id: row.bill_id ? String(row.bill_id) : null,
        need_id: row.need_id ? String(row.need_id) : null,
        source_date: row.source_date ? String(row.source_date) : null,
        note: row.note ? String(row.note) : null,
        recorded_by: String(row.recorded_by),
        settled_at: row.settled_at ? String(row.settled_at) : null,
        created_at: String(row.created_at),
      }));
      savedPayments.forEach((payment) => markLocalWrite(payment.id));

      if (completedBillIds.length > 0 || completedNeedIds.length > 0) {
        await settlePairwiseDebts(fromUserId, toUserId, completedBillIds, completedNeedIds);
      }

      const completedBills = new Set(completedBillIds);
      const completedNeeds = new Set(completedNeedIds);
      const settledPayments = savedPayments.map((payment) =>
        (payment.bill_id && completedBills.has(payment.bill_id)) ||
        (payment.need_id && completedNeeds.has(payment.need_id))
          ? { ...payment, settled_at: nowIso }
          : payment,
      );
      setDebtPayments((prev) => [...settledPayments, ...prev]);
      void recordActivityLog(
        "record_debt_payment",
        "settlement",
        fullySettled
          ? `Confirmed final ${formatTZS(rounded)} payback from ${debtorName}`
          : `Confirmed ${formatTZS(rounded)} partial payback from ${debtorName} (${formatTZS(remainingAfter)} left)`,
        { from_user_id: fromUserId, to_user_id: toUserId, amount: rounded, remaining_after: remainingAfter },
      );
      return { fullySettled, remainingAfter };
    },
    [
      bills,
      debtPayments,
      household,
      isDemoMode,
      markLocalWrite,
      members,
      needs,
      profile,
      recordActivityLog,
      settlePairwiseDebts,
    ],
  );

  const requestHouseholdLoan = useCallback(
    async ({
      source,
      lenderUserId,
      amount,
      purpose,
    }: {
      source: "pool" | "member";
      lenderUserId: string | null;
      amount: number;
      purpose: string;
    }) => {
      setError(null);
      const rounded = Math.round(amount);
      const cleanPurpose = purpose.trim();
      if (!profile || !household || !Number.isFinite(rounded) || rounded <= 0 ||
        cleanPurpose.length === 0 || cleanPurpose.length > 200 ||
        (source === "member" && (!lenderUserId || lenderUserId === profile.id)) ||
        (source === "pool" && lenderUserId !== null)) {
        const message = "Enter a valid loan amount, purpose, and lender.";
        setError(message);
        throw new Error(message);
      }

      const createdAt = new Date().toISOString();
      if (isDemoMode) {
        const id = `demo-loan-${Date.now()}`;
        setHouseholdLoans((previous) => [
          {
            id,
            household_id: household.id,
            source,
            borrower_user_id: profile.id,
            lender_user_id: lenderUserId,
            amount: rounded,
            purpose: cleanPurpose,
            status: "pending",
            decided_by: null,
            created_at: createdAt,
            updated_at: createdAt,
          },
          ...previous,
        ]);
        return;
      }
      if (!supabase) {
        const message = "Could not request money because the service is unavailable.";
        setError(message);
        throw new Error(message);
      }
      const { error: rpcError } = await supabase.rpc("request_household_loan", {
        p_household_id: household.id,
        p_source: source,
        p_lender_user_id: lenderUserId,
        p_amount: rounded,
        p_purpose: cleanPurpose,
      });
      if (rpcError) {
        setError(rpcError.message);
        throw rpcError;
      }
      await fetchHouseholdBundle(profile.id);
    },
    [fetchHouseholdBundle, household, isDemoMode, profile],
  );

  const decideHouseholdLoan = useCallback(
    async (loanId: string, approve: boolean) => {
      setError(null);
      if (!profile || !household) {
        const message = "Could not update the loan because the household is unavailable.";
        setError(message);
        throw new Error(message);
      }
      if (isDemoMode) {
        const loan = householdLoans.find((item) => item.id === loanId);
        if (!loan || loan.status !== "pending") {
          throw new Error("This loan request is no longer pending.");
        }
        if (loan.source === "pool") {
          const isAdmin = members.some(
            (member) => member.user_id === profile.id && member.role === "admin",
          );
          if (!isAdmin) throw new Error("Only a household admin can decide a pool loan.");
          const available =
            computeAllTimeBalance(transactions) +
            computePoolLoanCashAdjustment(householdLoans, householdLoanRepayments);
          if (approve && available < loan.amount) {
            throw new Error("The household pool does not have enough available cash.");
          }
        } else if (loan.lender_user_id !== profile.id) {
          throw new Error("Only the requested lender can decide this loan.");
        }
        const updatedAt = new Date().toISOString();
        setHouseholdLoans((previous) =>
          previous.map((item) =>
            item.id === loanId
              ? {
                  ...item,
                  status: approve ? "active" : "rejected",
                  decided_by: profile.id,
                  updated_at: updatedAt,
                }
              : item,
          ),
        );
        return;
      }
      if (!supabase) {
        const message = "Could not update the loan because the service is unavailable.";
        setError(message);
        throw new Error(message);
      }
      const { error: rpcError } = await supabase.rpc("decide_household_loan", {
        p_loan_id: loanId,
        p_approve: approve,
      });
      if (rpcError) {
        setError(rpcError.message);
        throw rpcError;
      }
      await fetchHouseholdBundle(profile.id);
    },
    [
      fetchHouseholdBundle,
      household,
      householdLoanRepayments,
      householdLoans,
      isDemoMode,
      members,
      profile,
      transactions,
    ],
  );

  const requestHouseholdLoanRepayment = useCallback(
    async (loanId: string, amount: number, note = "") => {
      setError(null);
      const rounded = Math.round(amount);
      const loan = householdLoans.find((item) => item.id === loanId);
      if (!profile || !loan || loan.borrower_user_id !== profile.id ||
        loan.status !== "active" || !Number.isFinite(rounded) || rounded <= 0) {
        const message = "This loan cannot accept that repayment.";
        setError(message);
        throw new Error(message);
      }
      if (isDemoMode) {
        const alreadyRepaid = householdLoanRepayments
          .filter((payment) => payment.loan_id === loanId && payment.status === "confirmed")
          .reduce((sum, payment) => sum + payment.amount, 0);
        const pending = householdLoanRepayments
          .filter((payment) => payment.loan_id === loanId && payment.status === "pending")
          .reduce((sum, payment) => sum + payment.amount, 0);
        if (rounded > loan.amount - alreadyRepaid - pending) {
          throw new Error("This amount is more than the remaining amount available to repay.");
        }
        const now = new Date().toISOString();
        setHouseholdLoanRepayments((previous) => [
          {
            id: `demo-repayment-${Date.now()}`,
            loan_id: loanId,
            amount: rounded,
            note: note.trim() || null,
            status: "pending",
            recorded_by: profile.id,
            confirmed_by: null,
            decided_by: null,
            created_at: now,
            updated_at: now,
          },
          ...previous,
        ]);
        return;
      }
      if (!supabase) {
        const message = "Could not record repayment because the service is unavailable.";
        setError(message);
        throw new Error(message);
      }
      const { error: rpcError } = await supabase.rpc("request_household_loan_repayment", {
        p_loan_id: loanId,
        p_amount: rounded,
        p_note: note.trim() || null,
      });
      if (rpcError) {
        setError(rpcError.message);
        throw rpcError;
      }
      await fetchHouseholdBundle(profile.id);
    },
    [fetchHouseholdBundle, householdLoanRepayments, householdLoans, isDemoMode, profile],
  );

  const decideHouseholdLoanRepayment = useCallback(
    async (repaymentId: string, confirm: boolean) => {
      setError(null);
      if (!profile) {
        const message = "Could not confirm repayment because the profile is unavailable.";
        setError(message);
        throw new Error(message);
      }
      if (isDemoMode) {
        const repayment = householdLoanRepayments.find((item) => item.id === repaymentId);
        const loan = householdLoans.find((item) => item.id === repayment?.loan_id);
        if (!repayment || !loan || repayment.status !== "pending") {
          throw new Error("This repayment is no longer pending.");
        }
        const isAdmin = members.some(
          (member) => member.user_id === profile.id && member.role === "admin",
        );
        const canConfirm =
          loan.source === "pool" ? isAdmin : loan.lender_user_id === profile.id;
        if (!canConfirm) {
          throw new Error("Only the recipient can confirm this repayment.");
        }
        const now = new Date().toISOString();
        const nextRepayments: HouseholdLoanRepayment[] = householdLoanRepayments.map((item) =>
          item.id === repaymentId
            ? {
                ...item,
                status: confirm ? "confirmed" : "rejected",
                confirmed_by: confirm ? profile.id : null,
                decided_by: profile.id,
                updated_at: now,
              }
            : item,
        );
        setHouseholdLoanRepayments(nextRepayments);
        if (confirm) {
          const totalConfirmed = nextRepayments
            .filter((item) => item.loan_id === loan.id && item.status === "confirmed")
            .reduce((sum, item) => sum + item.amount, 0);
          if (totalConfirmed >= loan.amount) {
            setHouseholdLoans((previous) =>
              previous.map((item) =>
                item.id === loan.id ? { ...item, status: "settled", updated_at: now } : item,
              ),
            );
          }
        }
        return;
      }
      if (!supabase) {
        const message = "Could not update repayment because the service is unavailable.";
        setError(message);
        throw new Error(message);
      }
      const { error: rpcError } = await supabase.rpc("decide_household_loan_repayment", {
        p_repayment_id: repaymentId,
        p_confirm: confirm,
      });
      if (rpcError) {
        setError(rpcError.message);
        throw rpcError;
      }
      await fetchHouseholdBundle(profile.id);
    },
    [fetchHouseholdBundle, householdLoanRepayments, householdLoans, isDemoMode, members, profile],
  );

  const cancelHouseholdLoanRepayment = useCallback(
    async (repaymentId: string) => {
      setError(null);
      if (!profile) throw new Error("Could not cancel repayment because the profile is unavailable.");
      if (isDemoMode) {
        const repayment = householdLoanRepayments.find((item) => item.id === repaymentId);
        if (!repayment || repayment.recorded_by !== profile.id || repayment.status !== "pending") {
          throw new Error("Only the borrower can cancel a pending repayment.");
        }
        setHouseholdLoanRepayments((previous) =>
          previous.map((item) =>
            item.id === repaymentId
              ? {
                  ...item,
                  status: "cancelled",
                  decided_by: profile.id,
                  updated_at: new Date().toISOString(),
                }
              : item,
          ),
        );
        return;
      }
      if (!supabase) {
        const message = "Could not cancel repayment because the service is unavailable.";
        setError(message);
        throw new Error(message);
      }
      const { error: rpcError } = await supabase.rpc("cancel_household_loan_repayment", {
        p_repayment_id: repaymentId,
      });
      if (rpcError) {
        setError(rpcError.message);
        throw rpcError;
      }
      await fetchHouseholdBundle(profile.id);
    },
    [fetchHouseholdBundle, householdLoanRepayments, isDemoMode, profile],
  );

  const deleteBill = useCallback(
    async (id: string) => {
      setError(null);
      const existingBill = bills.find((b) => b.id === id) ?? null;
      if (isDemoMode) {
        setBills((prev) => prev.filter((b) => b.id !== id));
        if (existingBill) {
          void recordActivityLog("delete_bill", "bill", `Removed bill: ${existingBill.title}`);
        }
        return;
      }
      if (!supabase || !profile) return;
      if (existingBill) {
        const poolUsed = Math.max(0, Math.min(existingBill.amount, existingBill.pool_amount_used ?? 0));
        const isAdmin =
          members.find((m) => m.user_id === profile.id)?.role === "admin";
        const perm = getDebtItemDeletePermission({
          isActiveSinglePayerDebt:
            Boolean(existingBill.last_paid_month) &&
            existingBill.paid_mode === "single" &&
            existingBill.amount - poolUsed > 0,
          paidBy: existingBill.paid_by,
          settledBy: existingBill.settled_by,
          memberIds: members.map((m) => m.user_id),
          currentUserId: profile.id,
          isAdmin,
        });
        if (!perm.allowed) {
          const msg = "Only the roommate who paid this bill (or a house admin) can delete it.";
          setError(msg);
          throw new Error(msg);
        }
      }
      const { error: err } = await supabase.from("recurring_bills").delete().eq("id", id);
      if (err) {
        setError(err.message);
        throw err;
      }
      if (existingBill) {
        void recordActivityLog("delete_bill", "bill", `Removed bill: ${existingBill.title}`);
      }
      await fetchHouseholdBundle(profile.id);
    },
    [bills, fetchHouseholdBundle, isDemoMode, members, profile, recordActivityLog],
  );

  const updateWeekStart = useCallback(
    async (day: number | null) => {
      setError(null);
      if (!household) return;
      const nextDay = day;
      // Choosing a weekday, including auto, starts a fresh cycle from its most recent start.
      const resolvedDay =
        nextDay ?? resolveWeekStartDay(transactions, household.created_at).startDay;
      const nextCycleStart = computeWeekCycleStartISO(resolvedDay, new Date());
      const patch = { week_start_day: nextDay, week_cycle_start: nextCycleStart };

      if (isDemoMode) {
        setHousehold((prev) => (prev ? { ...prev, ...patch } : prev));
        return;
      }

      if (!supabase || !profile) return;
      const { error: err } = await supabase
        .from("households")
        .update(patch)
        .eq("id", household.id);
      if (err) {
        setError(err.message);
        throw err;
      }
      setHousehold((prev) => (prev ? { ...prev, ...patch } : prev));
      void recordActivityLog(
        "update_week_start",
        "budget",
        nextDay === null
          ? "Set the 7-day week to start automatically from the first entry"
          : `Started a fresh 7-day week cycle every ${JS_DAY_FULL[nextDay]} from ${nextCycleStart}`,
      );
      await fetchHouseholdBundle(profile.id);
    },
    [fetchHouseholdBundle, household, isDemoMode, profile, recordActivityLog, transactions],
  );

  const updateBudget = useCallback(
    async (
      weeklyBudget: number,
      memberShare: number,
      options?: { budgetCycle?: BudgetCycle; monthStartDay?: number },
    ) => {
      setError(null);
      if (!household) return;
      const roundedBudget = Math.round(weeklyBudget);
      const roundedShare = Math.round(memberShare);
      const nextCycle: BudgetCycle = options?.budgetCycle ?? household.budget_cycle ?? "weekly";
      const nextMonthStart = Math.min(
        28,
        Math.max(1, Math.round(options?.monthStartDay ?? household.month_start_day ?? 1)),
      );

      saveLocalBudgetCycle(household.id, nextCycle, nextMonthStart);

      if (isDemoMode) {
        setHousehold((prev) =>
          prev
            ? {
                ...prev,
                weekly_budget_target: roundedBudget,
                member_weekly_share: roundedShare,
                budget_cycle: nextCycle,
                month_start_day: nextMonthStart,
              }
            : prev,
        );
        void recordActivityLog(
          "update_budget",
          "budget",
          `Set ${nextCycle} budget to ${formatTZS(roundedBudget)} (${formatTZS(roundedShare)}/member)`,
        );
        return;
      }

      if (!supabase || !profile) return;
      const { error: err } = await supabase
        .from("households")
        .update({
          weekly_budget_target: roundedBudget,
          member_weekly_share: roundedShare,
        })
        .eq("id", household.id);
      if (err) {
        setError(err.message);
        throw err;
      }
      try {
        await supabase
          .from("households")
          .update({
            budget_cycle: nextCycle,
            month_start_day: nextMonthStart,
          })
          .eq("id", household.id);
      } catch {
        // Optional DB columns may not exist yet
      }
      setHousehold((prev) =>
        prev
          ? {
              ...prev,
              weekly_budget_target: roundedBudget,
              member_weekly_share: roundedShare,
              budget_cycle: nextCycle,
              month_start_day: nextMonthStart,
            }
          : prev,
      );
      void recordActivityLog(
        "update_budget",
        "budget",
        `Set ${nextCycle} budget to ${formatTZS(roundedBudget)} (${formatTZS(roundedShare)}/member)`,
      );
      await fetchHouseholdBundle(profile.id);
    },
    [fetchHouseholdBundle, household, isDemoMode, profile, recordActivityLog],
  );

  const updateOverspendPlan = useCallback(
    async (plan: OverspendRecoveryPlan | null) => {
      setError(null);
      if (!household) return;

      saveLocalOverspendPlan(household.id, plan);
      setHousehold((prev) => (prev ? { ...prev, overspend_plan: plan } : prev));

      if (isDemoMode || !supabase) return;
      try {
        await supabase
          .from("households")
          .update({ overspend_plan: plan })
          .eq("id", household.id);
      } catch {
        // Optional DB column may not exist yet; localStorage persistence already succeeded
      }
    },
    [household, isDemoMode],
  );

  const updateSurplusPlan = useCallback(
    async (plan: WeeklySurplusPlan | null) => {
      setError(null);
      if (!household) return;

      saveLocalSurplusPlan(household.id, plan);
      setHousehold((prev) => (prev ? { ...prev, surplus_plan: plan } : prev));

      if (isDemoMode || !supabase) return;
      try {
        await supabase
          .from("households")
          .update({ surplus_plan: plan })
          .eq("id", household.id);
      } catch {
        // Optional DB column may not exist yet; localStorage persistence already succeeded
      }
    },
    [household, isDemoMode],
  );

  const setWeeklyBoost = useCallback(
    async (entry: WeeklyBoostEntry | null, weekStartISO: string) => {
      setError(null);
      if (!household) return;

      const currentBoosts = household.weekly_boosts ?? loadLocalWeeklyBoosts(household.id);
      const nextBoosts = entry
        ? upsertWeeklyBoost(currentBoosts, entry)
        : removeWeeklyBoost(currentBoosts, weekStartISO);

      saveLocalWeeklyBoosts(household.id, nextBoosts);
      setHousehold((prev) => (prev ? { ...prev, weekly_boosts: nextBoosts } : prev));

      if (isDemoMode || !supabase) return;
      try {
        await supabase
          .from("households")
          .update({ weekly_boosts: nextBoosts })
          .eq("id", household.id);
      } catch {
        // Optional DB column may not exist yet; localStorage persistence already succeeded
      }
    },
    [household, isDemoMode],
  );

  const submitAppFeedback = useCallback(
    async (input: {
      kind: "rating" | "bug" | "feature";
      rating?: number | null;
      comment: string;
      platform: string;
      appVersion: string;
    }) => {
      const payload = {
        user_id: profile?.id ?? "demo",
        kind: input.kind,
        rating:
          typeof input.rating === "number" && input.rating >= 1 && input.rating <= 5
            ? Math.round(input.rating)
            : null,
        comment: input.comment.trim().slice(0, 1000),
        platform: input.platform.slice(0, 32),
        app_version: input.appVersion.slice(0, 32),
      };

      try {
        const raw = localStorage.getItem("keeper_app_feedback_v1");
        const list = raw ? (JSON.parse(raw) as unknown[]) : [];
        list.push({ ...payload, created_at: new Date().toISOString() });
        localStorage.setItem("keeper_app_feedback_v1", JSON.stringify(list.slice(-20)));
      } catch {
        // Ignore storage error
      }

      if (isDemoMode || !supabase || !profile) return;
      // Save to Supabase if `app_feedback` table exists (fail silently to local fallback if migration not yet run)
      await supabase.from("app_feedback").insert(payload);
    },
    [isDemoMode, profile],
  );

  const syncOfflineQueue = useCallback(async (): Promise<number> => {
    if (isDemoMode || !supabase || !profile) return 0;
    if (typeof navigator !== "undefined" && !navigator.onLine) return 0;
    const queue = loadOfflineQueue();
    if (queue.length === 0) {
      setPendingSyncCount(0);
      return 0;
    }

    let synced = 0;
    for (const item of queue) {
      try {
        if (item.kind === "add_transaction") {
          const queuedSource =
            item.payload.type === "expense" && item.payload.funding_source === "own_pocket"
              ? "own_pocket"
              : "pool";
          let { error: err } = await supabase.from("transactions").insert({
            household_id: item.householdId,
            recorded_by: profile.id,
            paid_by: item.payload.paid_by,
            type: item.payload.type,
            funding_source: queuedSource,
            amount: item.payload.amount,
            category: item.payload.category,
            description: item.payload.description,
            transaction_date: item.payload.transaction_date,
          });
          if (err && item.payload.category === "wifi_internet" && !isLikelyNetworkError(err)) {
            const retry = await supabase.from("transactions").insert({
              household_id: item.householdId,
              recorded_by: profile.id,
              paid_by: item.payload.paid_by,
              type: item.payload.type,
              funding_source: queuedSource,
              amount: item.payload.amount,
              category: "security_internet",
              description: item.payload.description,
              transaction_date: item.payload.transaction_date,
            });
            err = retry.error;
          }
          if (err) {
            if (isLikelyNetworkError(err)) break;
            continue;
          }
        } else if (item.kind === "add_need") {
          const { error: err } = await supabase.from("household_needs").insert({
            household_id: item.householdId,
            added_by: profile.id,
            title: item.payload.title,
            quantity: item.payload.quantity,
            estimated_amount: item.payload.estimatedAmount,
            category: item.payload.category,
          });
          if (err) {
            if (isLikelyNetworkError(err)) break;
            continue;
          }
        }
        const remaining = removeOfflineItem(item.id);
        setPendingSyncCount(remaining.length);
        synced += 1;
      } catch (e) {
        if (isLikelyNetworkError(e)) break;
      }
    }

    if (synced > 0) {
      await fetchHouseholdBundle(profile.id);
    }
    return synced;
  }, [fetchHouseholdBundle, isDemoMode, profile]);

  const createStatementVerification = useCallback(
    async (
      exportedTransactions: Transaction[],
      filterLabel: string,
    ): Promise<{
      verified: boolean;
      code: string | null;
      contentHash: string;
      filterLabel: string;
    }> => {
      const householdId = household?.id ?? "demo";
      const contentHash = await computeStatementDigest(householdId, exportedTransactions);
      const isOfflineNow = typeof navigator !== "undefined" && navigator.onLine === false;
      if (isDemoMode || !supabase || !household || !profile || isOfflineNow) {
        return { verified: false, code: null, contentHash, filterLabel };
      }

      const code = generateStatementCode();
      const { data, error: err } = await supabase.rpc("create_statement_verification", {
        p_household_id: household.id,
        p_code: code,
        p_transaction_ids: exportedTransactions.map((t) => t.id),
      });

      const savedVerification =
        data && typeof data === "object" && !Array.isArray(data)
          ? (data as { code?: unknown; content_hash?: unknown; filter_label?: unknown })
          : null;
      if (
        err ||
        typeof savedVerification?.code !== "string" ||
        typeof savedVerification.content_hash !== "string" ||
        typeof savedVerification.filter_label !== "string"
      ) {
        return { verified: false, code: null, contentHash, filterLabel };
      }
      return {
        verified: true,
        code: savedVerification.code,
        contentHash: savedVerification.content_hash,
        filterLabel: savedVerification.filter_label,
      };
    },
    [household, isDemoMode, profile],
  );

  const verifyStatementCode = useCallback(
    async (
      rawCode: string,
    ): Promise<{
      found: boolean;
      record: StatementVerificationRecord | null;
      liveMatches: boolean;
      reason?: string;
    }> => {
      const code = sanitizeStatementCode(rawCode);
      if (!code) {
        return { found: false, record: null, liveMatches: false, reason: "Invalid Statement ID format." };
      }
      if (isDemoMode || !supabase || !household) {
        return {
          found: false,
          record: null,
          liveMatches: false,
          reason: "Sign in to a live household account to verify official PDF statements.",
        };
      }
      const { data, error: err } = await supabase
        .from("statement_verifications")
        .select("*")
        .eq("code", code)
        .eq("household_id", household.id)
        .maybeSingle();

      if (err) {
        return {
          found: false,
          record: null,
          liveMatches: false,
          reason: "Verification service is not enabled on this Supabase project yet.",
        };
      }
      if (!data) {
        return {
          found: false,
          record: null,
          liveMatches: false,
          reason:
            "This code was not found in your household records. It may be fake or belong to another household.",
        };
      }

      const record: StatementVerificationRecord = {
        id: String(data.id),
        code: String(data.code),
        household_id: String(data.household_id),
        generated_by: String(data.generated_by),
        generated_by_name: String(data.generated_by_name ?? "Household member"),
        filter_label: String(data.filter_label ?? "All entries"),
        entry_count: Number(data.entry_count ?? 0),
        total_contributed: Number(data.total_contributed ?? 0),
        total_spent: Number(data.total_spent ?? 0),
        net_balance: Number(data.net_balance ?? 0),
        content_hash: String(data.content_hash ?? ""),
        transaction_ids: Array.isArray(data.transaction_ids)
          ? data.transaction_ids.map(String)
          : [],
        created_at: String(data.created_at ?? ""),
      };

      const { data: verificationStatus, error: verificationErr } = await supabase.rpc(
        "verify_statement_verification",
        { p_household_id: household.id, p_code: code },
      );
      if (verificationErr) {
        return {
          found: false,
          record: null,
          liveMatches: false,
          reason: "Could not securely verify this statement. Please try again later.",
        };
      }
      if (verificationStatus === "untrusted") {
        return {
          found: false,
          record: null,
          liveMatches: false,
          reason:
            "This statement was issued before secure verification was enabled. Ask the sender to generate a new statement.",
        };
      }
      if (verificationStatus === "not_found") {
        return {
          found: false,
          record: null,
          liveMatches: false,
          reason: "This statement is no longer available in the household records.",
        };
      }
      if (verificationStatus !== "matches" && verificationStatus !== "changed") {
        return {
          found: false,
          record: null,
          liveMatches: false,
          reason: "The verification service returned an unexpected result.",
        };
      }

      return { found: true, record, liveMatches: verificationStatus === "matches" };
    },
    [household, isDemoMode],
  );

  const leaveHousehold = useCallback(async () => {
    setError(null);
    if (isDemoMode) {
      localStorage.removeItem(DEMO_STORAGE_KEY);
      setIsDemoMode(false);
      setProfile(null);
      setHousehold(null);
      setMembers([]);
      setTransactions([]);
      return;
    }
    if (!supabase || !profile || !household) return;
    const { error: err } = await supabase
      .from("household_members")
      .delete()
      .eq("household_id", household.id)
      .eq("user_id", profile.id);
    if (err) {
      setError(err.message);
      throw err;
    }
    await fetchHouseholdBundle(profile.id);
  }, [fetchHouseholdBundle, household, isDemoMode, profile]);

  const restoreFromKeeperBackup = useCallback(
    async (payload: KeeperBackupPayload) => {
      setError(null);
      if (!household || !profile) {
        throw new Error("Sign in to a household before restoring a backup.");
      }
      const isAdmin = members.some((m) => m.user_id === profile.id && m.role === "admin");
      if (!isAdmin) {
        throw new Error("Only a household admin can restore a backup.");
      }
      if (isDemoMode || !supabase) {
        throw new Error("Backup restore requires a live Supabase household.");
      }

      const memberIds = new Set(members.map((m) => m.user_id));
      const safeUserId = (id: string | null | undefined) =>
        id && memberIds.has(id) ? id : profile.id;

      const existingTxIds = new Set(transactions.map((t) => t.id));
      const existingTxKeys = new Set(
        transactions.map(
          (t) =>
            `${t.transaction_date}|${t.type}|${t.category}|${Math.round(t.amount)}|${t.description.trim()}`,
        ),
      );
      const missingTxRows = (payload.transactions ?? [])
        .filter((t) => {
          if (existingTxIds.has(t.id)) return false;
          const key = `${t.transaction_date}|${t.type}|${t.category}|${Math.round(t.amount)}|${t.description.trim()}`;
          return !existingTxKeys.has(key);
        })
        .map((t) => ({
          household_id: household.id,
          recorded_by: safeUserId(t.recorded_by),
          paid_by: safeUserId(t.paid_by ?? t.recorded_by),
          type: t.type === "contribution" ? "contribution" : "expense",
          funding_source:
            t.type === "expense" && t.funding_source === "own_pocket" ? "own_pocket" : "pool",
          amount: Math.max(1, Math.round(Number(t.amount) || 0)),
          category: t.type === "contribution" ? "contribution" : t.category,
          description: String(t.description ?? "").trim().slice(0, 200) || "Restored entry",
          transaction_date: t.transaction_date,
        }));

      const existingNeedIds = new Set(needs.map((n) => n.id));
      const existingNeedKeys = new Set(
        needs.map((n) => `${n.title.trim().toLowerCase()}|${n.category}|${Boolean(n.is_bought)}`),
      );
      const missingNeedRows = (payload.needs ?? [])
        .filter((n) => {
          if (existingNeedIds.has(n.id)) return false;
          const key = `${n.title.trim().toLowerCase()}|${n.category}|${Boolean(n.is_bought)}`;
          return !existingNeedKeys.has(key);
        })
        .map((n) => ({
          household_id: household.id,
          added_by: safeUserId(n.added_by),
          title: String(n.title ?? "").trim().slice(0, 120) || "Restored item",
          quantity: n.quantity ?? null,
          estimated_amount: n.estimated_amount ?? null,
          actual_amount: n.actual_amount ?? null,
          category: n.category,
          is_bought: Boolean(n.is_bought),
          bought_at: n.bought_at ?? null,
        }));

      const existingBillIds = new Set(bills.map((b) => b.id));
      const existingBillKeys = new Set(
        bills.map((b) => `${b.title.trim().toLowerCase()}|${Math.round(b.amount)}|${b.due_day}`),
      );
      const missingBillRows = (payload.bills ?? [])
        .filter((b) => {
          if (existingBillIds.has(b.id)) return false;
          const key = `${b.title.trim().toLowerCase()}|${Math.round(b.amount)}|${b.due_day}`;
          return !existingBillKeys.has(key);
        })
        .map((b) => ({
          household_id: household.id,
          created_by: safeUserId(b.created_by),
          title: String(b.title ?? "").trim().slice(0, 120) || "Restored bill",
          amount: Math.max(1, Math.round(Number(b.amount) || 0)),
          category: b.category,
          due_day: Math.min(31, Math.max(1, Math.round(Number(b.due_day) || 1))),
          last_paid_month: b.last_paid_month ?? null,
        }));

      let restoredTransactions = 0;
      let restoredNeeds = 0;
      let restoredBills = 0;

      if (missingTxRows.length > 0) {
        const { error: txErr } = await supabase.from("transactions").insert(missingTxRows);
        if (txErr) {
          setError(txErr.message);
          throw txErr;
        }
        restoredTransactions = missingTxRows.length;
      }

      if (missingNeedRows.length > 0) {
        const { error: needErr } = await supabase.from("household_needs").insert(missingNeedRows);
        if (needErr) {
          setError(needErr.message);
          throw needErr;
        }
        restoredNeeds = missingNeedRows.length;
      }

      if (missingBillRows.length > 0) {
        const { error: billErr } = await supabase.from("recurring_bills").insert(missingBillRows);
        if (billErr) {
          setError(billErr.message);
          throw billErr;
        }
        restoredBills = missingBillRows.length;
      }

      if (restoredTransactions + restoredNeeds + restoredBills > 0) {
        void recordActivityLog(
          "restore_backup",
          "household",
          `Restored ${restoredTransactions} entries, ${restoredNeeds} needs, and ${restoredBills} bills from backup`,
        );
        await fetchHouseholdBundle(profile.id);
      }

      return { restoredTransactions, restoredNeeds, restoredBills };
    },
    [
      bills,
      fetchHouseholdBundle,
      household,
      isDemoMode,
      members,
      needs,
      profile,
      recordActivityLog,
      transactions,
    ],
  );

  return {
    loading,
    refreshing,
    isDemoMode,
    isSupabaseReady: isSupabaseConfigured,
    passwordRecoveryMode,
    realtimeConnected,
    pendingSyncCount,
    error,
    clearError,
    refresh,
    syncOfflineQueue,
    profile,
    household,
    members,
    transactions,
    needs,
    bills,
    billPayments,
    debtPayments,
    activityLogs,
    householdLoans,
    householdLoanRepayments,
    enterDemoMode,
    signIn,
    signUp,
    signInWithGoogle,
    signInWithGoogleIdToken,
    resetPassword,
    updatePassword,
    updateProfile,
    deleteAccount,
    signOut,
    signOutOtherDevices,
    createHousehold,
    joinHousehold,
    regenerateInviteCode,
    renameHousehold,
    promoteMember,
    removeMember,
    addTransaction,
    updateTransaction,
    deleteTransaction,
    addNeed,
    markNeedBought,
    toggleNeedMemberSettled,
    toggleNeed,
    deleteNeed,
    addBill,
    markBillPaid,
    toggleBillMemberSettled,
    settlePairwiseDebts,
    recordDebtPayment,
    requestHouseholdLoan,
    decideHouseholdLoan,
    requestHouseholdLoanRepayment,
    decideHouseholdLoanRepayment,
    cancelHouseholdLoanRepayment,
    deleteBill,
    updateBudget,
    updateWeekStart,
    updateOverspendPlan,
    updateSurplusPlan,
    setWeeklyBoost,
    submitAppFeedback,
    createStatementVerification,
    verifyStatementCode,
    restoreFromKeeperBackup,
    leaveHousehold,
  };
}
