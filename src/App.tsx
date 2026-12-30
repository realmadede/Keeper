import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type TouchEvent } from "react";
import {
  Button,
  Glass,
  Menu,
  SidebarInset,
  SidebarProvider,
  Toolbar,
  ToolbarTitle,
  type MenuEntry,
} from "glisse";
import {
  AlertTriangle,
  Award,
  Bell,
  Calendar,
  CalendarClock,
  Check,
  CheckCircle2,
  Copy,
  Plus,
  RotateCw,
  ShoppingBasket,
  Sparkles,
  WifiOff,
  X,
} from "lucide-react";
import type { TransactionPrefill } from "./components/AddTransactionModal";
import { AuthScreen } from "./components/AuthScreen";
import { HomeHeroCard } from "./components/HomeHeroCard";
import { HomeInsightsCard } from "./components/HomeInsightsCard";
import { HouseholdOnboarding } from "./components/HouseholdOnboarding";
import { SoftButton } from "./components/LightControls";
import { LoadingSkeleton } from "./components/LoadingSkeleton";
import { TransactionList } from "./components/TransactionList";
import { WebSidebar } from "./components/WebSidebar";
import { WelcomeScreen } from "./components/WelcomeScreen";

// Lazy-load non-home tabs and modals so Home renders instantly with zero chart skeletons
const LedgerView = lazy(() =>
  import("./components/LedgerView").then((m) => ({ default: m.LedgerView })),
);
const BudgetView = lazy(() =>
  import("./components/BudgetView").then((m) => ({ default: m.BudgetView })),
);
const HouseholdView = lazy(() =>
  import("./components/HouseholdView").then((m) => ({ default: m.HouseholdView })),
);
const AccountView = lazy(() =>
  import("./components/AccountView").then((m) => ({ default: m.AccountView })),
);
const AddTransactionModal = lazy(() =>
  import("./components/AddTransactionModal").then((m) => ({ default: m.AddTransactionModal })),
);
const NotificationsInboxModal = lazy(() =>
  import("./components/NotificationsInboxModal").then((m) => ({
    default: m.NotificationsInboxModal,
  })),
);
const StatementVerifyModal = lazy(() =>
  import("./components/StatementVerifyModal").then((m) => ({ default: m.StatementVerifyModal })),
);
import { useKeeperStore, type TransactionInput } from "./hooks/useKeeperStore";
import {
  computeMonthlyRecap,
  computePoolLoanCashAdjustment,
  computePeriodSummary,
  detectMonthlySwitchSuggestion,
  getBillDueStatus,
  getPeriodWindow,
  JS_DAY_SHORT,
  resolveWeekStartDay,
} from "./lib/analytics";
import {
  buildKeeperBackupFilename,
  createEncryptedKeeperBackup,
  exportKeeperBackupFile,
} from "./lib/backup";
import { formatTZS, toISODate } from "./lib/format";
import {
  buildHouseholdInbox,
  getInboxLastReadAt,
  markInboxRead,
  type InboxItem,
} from "./lib/inbox";
import {
  buildLedgerPdfBytes,
  deliverPdfFile,
  sanitizeStatementCode,
} from "./lib/pdfStatement";
import {
  markBillDueNotified,
  notifyHouseholdChange,
  shouldNotifyBillDue,
  subscribeToAlertPopups,
} from "./lib/notifications";
import {
  dismissWeeklyCongrats,
  evaluateOverspendPlan,
  evaluateWeeklyBudgetSuccess,
  getBoostForWeek,
  isWeeklyCongratsDismissed,
  markOverspendNotified,
  markWeeklyCongratsNotified,
  shouldNotifyOverspend,
  shouldNotifyWeeklyCongrats,
} from "./lib/overspendPlan";
import { sanitizeInviteCode } from "./lib/security";
import { applyTheme, subscribeThemeChanges } from "./lib/theme";
import type { ActiveTab, BudgetSubTab, PeriodKey, Transaction, TransactionType } from "./types";

const TAB_ORDER: ActiveTab[] = ["overview", "ledger", "budget", "household", "account"];
const PENDING_JOIN_KEY = "keeper_pending_join_code";
const PENDING_VERIFY_KEY = "keeper_pending_verify_code";
const LAST_SEEN_PREFIX = "keeper_last_seen_v1:";
const DISMISSED_MONTHLY_SUGGEST_KEY = "keeper_dismissed_monthly_suggest_v1";

const TAB_TITLES: Record<ActiveTab, string> = {
  overview: "Home",
  ledger: "Activity",
  budget: "Plan",
  household: "House",
  account: "Account",
};

function readInitialJoinCode(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const rawParam = params.get("join");
    if (rawParam !== null) {
      const cleanUrl = window.location.pathname + window.location.hash;
      window.history.replaceState({}, "", cleanUrl);
      const valid = sanitizeInviteCode(rawParam);
      if (valid) {
        sessionStorage.setItem(PENDING_JOIN_KEY, valid);
        return valid;
      }
      return null;
    }
    return sanitizeInviteCode(sessionStorage.getItem(PENDING_JOIN_KEY));
  } catch {
    return null;
  }
}

function readInitialVerifyCode(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const rawParam = params.get("verify");
    if (rawParam !== null) {
      const cleanUrl = window.location.pathname + window.location.hash;
      window.history.replaceState({}, "", cleanUrl);
      const valid = sanitizeStatementCode(rawParam);
      if (valid) {
        sessionStorage.setItem(PENDING_VERIFY_KEY, valid);
        return valid;
      }
      return null;
    }
    return sanitizeStatementCode(sessionStorage.getItem(PENDING_VERIFY_KEY));
  } catch {
    return null;
  }
}

export function App() {
  const store = useKeeperStore();
  const [activeTab, setActiveTab] = useState<ActiveTab>("overview");
  const [budgetSubTab, setBudgetSubTab] = useState<BudgetSubTab>("pool");
  const [periodKey, setPeriodKey] = useState<PeriodKey>("this_week");
  const [dismissedMonthlyTxId, setDismissedMonthlyTxId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(DISMISSED_MONTHLY_SUGGEST_KEY);
    } catch {
      return null;
    }
  });
  const [switchingToMonthly, setSwitchingToMonthly] = useState(false);

  // Keep live OS theme changes synced when Appearance is set to System
  useEffect(() => {
    applyTheme();
    return subscribeThemeChanges(() => {});
  }, []);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalInitialType, setModalInitialType] = useState<TransactionType>("expense");
  const [prefillDraft, setPrefillDraft] = useState<TransactionPrefill | null>(null);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [pendingJoinCode, setPendingJoinCode] = useState<string | null>(() =>
    readInitialJoinCode(),
  );
  const [pendingVerifyCode, setPendingVerifyCode] = useState<string | null>(() =>
    readInitialVerifyCode(),
  );
  const [verifyModalOpen, setVerifyModalOpen] = useState(false);
  const [verifyInitialCode, setVerifyInitialCode] = useState<string | null>(null);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [sidebarSearchQuery, setSidebarSearchQuery] = useState("");
  const [inboxLastReadAt, setInboxLastReadAt] = useState<number>(0);
  const [authView, setAuthView] = useState<"welcome" | "signin" | "signup">(
    pendingJoinCode ? "signup" : pendingVerifyCode ? "signin" : "welcome",
  );
  const autoJoinedCodeRef = useRef<string | null>(null);
  const [lastSeenAt, setLastSeenAt] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [isOffline, setIsOffline] = useState(() =>
    typeof navigator !== "undefined" ? !navigator.onLine : false,
  );

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const touchStart = useRef<{ x: number; y: number; blocked: boolean } | null>(null);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
    }, 2600);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    return subscribeToAlertPopups((title, body) => {
      showToast(`${title} · ${body}`);
    });
  }, [showToast]);

  // Automatically open Statement Verification modal once a household member is signed in
  useEffect(() => {
    if (!store.household || !pendingVerifyCode) return;
    setVerifyInitialCode(pendingVerifyCode);
    setVerifyModalOpen(true);
    setPendingVerifyCode(null);
    try {
      sessionStorage.removeItem(PENDING_VERIFY_KEY);
    } catch {
      // Ignore storage errors
    }
  }, [pendingVerifyCode, store.household]);

  const handleExportLedgerPdf = useCallback(
    async (exportedTransactions: Transaction[], filterLabel: string) => {
      if (!store.household || !store.profile || exportedTransactions.length === 0) return;
      try {
        const verification = await store.createStatementVerification(
          exportedTransactions,
          filterLabel,
        );
        const now = new Date();
        const bytes = buildLedgerPdfBytes({
          householdName: store.household.name,
          preparedBy: store.profile.full_name,
          filterLabel: verification.filterLabel,
          generatedAt: now,
          transactions: exportedTransactions,
          verificationCode: verification.code,
          contentHash: verification.contentHash,
        });
        const slug = store.household.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "");
        const filename = `keeper-${slug || "household"}-${toISODate(now)}.pdf`;
        await deliverPdfFile(filename, bytes);
        if (verification.verified) {
          showToast("Verified PDF statement downloaded");
        } else {
          showToast("Unverified PDF draft exported (online verification unavailable)");
        }
      } catch {
        showToast("Could not export PDF statement");
      }
    },
    [showToast, store],
  );

  useEffect(() => {
    const goOnline = () => {
      setIsOffline(false);
      void (async () => {
        const synced = await store.syncOfflineQueue();
        if (synced > 0) {
          showToast(`Synced ${synced} offline ${synced === 1 ? "entry" : "entries"}`);
        } else {
          await store.refresh();
        }
      })();
    };
    const goOffline = () => setIsOffline(true);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, [showToast, store.refresh, store.syncOfflineQueue]);

  // Load "last seen" timestamp for highlighting new roommate entries since last visit
  useEffect(() => {
    const hid = store.household?.id;
    if (!hid) {
      setLastSeenAt(null);
      return;
    }
    const key = `${LAST_SEEN_PREFIX}${hid}`;
    try {
      const stored = localStorage.getItem(key);
      if (stored) {
        setLastSeenAt(stored);
      } else {
        // First visit on this device: highlight roommate entries from the last 24h
        const dayAgo = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
        setLastSeenAt(dayAgo);
      }
      const persistNow = () => {
        try {
          localStorage.setItem(key, new Date().toISOString());
        } catch {
          // Ignore storage write errors
        }
      };
      window.addEventListener("beforeunload", persistNow);
      return () => window.removeEventListener("beforeunload", persistNow);
    } catch {
      return undefined;
    }
  }, [store.household?.id]);

  const markAllSeen = useCallback(() => {
    const nowIso = new Date().toISOString();
    setLastSeenAt(nowIso);
    if (store.household?.id) {
      try {
        localStorage.setItem(`${LAST_SEEN_PREFIX}${store.household.id}`, nowIso);
      } catch {
        // Ignore storage write errors
      }
    }
  }, [store.household?.id]);

  const newTransactionIds = useMemo(() => {
    const ids = new Set<string>();
    if (!lastSeenAt || !store.profile) return ids;
    for (const tx of store.transactions) {
      if (tx.recorded_by !== store.profile.id && tx.created_at > lastSeenAt) {
        ids.add(tx.id);
      }
    }
    return ids;
  }, [lastSeenAt, store.profile, store.transactions]);

  // 7-day week start is shared on the household (web + app + every roommate see the same cycle)
  const weekStartOverride = store.household?.week_start_day ?? null;

  const handleChangeWeekStart = useCallback(
    async (day: number | null) => {
      try {
        await store.updateWeekStart(day);
        if (day === null) {
          showToast("Fresh week cycle started — auto from first entry");
        } else {
          showToast(`Fresh 7-day week started — now every ${JS_DAY_SHORT[day]}`);
        }
      } catch {
        // Error surfaced via store.error
      }
    },
    [showToast, store],
  );

  const weekStartInfo = useMemo(
    () =>
      resolveWeekStartDay(
        store.transactions,
        store.household?.created_at,
        weekStartOverride,
      ),
    [store.household?.created_at, store.transactions, weekStartOverride],
  );

  const activeIndex = TAB_ORDER.indexOf(activeTab);
  const budgetCycle = store.household?.budget_cycle ?? "weekly";
  const monthStartDay = Math.min(28, Math.max(1, Math.round(store.household?.month_start_day ?? 1)));

  useEffect(() => {
    if (!store.household?.id) return;
    setPeriodKey(budgetCycle === "monthly" ? "this_month" : "this_week");
  }, [budgetCycle, store.household?.id]);

  const periodWindow = useMemo(
    () => getPeriodWindow(periodKey, new Date(), weekStartInfo.startDay, monthStartDay),
    [monthStartDay, periodKey, weekStartInfo.startDay],
  );

  // Clear pending invite code once the user is inside a household, or auto-join right after auth
  useEffect(() => {
    if (store.household && pendingJoinCode) {
      setPendingJoinCode(null);
      try {
        sessionStorage.removeItem(PENDING_JOIN_KEY);
      } catch {
        // Ignore storage errors
      }
      return;
    }
    if (
      store.profile &&
      !store.household &&
      !store.loading &&
      pendingJoinCode &&
      autoJoinedCodeRef.current !== pendingJoinCode
    ) {
      autoJoinedCodeRef.current = pendingJoinCode;
      void store.joinHousehold(pendingJoinCode).catch(() => {
        // Falls back to HouseholdOnboarding with error visible and code pre-filled
      });
    }
  }, [pendingJoinCode, store.household, store.joinHousehold, store.loading, store.profile]);

  const handleStartJoinWithCode = useCallback((cleanCode: string) => {
    autoJoinedCodeRef.current = null;
    setPendingJoinCode(cleanCode);
    try {
      sessionStorage.setItem(PENDING_JOIN_KEY, cleanCode);
    } catch {
      // Ignore storage errors
    }
    setAuthView("signup");
  }, []);

  const summary = useMemo(() => {
    if (!store.household) return null;
    return computePeriodSummary(
      store.transactions,
      store.members,
      store.household.member_weekly_share,
      periodKey,
      new Date(),
      weekStartInfo.startDay,
      store.household.weekly_budget_target,
      store.household.weekly_boosts,
      store.household.week_cycle_start,
      computePoolLoanCashAdjustment(store.householdLoans, store.householdLoanRepayments),
      budgetCycle,
      monthStartDay,
    );
  }, [
    budgetCycle,
    monthStartDay,
    periodKey,
    store.household,
    store.householdLoanRepayments,
    store.householdLoans,
    store.members,
    store.transactions,
    weekStartInfo.startDay,
  ]);

  const dueSoonBillsCount = useMemo(
    () => store.bills.filter((b) => getBillDueStatus(b).isDueSoon).length,
    [store.bills],
  );
  const pendingNeedsCount = useMemo(
    () => store.needs.filter((n) => !n.is_bought).length,
    [store.needs],
  );

  // Cycle-aware overspend detection
  const weeklyOverspend = useMemo(() => {
    if (!store.household || store.household.weekly_budget_target <= 0) {
      return { amount: 0, target: 0, weekStartISO: "" };
    }
    if (budgetCycle === "monthly") {
      const thisMonthWin = getPeriodWindow(
        "this_month",
        new Date(),
        weekStartInfo.startDay,
        monthStartDay,
      );
      const thisMonthSum = computePeriodSummary(
        store.transactions,
        store.members,
        store.household.member_weekly_share,
        "this_month",
        new Date(),
        weekStartInfo.startDay,
        store.household.weekly_budget_target,
        store.household.weekly_boosts,
        store.household.week_cycle_start,
        0,
        "monthly",
        monthStartDay,
      );
      const effectiveTarget = Math.max(0, store.household.weekly_budget_target);
      const over = Math.max(0, thisMonthSum.totalSpent - effectiveTarget);
      return { amount: over, target: effectiveTarget, weekStartISO: thisMonthWin.startISO };
    }
    const thisWeekWin = getPeriodWindow("this_week", new Date(), weekStartInfo.startDay);
    const thisWeekSum = computePeriodSummary(
      store.transactions,
      store.members,
      store.household.member_weekly_share,
      "this_week",
      new Date(),
      weekStartInfo.startDay,
      store.household.weekly_budget_target,
      store.household.weekly_boosts,
      store.household.week_cycle_start,
      0,
      "weekly",
      monthStartDay,
    );
    const evalPlan = evaluateOverspendPlan(
      store.household.overspend_plan,
      thisWeekWin.startISO,
      Math.max(1, store.members.length),
    );
    const thisWeekBoost = getBoostForWeek(store.household.weekly_boosts, thisWeekWin.startISO);
    const deduction = evalPlan.status === "active" ? evalPlan.budgetDeduction : 0;
    const effectiveTarget = Math.max(
      0,
      store.household.weekly_budget_target + (thisWeekBoost?.extraTotal ?? 0) - deduction,
    );
    const over = Math.max(0, thisWeekSum.totalSpent - effectiveTarget);
    return { amount: over, target: effectiveTarget, weekStartISO: thisWeekWin.startISO };
  }, [budgetCycle, monthStartDay, store.household, store.members, store.transactions, weekStartInfo.startDay]);

  const monthlySuggestion = useMemo(() => {
    if (!store.household || budgetCycle !== "weekly") return null;
    const thisWeekWin = getPeriodWindow("this_week", new Date(), weekStartInfo.startDay);
    const suggestion = detectMonthlySwitchSuggestion({
      budgetCycle,
      memberWeeklyShare: store.household.member_weekly_share,
      transactions: store.transactions,
      weekStartISO: thisWeekWin.startISO,
      weekEndISO: thisWeekWin.endISO,
    });
    if (!suggestion || suggestion.triggerTxId === dismissedMonthlyTxId) return null;
    return suggestion;
  }, [budgetCycle, dismissedMonthlyTxId, store.household, store.transactions, weekStartInfo.startDay]);

  const handleDismissMonthlySuggestion = (txId: string) => {
    setDismissedMonthlyTxId(txId);
    try {
      localStorage.setItem(DISMISSED_MONTHLY_SUGGEST_KEY, txId);
    } catch {
      // Ignore storage errors
    }
  };

  const handleAcceptMonthlySuggestion = async () => {
    if (!monthlySuggestion || !store.household) return;
    const memberCount = Math.max(1, store.members.length);
    const totalMonthly = monthlySuggestion.suggestedShare * memberCount;
    setSwitchingToMonthly(true);
    try {
      await store.updateBudget(totalMonthly, monthlySuggestion.suggestedShare, {
        budgetCycle: "monthly",
        monthStartDay: monthlySuggestion.suggestedMonthStartDay,
      });
      setPeriodKey("this_month");
      showToast(
        `Switched to Monthly budget (${formatTZS(totalMonthly)}/mo · ${formatTZS(monthlySuggestion.suggestedShare)}/member)`,
      );
    } finally {
      setSwitchingToMonthly(false);
    }
  };

  // Pop up notification + toast when weekly spending exceeds budget (deduplicated per week/overage)
  useEffect(() => {
    if (!store.household || store.isDemoMode || weeklyOverspend.amount <= 0) return;
    if (!shouldNotifyOverspend(store.household.id, weeklyOverspend.weekStartISO, weeklyOverspend.amount)) {
      return;
    }
    markOverspendNotified(
      store.household.id,
      weeklyOverspend.weekStartISO,
      weeklyOverspend.amount,
    );
    const title = "Weekly budget exceeded";
    const body = `Overspent by ${formatTZS(weeklyOverspend.amount)} over your ${formatTZS(weeklyOverspend.target)} weekly budget. Tap Budget to review recovery options.`;
    showToast(`Overspent weekly budget by ${formatTZS(weeklyOverspend.amount)}`);
    void notifyHouseholdChange(title, body, { inAppToast: false });
  }, [showToast, store.household, store.isDemoMode, weeklyOverspend]);

  // Completed previous-week on-budget celebration check (requires real spending <= target)
  const lastWeekCongrats = useMemo(() => {
    if (!store.household || store.household.weekly_budget_target <= 0) {
      return {
        qualified: false,
        weekStartISO: "",
        rangeLabel: "",
        spentAmount: 0,
        targetAmount: 0,
        savedAmount: 0,
      };
    }
    const lastWeekWin = getPeriodWindow("last_week", new Date(), weekStartInfo.startDay);
    const lastWeekSum = computePeriodSummary(
      store.transactions,
      store.members,
      store.household.member_weekly_share,
      "last_week",
      new Date(),
      weekStartInfo.startDay,
      store.household.weekly_budget_target,
      store.household.weekly_boosts,
      store.household.week_cycle_start,
    );
    const evalPlan = evaluateOverspendPlan(
      store.household.overspend_plan,
      lastWeekWin.startISO,
      Math.max(1, store.members.length),
    );
    const lastWeekBoost = getBoostForWeek(store.household.weekly_boosts, lastWeekWin.startISO);
    const deduction = evalPlan.status === "active" ? evalPlan.budgetDeduction : 0;
    const effectiveTarget = Math.max(
      0,
      store.household.weekly_budget_target + (lastWeekBoost?.extraTotal ?? 0) - deduction,
    );
    const res = evaluateWeeklyBudgetSuccess(
      lastWeekSum.totalSpent,
      effectiveTarget,
      lastWeekWin.startISO,
    );
    return { ...res, rangeLabel: lastWeekWin.monthLabel };
  }, [store.household, store.members, store.transactions, weekStartInfo.startDay]);

  const [dismissedCongratsWeek, setDismissedCongratsWeek] = useState<string | null>(null);
  const showWeeklyCongratsCard = Boolean(
    store.household &&
      lastWeekCongrats.qualified &&
      dismissedCongratsWeek !== lastWeekCongrats.weekStartISO &&
      !isWeeklyCongratsDismissed(store.household.id, lastWeekCongrats.weekStartISO),
  );

  // Fire once-per-week congratulations notification when last week finished on budget
  useEffect(() => {
    if (!store.household || store.isDemoMode || !lastWeekCongrats.qualified) return;
    if (!shouldNotifyWeeklyCongrats(store.household.id, lastWeekCongrats.weekStartISO)) return;
    markWeeklyCongratsNotified(store.household.id, lastWeekCongrats.weekStartISO);
    void notifyHouseholdChange(
      "Weekly budget goal achieved",
      `Well done! ${store.household.name} stayed within budget last week (${formatTZS(lastWeekCongrats.spentAmount)} of ${formatTZS(lastWeekCongrats.targetAmount)}, saved ${formatTZS(lastWeekCongrats.savedAmount)}).`,
    );
  }, [lastWeekCongrats, store.household, store.isDemoMode]);

  // Pop up notification + toast once per day when any recurring bill is due today or overdue
  useEffect(() => {
    if (!store.household || store.isDemoMode || store.bills.length === 0) return;
    const todayISO = toISODate(new Date());
    const dueNow = store.bills
      .map((bill) => ({ bill, status: getBillDueStatus(bill) }))
      .filter(({ status }) => !status.isPaidThisMonth && status.daysUntilDue <= 0);
    if (dueNow.length === 0) return;

    const fresh = dueNow.filter(({ bill, status }) =>
      shouldNotifyBillDue(
        store.household!.id,
        bill.id,
        status.nextDueDateISO ?? todayISO,
        todayISO,
      ),
    );
    if (fresh.length === 0) return;

    for (const { bill, status } of fresh) {
      markBillDueNotified(
        store.household.id,
        bill.id,
        status.nextDueDateISO ?? todayISO,
        todayISO,
      );
    }

    if (fresh.length === 1) {
      const { bill, status } = fresh[0];
      const title = status.isOverdue ? "Bill overdue" : "Bill due today";
      const body = `${bill.title} (${formatTZS(bill.amount)}) · ${status.statusLabel}. Open Bills to mark paid.`;
      void notifyHouseholdChange(title, body);
    } else {
      const names = fresh
        .slice(0, 3)
        .map(({ bill }) => bill.title)
        .join(", ");
      const title = `${fresh.length} bills need payment`;
      const body = `${names} — open Bills to mark paid.`;
      void notifyHouseholdChange(title, body);
    }
  }, [store.bills, store.household, store.isDemoMode]);

  const handleSelectTab = (tab: ActiveTab) => {
    setActiveTab(tab);
    scrollRef.current?.scrollTo({ top: 0, behavior: "auto" });
  };

  const monthlyRecap = useMemo(
    () => computeMonthlyRecap(store.transactions),
    [store.transactions],
  );

  useEffect(() => {
    if (!store.household?.id) return;
    setInboxLastReadAt(getInboxLastReadAt(store.household.id));
  }, [store.household?.id]);

  const inbox = useMemo(
    () =>
      buildHouseholdInbox({
        currentUserId: store.profile?.id ?? "",
        transactions: store.transactions,
        bills: store.bills,
        needs: store.needs,
        activityLogs: store.activityLogs,
        members: store.members,
        lastReadAtMs: inboxLastReadAt,
      }),
    [
      inboxLastReadAt,
      store.activityLogs,
      store.bills,
      store.members,
      store.needs,
      store.profile?.id,
      store.transactions,
    ],
  );

  const handleMarkInboxRead = useCallback(() => {
    if (!store.household?.id) return;
    setInboxLastReadAt(markInboxRead(store.household.id));
  }, [store.household?.id]);

  const handleSelectInboxItem = (item: InboxItem) => {
    setInboxOpen(false);
    handleMarkInboxRead();
    if (item.budgetSubTab) {
      setBudgetSubTab(item.budgetSubTab);
    }
    handleSelectTab(item.tab);
  };

  const handleOpenAdd = (initialType: TransactionType = "expense") => {
    setEditingTx(null);
    setPrefillDraft(null);
    setModalInitialType(initialType);
    setModalOpen(true);
  };

  const handleOpenEdit = (tx: Transaction) => {
    setEditingTx(tx);
    setPrefillDraft(null);
    setModalInitialType(tx.type);
    setModalOpen(true);
  };

  const handleCloseModal = () => {
    setModalOpen(false);
    setEditingTx(null);
    setPrefillDraft(null);
  };

  const handleAddTransaction = async (
    input: TransactionInput,
    prefill?: TransactionPrefill | null,
  ) => {
    await store.addTransaction(input);
    if (prefill?.needId) {
      await store.toggleNeed(prefill.needId, true);
    }
    if (prefill?.billId) {
      await store.markBillPaid(prefill.billId);
    }
    if (input.type === "expense" && input.funding_source === "own_pocket") {
      showToast(`Recorded ${formatTZS(input.amount)} from own pocket · share credited`);
      return;
    }
    const verb = input.type === "contribution" ? "contribution" : "expense";
    showToast(`Recorded ${formatTZS(input.amount)} ${verb}`);
  };

  const handleUpdateTransaction = async (id: string, input: TransactionInput) => {
    await store.updateTransaction(id, input);
    showToast("Transaction updated");
  };

  const handleDeleteTransaction = async (id: string) => {
    await store.deleteTransaction(id);
    showToast("Transaction removed");
  };

  const handleManualSync = async () => {
    const synced = await store.syncOfflineQueue();
    if (synced > 0) {
      showToast(`Synced ${synced} offline ${synced === 1 ? "entry" : "entries"}`);
      return;
    }
    await store.refresh();
    showToast("Household synced");
  };

  const handleCopyInviteQuick = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      showToast(`Invite code ${code} copied`);
    } catch {
      showToast(`Invite code: ${code}`);
    }
  };

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    const blocked = Boolean(target?.closest("[data-no-tab-swipe]"));
    const t = e.touches[0];
    touchStart.current = { x: t.clientX, y: t.clientY, blocked };
  };

  const handleTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    const start = touchStart.current;
    touchStart.current = null;
    if (!start || start.blocked) return;

    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) < 56 || Math.abs(dx) < Math.abs(dy) * 1.4) return;

    if (dx < 0 && activeIndex < TAB_ORDER.length - 1) {
      handleSelectTab(TAB_ORDER[activeIndex + 1]);
    } else if (dx > 0 && activeIndex > 0) {
      handleSelectTab(TAB_ORDER[activeIndex - 1]);
    }
  };

  if (store.loading) {
    return <LoadingSkeleton onRetry={() => void store.refresh()} />;
  }

  if (!store.profile || store.passwordRecoveryMode) {
    if (!store.passwordRecoveryMode && !pendingJoinCode && authView === "welcome") {
      return (
        <WelcomeScreen
          isSupabaseReady={store.isSupabaseReady}
          onSignUp={() => setAuthView("signup")}
          onSignIn={() => setAuthView("signin")}
          onJoinWithCode={handleStartJoinWithCode}
          onEnterDemo={store.enterDemoMode}
        />
      );
    }

    return (
      <AuthScreen
        isSupabaseReady={store.isSupabaseReady}
        initialMode={authView === "signup" ? "signup" : "signin"}
        passwordRecoveryMode={store.passwordRecoveryMode}
        pendingInviteCode={pendingJoinCode}
        error={store.error}
        onBack={() => {
          setPendingJoinCode(null);
          try {
            sessionStorage.removeItem(PENDING_JOIN_KEY);
          } catch {
            // Ignore storage errors
          }
          setAuthView("welcome");
        }}
        onSignIn={store.signIn}
        onSignUp={store.signUp}
        onSignInWithGoogle={store.signInWithGoogle}
        onSignInWithGoogleIdToken={store.signInWithGoogleIdToken}
        onResetPassword={store.resetPassword}
        onUpdatePassword={store.updatePassword}
        onEnterDemo={store.enterDemoMode}
      />
    );
  }

  if (!store.household || !summary) {
    return (
      <HouseholdOnboarding
        profile={store.profile}
        initialInviteCode={pendingJoinCode}
        error={store.error}
        onCreate={store.createHousehold}
        onJoin={store.joinHousehold}
        onSignOut={store.signOut}
      />
    );
  }

  const periodOption = (key: PeriodKey): MenuEntry => {
    const win = getPeriodWindow(key, new Date(), weekStartInfo.startDay, monthStartDay);
    return {
      label: win.label,
      icon:
        key === periodKey ? (
          <Check className="h-3.5 w-3.5" />
        ) : (
          <Calendar className="h-3.5 w-3.5" />
        ),
      onSelect: () => setPeriodKey(key),
    };
  };

  const periodMenuItems: MenuEntry[] = [
    periodOption("this_week"),
    periodOption("last_week"),
    periodOption("two_weeks_ago"),
    "separator",
    periodOption("this_month"),
    periodOption("last_month"),
  ];

  const isBrandNewHouse = store.transactions.length === 0;

  const activeHeroBoost =
    budgetCycle === "weekly" && periodWindow.kind === "week"
      ? getBoostForWeek(store.household.weekly_boosts, periodWindow.startISO)
      : null;
  const activeHeroEval =
    budgetCycle === "weekly" && periodWindow.kind === "week"
      ? evaluateOverspendPlan(
          store.household.overspend_plan,
          periodWindow.startISO,
          Math.max(1, store.members.length),
        )
      : null;
  const heroBaseTarget =
    budgetCycle === "monthly"
      ? periodWindow.kind === "month"
        ? store.household.weekly_budget_target
        : Math.round(store.household.weekly_budget_target / 4)
      : periodWindow.kind === "month"
        ? store.household.weekly_budget_target * 4
        : store.household.weekly_budget_target + (activeHeroBoost?.extraTotal ?? 0);
  const effectiveHeroTarget = Math.max(
    0,
    heroBaseTarget - (activeHeroEval?.status === "active" ? activeHeroEval.budgetDeduction : 0),
  );

  return (
    <SidebarProvider breakpoint={1024} className="h-dvh overflow-hidden bg-[#F6F5F2]">
      <WebSidebar
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        onOpenAdd={() => handleOpenAdd("expense")}
        onOpenInbox={() => setInboxOpen(true)}
        onOpenVerify={() => {
          setVerifyInitialCode(null);
          setVerifyModalOpen(true);
        }}
        searchQuery={sidebarSearchQuery}
        onSearchChange={setSidebarSearchQuery}
        household={store.household}
        profile={store.profile}
        memberCount={store.members.length}
        transactionCount={store.transactions.length}
        pendingCount={dueSoonBillsCount + pendingNeedsCount}
        unreadCount={inbox.unreadCount}
        isOffline={isOffline}
        realtimeConnected={store.realtimeConnected}
      />

      <SidebarInset className="flex h-full min-w-0 flex-1 flex-col overflow-hidden">
        {/* Responsive Top Header: clean 2-row mobile header (<lg), full-width Glisse Toolbar on desktop (>=lg) */}
        <header className="shrink-0 mx-auto w-full max-w-[1600px] px-4 sm:px-6 lg:px-8 pt-[max(1rem,env(safe-area-inset-top))] lg:pt-5 pb-3">
          {/* Mobile / Tablet Header (<lg) — pl-12 leaves clean room for Glisse's top-left SidebarTrigger */}
          <div className="space-y-2.5 lg:hidden">
            <div className="flex items-center justify-between gap-2 pl-12 min-h-[36px]">
              <div className="min-w-0">
                <h1 className="truncate text-base font-semibold tracking-tight text-[#1C1C1E] leading-tight">
                  {TAB_TITLES[activeTab]}
                </h1>
                <p className="truncate text-xs text-[#52525B]">
                  {store.household.name} · {periodWindow.monthLabel}
                </p>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <Button
                  size="md"
                  aria-label={
                    inbox.unreadCount > 0
                      ? `Notifications (${inbox.unreadCount} unread)`
                      : "Notifications"
                  }
                  onClick={() => setInboxOpen(true)}
                  icon={
                    <span className="relative flex">
                      <Bell className="h-4 w-4" />
                      {inbox.unreadCount > 0 && (
                        <span className="pointer-events-none absolute -top-2 -right-2 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#1C1C1E] px-1 text-[10px] font-semibold text-white tabular-nums">
                          {inbox.unreadCount > 9 ? "9+" : inbox.unreadCount}
                        </span>
                      )}
                    </span>
                  }
                />
                <Button
                  variant="filled"
                  size="md"
                  icon={<Plus className="h-3.5 w-3.5" />}
                  onClick={() => handleOpenAdd("expense")}
                >
                  Record
                </Button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <Glass className="truncate rounded-xl px-3 py-1.5 text-xs font-medium text-[#1C1C1E]">
                  {periodWindow.label}
                </Glass>
                <Menu
                  aria-label="Select period"
                  align="start"
                  icon={<Calendar className="h-4 w-4 text-[#1C1C1E]" />}
                  items={periodMenuItems}
                />
              </div>

              {!store.isDemoMode && (
                <Button
                  size="md"
                  disabled={store.refreshing}
                  onClick={() => void handleManualSync()}
                  icon={
                    <RotateCw
                      className={`h-3.5 w-3.5 ${store.refreshing ? "animate-spin" : ""}`}
                    />
                  }
                >
                  Sync
                </Button>
              )}
            </div>
          </div>

          {/* Desktop macOS-style Floating Glisse Toolbar (>=lg) */}
          <div className="hidden lg:block">
            <Toolbar
              className="w-full"
              items={[
                <ToolbarTitle
                  title={TAB_TITLES[activeTab]}
                  subtitle={`${store.household.name} · ${periodWindow.monthLabel}`}
                />,
                "spacer",
                <Glass className="rounded-xl px-3 py-1.5 text-xs font-medium text-[#1C1C1E]">
                  {periodWindow.label}
                </Glass>,
                <Menu
                  aria-label="Select period"
                  align="end"
                  icon={<Calendar className="h-4 w-4 text-[#1C1C1E]" />}
                  items={periodMenuItems}
                />,
                [
                  {
                    label:
                      inbox.unreadCount > 0
                        ? `Notifications (${inbox.unreadCount} unread)`
                        : "Notifications",
                    icon: (
                      <span className="relative flex">
                        <Bell className="h-4 w-4" />
                        {inbox.unreadCount > 0 && (
                          <span className="pointer-events-none absolute -top-2 -right-2 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#1C1C1E] px-1 text-[10px] font-semibold text-white tabular-nums">
                            {inbox.unreadCount > 9 ? "9+" : inbox.unreadCount}
                          </span>
                        )}
                      </span>
                    ),
                    onSelect: () => setInboxOpen(true),
                  },
                  ...(!store.isDemoMode
                    ? [
                        {
                          label: "Sync household now",
                          icon: (
                            <RotateCw
                              className={`h-4 w-4 ${store.refreshing ? "animate-spin" : ""}`}
                            />
                          ),
                          disabled: store.refreshing,
                          onSelect: () => void handleManualSync(),
                        },
                      ]
                    : []),
                ],
                <Button
                  variant="filled"
                  size="md"
                  icon={<Plus className="h-3.5 w-3.5" />}
                  onClick={() => handleOpenAdd("expense")}
                >
                  Record
                </Button>,
              ]}
            />
          </div>
        </header>

        <div className="mx-auto w-full max-w-[1600px] px-4 sm:px-6 lg:px-8 shrink-0">
          {isOffline && (
            <div className="mb-2 flex items-center gap-2 rounded-xl border border-stone-900/10 bg-white px-3.5 py-2 text-xs font-medium text-[#8F703F]">
              <WifiOff className="h-3.5 w-3.5 shrink-0" />
              <span>Offline — new entries are saved locally and sync when back online</span>
            </div>
          )}

          {store.pendingSyncCount > 0 && !isOffline && (
            <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-[#C6A87C]/40 bg-white px-3.5 py-2 text-xs font-medium text-[#8F703F]">
              <span>
                {store.pendingSyncCount} offline{" "}
                {store.pendingSyncCount === 1 ? "entry" : "entries"} waiting to sync
              </span>
              <button
                type="button"
                onClick={() => void handleManualSync()}
                className="shrink-0 rounded-lg bg-[#1C1C1E] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#2C2C30] cursor-pointer"
              >
                Sync now
              </button>
            </div>
          )}

          {store.error && (
            <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-rose-700/20 bg-rose-50/80 px-3.5 py-2.5 text-xs font-medium text-rose-700">
              <span className="min-w-0">{store.error}</span>
              <div className="flex shrink-0 items-center gap-2">
                {!store.isDemoMode && (
                  <button
                    type="button"
                    onClick={() => void handleManualSync()}
                    className="font-semibold underline cursor-pointer"
                  >
                    Retry
                  </button>
                )}
                <button
                  type="button"
                  onClick={store.clearError}
                  className="font-semibold underline cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Active Screen Container */}
        <div
          ref={scrollRef}
          className="relative flex-1 overflow-y-auto no-scrollbar"
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
        >
          <div className="mx-auto w-full max-w-[1600px] px-4 sm:px-6 lg:px-8 pb-10 lg:pb-12">
            <Suspense
              fallback={
                <div className="py-6 space-y-3">
                  <div className="h-24 animate-pulse rounded-2xl bg-stone-200/70" />
                  <div className="h-36 animate-pulse rounded-2xl bg-stone-200/60" />
                </div>
              }
            >
              {/* Screen 1: Home / Overview — Desktop 2-Column Hero + Forecast, Recent Activity Below */}
              {activeTab === "overview" && (
                <div key="overview" className="keeper-tab-enter space-y-4 lg:space-y-5">
                  {/* Smart Auto-Detect Monthly Switch Suggestion (Liquid Glass Card) */}
                  {monthlySuggestion && (
                    <Glass className="rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-[#1C1C1E] text-[#E4CCA0]">
                          <Sparkles className="h-3.5 w-3.5" />
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#1C1C1E]">
                            Looks like you&apos;re pooling monthly
                          </div>
                          <p className="mt-0.5 text-[11px] leading-snug text-[#52525B] tabular-nums">
                            {monthlySuggestion.contributorName} recorded{" "}
                            <strong className="text-[#1C1C1E]">
                              {formatTZS(monthlySuggestion.detectedAmount)}
                            </strong>
                            . Switch to Monthly ({formatTZS(monthlySuggestion.suggestedShare)}/member ·{" "}
                            {formatTZS(
                              monthlySuggestion.suggestedShare * Math.max(1, store.members.length),
                            )}{" "}
                            total)?
                          </p>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <SoftButton
                          variant="filled"
                          disabled={switchingToMonthly}
                          onClick={() => void handleAcceptMonthlySuggestion()}
                          className="!h-9 text-xs font-medium"
                        >
                          {switchingToMonthly ? "Switching..." : "Switch to Monthly"}
                        </SoftButton>
                        <SoftButton
                          onClick={() =>
                            handleDismissMonthlySuggestion(monthlySuggestion.triggerTxId)
                          }
                          className="!h-9 text-xs font-medium"
                        >
                          Keep Weekly
                        </SoftButton>
                      </div>
                    </Glass>
                  )}

                  {/* Single Priority-Ranked Status Pill */}
                  {weeklyOverspend.amount > 0 ? (
                    <button
                      type="button"
                      onClick={() => {
                        setPeriodKey(budgetCycle === "monthly" ? "this_month" : "this_week");
                        setBudgetSubTab("pool");
                        handleSelectTab("budget");
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-2xl border border-rose-700/20 bg-rose-50/90 px-3.5 py-2.5 text-left text-xs font-medium text-rose-800 cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2 min-w-0">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-700" />
                        <span className="truncate">
                          Overspent {budgetCycle === "monthly" ? "monthly" : "weekly"} budget by{" "}
                          {formatTZS(weeklyOverspend.amount)}
                        </span>
                      </span>
                      <span className="shrink-0 font-semibold text-rose-900">Review</span>
                    </button>
                  ) : dueSoonBillsCount > 0 ? (
                    <button
                      type="button"
                      onClick={() => {
                        setBudgetSubTab("bills");
                        handleSelectTab("budget");
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-2xl border border-stone-900/[0.08] bg-white px-3.5 py-2.5 text-left text-xs font-medium text-[#1C1C1E] cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2 min-w-0">
                        <span className="h-2 w-2 shrink-0 rounded-full bg-[#C6A87C]" />
                        <CalendarClock className="h-3.5 w-3.5 shrink-0 text-[#8F703F]" />
                        <span className="truncate">
                          {dueSoonBillsCount} {dueSoonBillsCount === 1 ? "bill" : "bills"} due soon
                        </span>
                      </span>
                      <span className="shrink-0 text-[#8F703F]">Open</span>
                    </button>
                  ) : newTransactionIds.size > 0 ? (
                    <Glass className="flex items-center justify-between gap-2 rounded-2xl px-3.5 py-2 text-xs">
                      <span className="inline-flex items-center gap-2 font-medium text-[#1C1C1E]">
                        <span className="h-1.5 w-1.5 rounded-full bg-[#C6A87C]" />
                        <span>
                          {newTransactionIds.size}{" "}
                          {newTransactionIds.size === 1
                            ? "new roommate entry"
                            : "new roommate entries"}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={markAllSeen}
                        className="shrink-0 rounded-full bg-[#1C1C1E] px-2.5 py-1 text-[11px] font-medium text-white cursor-pointer"
                      >
                        Mark seen
                      </button>
                    </Glass>
                  ) : showWeeklyCongratsCard ? (
                    <div className="flex items-center justify-between gap-2 rounded-2xl border border-emerald-700/20 bg-emerald-50/85 px-3.5 py-2.5 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          setPeriodKey("this_week");
                          setBudgetSubTab("pool");
                          handleSelectTab("budget");
                        }}
                        className="flex items-center gap-2 min-w-0 text-left cursor-pointer"
                      >
                        <Award className="h-4 w-4 shrink-0 text-emerald-700" />
                        <span className="truncate font-medium text-emerald-900">
                          On budget last week
                          {lastWeekCongrats.savedAmount > 0
                            ? ` · saved ${formatTZS(lastWeekCongrats.savedAmount)}`
                            : ""}
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-label="Dismiss weekly congratulations"
                        onClick={() => {
                          dismissWeeklyCongrats(store.household!.id, lastWeekCongrats.weekStartISO);
                          setDismissedCongratsWeek(lastWeekCongrats.weekStartISO);
                        }}
                        className="rounded-lg p-1 text-emerald-800/70 hover:text-emerald-900 cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : pendingNeedsCount > 0 ? (
                    <button
                      type="button"
                      onClick={() => {
                        setBudgetSubTab("needs");
                        handleSelectTab("budget");
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-2xl border border-stone-900/[0.08] bg-white px-3.5 py-2.5 text-left text-xs font-medium text-[#52525B] cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2 min-w-0">
                        <ShoppingBasket className="h-3.5 w-3.5 shrink-0 text-[#8F703F]" />
                        <span className="truncate">
                          {pendingNeedsCount} house {pendingNeedsCount === 1 ? "need" : "needs"} to
                          restock
                        </span>
                      </span>
                      <span className="shrink-0 text-[#1C1C1E]">View</span>
                    </button>
                  ) : null}

                  {/* Actionable First-Time Household Guide */}
                  {isBrandNewHouse && (
                    <section className="rounded-2xl border border-stone-900/[0.08] bg-white p-4 space-y-3">
                      <div>
                        <h2 className="text-sm font-semibold text-[#1C1C1E]">
                          {store.household.name} is ready
                        </h2>
                        <p className="mt-0.5 text-xs text-[#52525B]">
                          Record your first contribution or share the invite key with your roommates
                        </p>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <SoftButton
                          variant="filled"
                          onClick={() => handleOpenAdd("contribution")}
                          icon={<Plus className="h-3.5 w-3.5" />}
                          className="w-full !h-9 text-xs font-medium"
                        >
                          First contribution
                        </SoftButton>
                        <SoftButton
                          onClick={() => void handleCopyInviteQuick(store.household!.invite_code)}
                          icon={<Copy className="h-3.5 w-3.5" />}
                          className="w-full !h-9 text-xs font-medium"
                        >
                          Copy invite key
                        </SoftButton>
                      </div>
                    </section>
                  )}

                  {/* Desktop 2-Column Hero + Spend Trajectory & Forecast */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-5 items-start">
                    <div className="lg:col-span-6 min-w-0">
                      <HomeHeroCard
                        allTimeBalance={summary.allTimeBalance}
                        totalContributed={summary.effectiveTotalContributed}
                        totalSpent={summary.totalSpent}
                        effectiveTarget={effectiveHeroTarget}
                        appliedAdvanceCredit={summary.appliedAdvanceCredit}
                        reservedForFutureWeeks={summary.reservedForFutureWeeks}
                        periodLabel={periodWindow.label}
                        comparisonLabel={periodWindow.comparisonLabel}
                        spentDeltaPct={summary.spentDeltaPct}
                        memberStatuses={summary.memberStatuses}
                        currentUserId={store.profile.id}
                        onOpenPool={() => {
                          setBudgetSubTab("pool");
                          handleSelectTab("budget");
                        }}
                      />
                    </div>
                    <div className="lg:col-span-6 min-w-0">
                      <HomeInsightsCard
                        categories={summary.categories}
                        transactions={store.transactions}
                        periodWindow={periodWindow}
                        effectiveTarget={effectiveHeroTarget}
                        onOpenLedger={() => handleSelectTab("ledger")}
                      />
                    </div>
                  </div>

                  <TransactionList
                    title="Recent activity"
                    transactions={summary.weekTransactions}
                    currentUserId={store.profile.id}
                    newTransactionIds={newTransactionIds}
                    onEdit={handleOpenEdit}
                    onDelete={handleDeleteTransaction}
                    maxItems={6}
                    onViewAll={() => handleSelectTab("ledger")}
                  />
                </div>
              )}

              {/* Screen 2: Activity (Ledger) */}
              {activeTab === "ledger" && (
                <div key="ledger" className="keeper-tab-enter">
                  <LedgerView
                    householdName={store.household.name}
                    transactions={store.transactions}
                    members={store.members}
                    monthlyRecap={monthlyRecap}
                    currentUserId={store.profile.id}
                    newTransactionIds={newTransactionIds}
                    externalQuery={sidebarSearchQuery}
                    onExternalQueryChange={setSidebarSearchQuery}
                    onEdit={handleOpenEdit}
                    onDelete={handleDeleteTransaction}
                    onExportPdf={handleExportLedgerPdf}
                    onOpenVerifyPdf={() => {
                      setVerifyInitialCode(null);
                      setVerifyModalOpen(true);
                    }}
                  />
                </div>
              )}

            {/* Screen 3: Budget, Recurring Bills & House Needs */}
            {activeTab === "budget" && (
              <div key="budget" className="keeper-tab-enter">
                <BudgetView
                  household={store.household}
                  members={store.members}
                  currentUserId={store.profile.id}
                  weekWindow={periodWindow}
                  summary={summary}
                  subTab={budgetSubTab}
                  onSubTabChange={setBudgetSubTab}
                  weekStartOverride={weekStartOverride}
                  autoStartDay={weekStartInfo.autoDay}
                  onChangeWeekStart={handleChangeWeekStart}
                  needs={store.needs}
                  bills={store.bills}
                  debtPayments={store.debtPayments}
                  billPayments={store.billPayments}
                  onUpdateBudget={store.updateBudget}
                  onUpdateOverspendPlan={async (plan) => {
                    await store.updateOverspendPlan(plan);
                    showToast(plan ? "Overspend recovery plan saved" : "Recovery plan cancelled");
                  }}
                  onUpdateSurplusPlan={async (plan) => {
                    await store.updateSurplusPlan(plan);
                    showToast(
                      plan
                        ? "Leftover applied to lower this week's shares"
                        : "Leftover kept in Cash on hand buffer",
                    );
                  }}
                  onSetWeeklyBoost={async (entry, weekStartISO) => {
                    await store.setWeeklyBoost(entry, weekStartISO);
                    showToast(
                      entry
                        ? `One-time boost (+${formatTZS(entry.extraPerMember)}/member) applied`
                        : "One-time boost cancelled",
                    );
                  }}
                  onAddNeed={async (title, category, options) => {
                    await store.addNeed(title, category, options);
                    showToast("Added to house needs");
                  }}
                  onMarkNeedBought={async (id, options) => {
                    await store.markNeedBought(id, options);
                    showToast("Marked as bought");
                  }}
                  onRecordDebtPayment={async (input) => {
                    const res = await store.recordDebtPayment(input);
                    showToast(
                      res.fullySettled
                        ? "Debt item settled in full"
                        : `Confirmed ${formatTZS(input.amount)} · ${formatTZS(res.remainingAfter)} left`,
                    );
                    return res;
                  }}
                  onToggleNeed={store.toggleNeed}
                  onDeleteNeed={async (id) => {
                    await store.deleteNeed(id);
                    showToast("Item removed");
                  }}
                  onAddBill={async (
                    title,
                    amount,
                    category,
                    dueDay,
                    intervalMonths,
                    paidDateISO,
                    paidMode,
                    paidBy,
                    poolAmountUsed,
                  ) => {
                    await store.addBill(
                      title,
                      amount,
                      category,
                      dueDay,
                      intervalMonths,
                      paidDateISO,
                      paidMode,
                      paidBy,
                      poolAmountUsed,
                    );
                    showToast("Recurring bill saved");
                  }}
                  onMarkBillPaid={async (id, paidDateISO, paidMode, paidBy, poolAmountUsed) => {
                    await store.markBillPaid(id, paidDateISO, paidMode, paidBy, poolAmountUsed);
                    showToast("Bill payment saved");
                  }}
                  onDeleteBill={async (id) => {
                    await store.deleteBill(id);
                    showToast("Bill removed");
                  }}
                />
              </div>
            )}

            {/* Screen 4: Household */}
            {activeTab === "household" && (
              <div key="household" className="keeper-tab-enter">
                <HouseholdView
                  household={store.household}
                  profile={store.profile}
                  members={store.members}
                  transactions={store.transactions}
                  bills={store.bills}
                  needs={store.needs}
                  debtPayments={store.debtPayments}
                  activityLogs={store.activityLogs}
                  householdLoans={store.householdLoans}
                  householdLoanRepayments={store.householdLoanRepayments}
                  poolCashAvailable={Math.max(0, summary?.allTimeBalance ?? 0)}
                  isDemoMode={store.isDemoMode}
                  realtimeConnected={store.realtimeConnected}
                  onRenameHousehold={store.renameHousehold}
                  onPromoteMember={store.promoteMember}
                  onRemoveMember={store.removeMember}
                  onRegenerateInviteCode={store.regenerateInviteCode}
                  onRecordDebtPayment={async (input) => {
                    const res = await store.recordDebtPayment(input);
                    showToast(
                      res.fullySettled
                        ? "Balance settled in full"
                        : `Confirmed ${formatTZS(input.amount)} · ${formatTZS(res.remainingAfter)} left`,
                    );
                  }}
                  onRequestHouseholdLoan={async (input) => {
                    await store.requestHouseholdLoan(input);
                    showToast("Loan request sent");
                  }}
                  onDecideHouseholdLoan={async (loanId, approve) => {
                    await store.decideHouseholdLoan(loanId, approve);
                    showToast(approve ? "Loan approved and disbursed" : "Loan request declined");
                  }}
                  onRequestHouseholdLoanRepayment={async (loanId, amount, note) => {
                    await store.requestHouseholdLoanRepayment(loanId, amount, note);
                    showToast("Repayment sent for receipt confirmation");
                  }}
                  onDecideHouseholdLoanRepayment={async (repaymentId, confirm) => {
                    await store.decideHouseholdLoanRepayment(repaymentId, confirm);
                    showToast(confirm ? "Repayment confirmed" : "Repayment rejected");
                  }}
                  onCancelHouseholdLoanRepayment={async (repaymentId) => {
                    await store.cancelHouseholdLoanRepayment(repaymentId);
                    showToast("Pending repayment cancelled");
                  }}
                />
              </div>
            )}

            {/* Screen 5: Account & Support */}
            {activeTab === "account" && (
              <div key="account" className="keeper-tab-enter">
                <AccountView
                  profile={store.profile}
                  householdName={store.household.name}
                  memberRole={
                    store.members.find((m) => m.user_id === store.profile?.id)?.role ?? "member"
                  }
                  isDemoMode={store.isDemoMode}
                  onUpdateProfile={store.updateProfile}
                  onUpdatePassword={store.updatePassword}
                  onLeaveHousehold={store.leaveHousehold}
                  onDeleteAccount={store.deleteAccount}
                  onSignOut={store.signOut}
                  onSignOutOtherDevices={async () => {
                    await store.signOutOtherDevices();
                    showToast("Signed out all other devices");
                  }}
                  onExportEncryptedBackup={async (passphrase) => {
                    const content = await createEncryptedKeeperBackup(
                      {
                        profile: store.profile!,
                        household: store.household!,
                        members: store.members,
                        transactions: store.transactions,
                        needs: store.needs,
                        bills: store.bills,
                        billPayments: store.billPayments,
                      },
                      passphrase,
                    );
                    const filename = buildKeeperBackupFilename(store.household!.name);
                    const delivery = await exportKeeperBackupFile(content, filename);
                    showToast(`Encrypted backup saved (${filename})`);
                    return { filename, savedToDownloads: delivery.savedToDownloads };
                  }}
                  onRestoreBackup={async (payload) => {
                    const res = await store.restoreFromKeeperBackup(payload);
                    const total = res.restoredTransactions + res.restoredNeeds + res.restoredBills;
                    showToast(
                      total > 0
                        ? `Restored ${total} missing ${total === 1 ? "record" : "records"}`
                        : "Backup already matches household",
                    );
                    return res;
                  }}
                  onSubmitFeedback={store.submitAppFeedback}
                />
              </div>
            )}
          </Suspense>
          </div>
        </div>
      </SidebarInset>

      {/* Floating Glisse Liquid Glass Toast Feedback */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          data-theme="dark"
          className="keeper-dock pointer-events-none fixed bottom-5 left-1/2 z-50 -translate-x-1/2 px-4"
        >
          <Glass className="inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-medium text-white shadow-xl whitespace-nowrap">
            <CheckCircle2 className="h-3.5 w-3.5 text-[#E4CCA0] shrink-0" />
            <span>{toastMessage}</span>
          </Glass>
        </div>
      )}

      {/* Lazy-loaded Modals (mounted only when open) */}
      <Suspense fallback={null}>
        {modalOpen && (
          <AddTransactionModal
            open={modalOpen}
            initialType={modalInitialType}
            prefillDraft={prefillDraft}
            members={store.members}
            transactions={store.transactions}
            currentUserId={store.profile.id}
            editingTransaction={editingTx}
            onClose={handleCloseModal}
            onSubmit={handleAddTransaction}
            onUpdate={handleUpdateTransaction}
          />
        )}
        {inboxOpen && (
          <NotificationsInboxModal
            open={inboxOpen}
            items={inbox.items}
            unreadCount={inbox.unreadCount}
            onClose={() => setInboxOpen(false)}
            onMarkAllRead={handleMarkInboxRead}
            onSelectItem={handleSelectInboxItem}
          />
        )}
        {verifyModalOpen && (
          <StatementVerifyModal
            open={verifyModalOpen}
            initialCode={verifyInitialCode}
            householdName={store.household.name}
            onVerify={store.verifyStatementCode}
            onClose={() => {
              setVerifyModalOpen(false);
              setVerifyInitialCode(null);
            }}
          />
        )}
      </Suspense>
    </SidebarProvider>
  );
}

export default App;
