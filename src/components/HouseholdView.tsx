import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Button, Dialog, Input, Modal } from "glisse";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  History,
  KeyRound,
  Link2,
  Pencil,
  QrCode,
  RefreshCw,
  Share2,
  ShieldPlus,
  UserMinus,
} from "lucide-react";
import {
  computeMemberTotals,
  computeWhoOwesWhom,
  type MemberTotalSummary,
  type PairwiseSettlement,
} from "../lib/analytics";
import { formatTZS, getInitials } from "../lib/format";
import { generateQrMatrix } from "../lib/qr";
import type {
  DebtPayment,
  Household,
  HouseholdActivityLog,
  HouseholdLoan,
  HouseholdLoanRepayment,
  HouseholdMember,
  HouseholdNeed,
  Profile,
  RecurringBill,
  Transaction,
} from "../types";
import { HouseholdLoans } from "./HouseholdLoans";
import { SoftButton, SoftInput, SoftSegmented } from "./LightControls";

const KEEPER_WEB_ORIGIN = "https://keeper-olive.vercel.app";

interface HouseholdViewProps {
  household: Household;
  profile: Profile;
  members: HouseholdMember[];
  transactions: Transaction[];
  bills: RecurringBill[];
  needs: HouseholdNeed[];
  debtPayments?: DebtPayment[];
  householdLoans: HouseholdLoan[];
  householdLoanRepayments: HouseholdLoanRepayment[];
  poolCashAvailable: number;
  activityLogs?: HouseholdActivityLog[];
  isDemoMode: boolean;
  realtimeConnected: boolean;
  keyPassOpen?: boolean;
  onKeyPassOpenChange?: (open: boolean) => void;
  onRenameHousehold: (newName: string) => Promise<void>;
  onPromoteMember: (userId: string) => Promise<void>;
  onRemoveMember: (userId: string) => Promise<void>;
  onRegenerateInviteCode: () => Promise<void>;
  onRecordDebtPayment: (input: {
    fromUserId: string;
    toUserId: string;
    amount: number;
    billIds: string[];
    needIds: string[];
  }) => Promise<void>;
  onRequestHouseholdLoan: (input: {
    source: "pool" | "member";
    lenderUserId: string | null;
    amount: number;
    purpose: string;
  }) => Promise<void>;
  onDecideHouseholdLoan: (loanId: string, approve: boolean) => Promise<void>;
  onRequestHouseholdLoanRepayment: (
    loanId: string,
    amount: number,
    note?: string,
  ) => Promise<void>;
  onDecideHouseholdLoanRepayment: (repaymentId: string, confirm: boolean) => Promise<void>;
  onCancelHouseholdLoanRepayment: (repaymentId: string) => Promise<void>;
}

export function HouseholdView({
  household,
  profile,
  members,
  transactions,
  bills,
  needs,
  debtPayments = [],
  householdLoans,
  householdLoanRepayments,
  poolCashAvailable,
  activityLogs = [],
  isDemoMode,
  realtimeConnected,
  keyPassOpen: controlledKeyPassOpen,
  onKeyPassOpenChange,
  onRenameHousehold,
  onPromoteMember,
  onRemoveMember,
  onRegenerateInviteCode,
  onRecordDebtPayment,
  onRequestHouseholdLoan,
  onDecideHouseholdLoan,
  onRequestHouseholdLoanRepayment,
  onDecideHouseholdLoanRepayment,
  onCancelHouseholdLoanRepayment,
}: HouseholdViewProps) {
  const [internalKeyPassOpen, setInternalKeyPassOpen] = useState(false);
  const keyPassOpen = controlledKeyPassOpen ?? internalKeyPassOpen;
  const setKeyPassOpen = (next: boolean) => {
    setInternalKeyPassOpen(next);
    onKeyPassOpenChange?.(next);
  };

  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [showQr, setShowQr] = useState(true);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [rotating, setRotating] = useState(false);

  // Unified Member Totals & Detail Sheet
  const [totalsScope, setTotalsScope] = useState<"all_time" | "this_month">("all_time");
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [copiedMemberId, setCopiedMemberId] = useState<string | null>(null);

  const [activeSettlement, setActiveSettlement] = useState<PairwiseSettlement | null>(null);
  const [payAmountInput, setPayAmountInput] = useState("");
  const [submittingPayback, setSubmittingPayback] = useState(false);

  // Admin: Rename household & Activity Log modals
  const [renameOpen, setRenameOpen] = useState(false);
  const [houseNameInput, setHouseNameInput] = useState(household.name);
  const [savingHouseName, setSavingHouseName] = useState(false);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [busyMemberId, setBusyMemberId] = useState<string | null>(null);
  const [activityLogOpen, setActivityLogOpen] = useState(false);

  useEffect(() => {
    setHouseNameInput(household.name);
  }, [household.name]);

  const isAdmin = members.some((m) => m.user_id === profile.id && m.role === "admin");

  const memberTotals = useMemo(
    () => computeMemberTotals(members, transactions, bills, needs, totalsScope, undefined, debtPayments),
    [bills, debtPayments, members, needs, totalsScope, transactions],
  );

  const selectedMemberSummary = useMemo(
    () => memberTotals.find((row) => row.member.user_id === selectedMemberId) ?? null,
    [memberTotals, selectedMemberId],
  );

  const settlements = useMemo(
    () => computeWhoOwesWhom(members, bills, needs, debtPayments),
    [bills, debtPayments, members, needs],
  );

  const parsedPayAmount = Math.round(Number(payAmountInput.replace(/,/g, "").trim()));
  const isPayAmountValid =
    activeSettlement !== null &&
    Number.isFinite(parsedPayAmount) &&
    parsedPayAmount > 0 &&
    parsedPayAmount <= activeSettlement.amount;

  const handleConfirmDebtPayment = async () => {
    if (!activeSettlement || !isPayAmountValid) return;
    setSubmittingPayback(true);
    try {
      await onRecordDebtPayment({
        fromUserId: activeSettlement.from.user_id,
        toUserId: activeSettlement.to.user_id,
        amount: parsedPayAmount,
        billIds: activeSettlement.billIds,
        needIds: activeSettlement.needIds,
      });
      setActiveSettlement(null);
      setPayAmountInput("");
    } finally {
      setSubmittingPayback(false);
    }
  };

  const copyMemberStatement = async (summary: MemberTotalSummary) => {
    const scopeTitle = totalsScope === "this_month" ? "This month" : "All time";
    const lines = [
      `${household.name} — ${summary.member.profile.full_name} (${scopeTitle})`,
      `Total paid: ${formatTZS(summary.totalPaid)}`,
      `• Weekly pool: ${formatTZS(summary.contributionsPaid)}`,
      `• Bills: ${formatTZS(summary.billsPaid)}`,
      `• Needs: ${formatTZS(summary.needsPaid)}`,
    ];
    if (summary.netPayback > 0) {
      lines.push(`Pending payback: Owed ${formatTZS(summary.netPayback)} back`);
    } else if (summary.netPayback < 0) {
      lines.push(`Pending payback: Owes ${formatTZS(Math.abs(summary.netPayback))}`);
    }
    if (summary.items.length > 0) {
      lines.push("", "Breakdown:");
      for (const it of summary.items.slice(0, 15)) {
        const tag =
          it.source === "contribution" ? "Pool" : it.source === "bill" ? "Bill" : "Need";
        lines.push(`- [${tag}] ${it.label}: ${formatTZS(it.amount)}`);
      }
    }
    const text = lines.join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMemberId(summary.member.user_id);
      setTimeout(() => setCopiedMemberId(null), 2200);
    } catch {
      if (navigator.share) {
        await navigator
          .share({ title: `${summary.member.profile.full_name} Statement`, text })
          .catch(() => {});
      }
    }
  };

  const inviteUrl = `${KEEPER_WEB_ORIGIN}/?join=${encodeURIComponent(household.invite_code)}`;
  const qrMatrix = useMemo(
    () => (keyPassOpen && showQr ? generateQrMatrix(inviteUrl) : null),
    [inviteUrl, keyPassOpen, showQr],
  );

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(household.invite_code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // Ignore clipboard errors
    }
  };

  const copyInviteLink = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      if (navigator.share) {
        await navigator
          .share({
            title: `Join ${household.name} on Keeper`,
            text: `Join our shared household budget on Keeper using code ${household.invite_code}`,
            url: inviteUrl,
          })
          .catch(() => {});
      }
    }
  };

  const handleRotate = async () => {
    setRotating(true);
    try {
      await onRegenerateInviteCode();
      setConfirmRotate(false);
    } finally {
      setRotating(false);
    }
  };

  const handleRenameSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!houseNameInput.trim()) return;
    setSavingHouseName(true);
    try {
      await onRenameHousehold(houseNameInput);
      setRenameOpen(false);
    } finally {
      setSavingHouseName(false);
    }
  };

  const handlePromote = async (userId: string) => {
    setBusyMemberId(userId);
    try {
      await onPromoteMember(userId);
    } finally {
      setBusyMemberId(null);
    }
  };

  const handleRemove = async (userId: string) => {
    setBusyMemberId(userId);
    try {
      await onRemoveMember(userId);
      setConfirmRemoveId(null);
      setSelectedMemberId(null);
    } finally {
      setBusyMemberId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* 1. Settle Up ("Who owes whom") — Primary Top Position */}
      <section className="rounded-2xl border border-stone-900/[0.08] bg-white p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#1C1C1E]">Settle up</h2>
            <p className="text-xs text-[#8E8E93] mt-0.5">
              Net balance from 1-member bills and house needs
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F6F5F2] px-2.5 py-1 text-[11px] font-medium text-[#52525B]">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                isDemoMode
                  ? "bg-[#C6A87C]"
                  : realtimeConnected
                    ? "bg-emerald-600"
                    : "bg-stone-400"
              }`}
            />
            {isDemoMode ? "Demo" : realtimeConnected ? "Live" : "Synced"}
          </span>
        </div>

        {settlements.length === 0 ? (
          <div className="flex items-center gap-3 rounded-xl bg-[#F6F5F2] px-3.5 py-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-700/10 text-emerald-700">
              <CheckCircle2 className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-medium text-[#1C1C1E]">All settled up</div>
              <div className="text-xs text-[#8E8E93]">Nobody owes anyone right now</div>
            </div>
          </div>
        ) : (
          <div className="divide-y divide-stone-900/[0.06]">
            {settlements.map((s) => {
              const key = `${s.from.user_id}->${s.to.user_id}`;
              return (
                <div key={key} className="py-2.5 first:pt-0 last:pb-0 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-sm font-medium text-[#1C1C1E]">
                        <span className="truncate">{s.from.profile.full_name.split(" ")[0]}</span>
                        <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[#8F703F]" />
                        <span className="truncate">{s.to.profile.full_name.split(" ")[0]}</span>
                      </div>
                      <div className="mt-0.5 text-xs text-[#8E8E93] tabular-nums">
                        <strong className="font-semibold text-[#1C1C1E]">
                          {formatTZS(s.amount)}
                        </strong>
                        {s.paidAmount > 0
                          ? ` left · ${formatTZS(s.paidAmount)} paid`
                          : ` · ${s.itemCount} ${s.itemCount === 1 ? "item" : "items"}`}
                      </div>
                    </div>
                    {s.to.user_id === profile.id ? (
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSettlement(s);
                          setPayAmountInput(String(s.amount));
                        }}
                        className="shrink-0 rounded-full bg-[#1C1C1E] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#2C2C30] transition-colors cursor-pointer"
                      >
                        Settle
                      </button>
                    ) : (
                      <span className="shrink-0 rounded-full bg-[#F6F5F2] px-2.5 py-1 text-[11px] font-medium text-[#8E8E93]">
                        {s.to.profile.full_name.split(" ")[0]} confirms
                      </span>
                    )}
                  </div>
                  {s.payments.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {s.payments.slice(0, 3).map((p) => (
                        <span
                          key={p.id}
                          className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800 tabular-nums"
                        >
                          <Check className="h-2.5 w-2.5" />
                          {formatTZS(p.amount)} ·{" "}
                          {new Date(p.created_at).toLocaleDateString("en-US", {
                            month: "short",
                            day: "numeric",
                          })}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 2. Borrow & Repay (Active Loans + Sheet Request) */}
      <HouseholdLoans
        household={household}
        profile={profile}
        members={members}
        loans={householdLoans}
        repayments={householdLoanRepayments}
        poolCashAvailable={poolCashAvailable}
        onRequestLoan={onRequestHouseholdLoan}
        onDecideLoan={onDecideHouseholdLoan}
        onRequestRepayment={onRequestHouseholdLoanRepayment}
        onDecideRepayment={onDecideHouseholdLoanRepayment}
        onCancelRepayment={onCancelHouseholdLoanRepayment}
      />

      {/* 3. Unified Roommates & Totals Card */}
      <section className="rounded-2xl border border-stone-900/[0.08] bg-white p-4 space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-[#1C1C1E]">Roommates</h3>
            <p className="text-xs text-[#8E8E93] mt-0.5">
              Tap a member for breakdown &amp; options
            </p>
          </div>
          <span className="font-mono text-xs text-[#8E8E93]">{members.length}</span>
        </div>

        <SoftSegmented
          value={totalsScope}
          onValueChange={(v) => setTotalsScope(v as "all_time" | "this_month")}
          items={[
            { value: "all_time", label: "All time" },
            { value: "this_month", label: "This month" },
          ]}
        />

        <div className="divide-y divide-stone-900/[0.06]">
          {memberTotals.map((row) => {
            const isSelf = row.member.user_id === profile.id;
            return (
              <button
                key={row.member.user_id}
                type="button"
                onClick={() => setSelectedMemberId(row.member.user_id)}
                className="flex w-full items-center justify-between gap-2 py-3 first:pt-1 last:pb-0 text-left transition-opacity active:opacity-75 cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white"
                    style={{ backgroundColor: row.member.profile.avatar_color }}
                  >
                    {getInitials(row.member.profile.full_name)}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-medium text-[#1C1C1E]">
                        {row.member.profile.full_name}
                      </span>
                      {isSelf && <span className="text-xs text-[#8E8E93]">(You)</span>}
                      {row.member.role === "admin" && (
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#C6A87C]" />
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#8E8E93] tabular-nums truncate">
                      {row.netPayback !== 0 ? (
                        <span
                          className={
                            row.netPayback > 0
                              ? "font-medium text-emerald-700"
                              : "font-medium text-[#8F703F]"
                          }
                        >
                          {row.netPayback > 0
                            ? `Owed ${formatTZS(row.netPayback)}`
                            : `Owes ${formatTZS(Math.abs(row.netPayback))}`}
                        </span>
                      ) : (
                        <>
                          Pool {formatTZS(row.contributionsPaid)} · Bills {formatTZS(row.billsPaid)}
                        </>
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="text-sm font-semibold text-[#1C1C1E] tabular-nums">
                    {formatTZS(row.totalPaid)}
                  </span>
                  <ChevronRight className="h-4 w-4 text-[#8E8E93]" />
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 4. House Utilities: Key Pass, Rename, Activity Log */}
      <section className="rounded-2xl border border-stone-900/[0.08] bg-white overflow-hidden divide-y divide-stone-900/[0.06]">
        <button
          type="button"
          onClick={() => setKeyPassOpen(true)}
          className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left hover:bg-[#F6F5F2]/70 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-3 min-w-0">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#1C1C1E] text-[#E4CCA0]">
              <KeyRound className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="text-sm font-medium text-[#1C1C1E]">House key pass</div>
              <div className="text-xs text-[#8E8E93] font-mono">{household.invite_code}</div>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 shrink-0 text-[#8E8E93]" />
        </button>

        {isAdmin && (
          <button
            type="button"
            onClick={() => setRenameOpen(true)}
            className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left hover:bg-[#F6F5F2]/70 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F6F5F2] text-[#52525B]">
                <Pencil className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <div className="text-sm font-medium text-[#1C1C1E]">Rename house</div>
                <div className="text-xs text-[#8E8E93] truncate">{household.name}</div>
              </div>
            </div>
            <ChevronRight className="h-4 w-4 shrink-0 text-[#8E8E93]" />
          </button>
        )}

        <button
          type="button"
          onClick={() => setActivityLogOpen(true)}
          className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left hover:bg-[#F6F5F2]/70 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-3 min-w-0">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F6F5F2] text-[#8F703F]">
              <History className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="text-sm font-medium text-[#1C1C1E]">Activity log</div>
              <div className="text-xs text-[#8E8E93]">Edits, deletions &amp; house changes</div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {activityLogs.length > 0 && (
              <span className="rounded-md bg-[#F6F5F2] px-1.5 py-0.5 font-mono text-[11px] text-[#52525B]">
                {activityLogs.length}
              </span>
            )}
            <ChevronRight className="h-4 w-4 text-[#8E8E93]" />
          </div>
        </button>
      </section>

      {/* Apple Wallet-Style Obsidian & Brass House Key Pass Modal */}
      {keyPassOpen && (
        <Modal
          open
          onOpenChange={setKeyPassOpen}
          title="House key pass"
        >
          <div className="space-y-4">
            <div
              data-keeper-hero
              className="rounded-2xl border border-[#C6A87C]/30 bg-[#1C1C1E] p-5 text-white space-y-4"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5 text-xs text-stone-400">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#E4CCA0]" />
                    <span>{household.name}</span>
                  </div>
                  <div className="mt-1 font-mono text-xl font-semibold tracking-wider text-[#E4CCA0] tabular-nums">
                    {household.invite_code}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowQr((v) => !v)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 text-xs font-medium text-white hover:bg-white/15 cursor-pointer"
                >
                  <QrCode className="h-3.5 w-3.5 text-[#E4CCA0]" />
                  <span>{showQr ? "Hide QR" : "Show QR"}</span>
                </button>
              </div>

              {showQr && qrMatrix && (
                <div
                  data-keep-light
                  className="flex flex-col items-center rounded-xl bg-white p-3.5 text-[#1C1C1E]"
                >
                  <svg
                    viewBox={`0 0 ${qrMatrix.length + 8} ${qrMatrix.length + 8}`}
                    className="h-44 w-44"
                    shapeRendering="crispEdges"
                    role="img"
                    aria-label={`QR code to join ${household.name}`}
                  >
                    <rect width={qrMatrix.length + 8} height={qrMatrix.length + 8} fill="#FFFFFF" />
                    {qrMatrix.map((row, r) =>
                      row.map((dark, c) =>
                        dark ? (
                          <rect
                            key={`${r}-${c}`}
                            x={c + 4}
                            y={r + 4}
                            width={1}
                            height={1}
                            fill="#1C1C1E"
                          />
                        ) : null,
                      ),
                    )}
                  </svg>
                  <p className="mt-2 text-[11px] font-medium text-[#52525B]">
                    Scan with phone camera to join {household.name}
                  </p>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void copyCode()}
                  className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-3 text-xs font-medium text-white hover:bg-white/15 cursor-pointer"
                >
                  {copiedCode ? (
                    <Check className="h-3.5 w-3.5 text-[#E4CCA0]" />
                  ) : (
                    <Copy className="h-3.5 w-3.5 text-[#E4CCA0]" />
                  )}
                  <span>{copiedCode ? "Copied" : "Copy code"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void copyInviteLink()}
                  className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-[#E4CCA0] px-3 text-xs font-semibold text-[#1C1C1E] hover:bg-[#D5B98A] cursor-pointer"
                >
                  {copiedLink ? <Check className="h-3.5 w-3.5" /> : <Link2 className="h-3.5 w-3.5" />}
                  <span>{copiedLink ? "Link copied" : "Copy link"}</span>
                </button>
              </div>
            </div>

            {isAdmin && (
              <div className="rounded-xl bg-[#F6F5F2] p-3">
                {confirmRotate ? (
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-[#52525B]">Replace current invite code?</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setConfirmRotate(false)}
                        className="rounded-lg bg-white px-2.5 py-1 font-medium text-[#52525B] border border-stone-900/10 cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={rotating}
                        onClick={() => void handleRotate()}
                        className="rounded-lg bg-[#1C1C1E] px-2.5 py-1 font-medium text-white disabled:opacity-50 cursor-pointer"
                      >
                        {rotating ? "Rotating..." : "Confirm"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmRotate(true)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#52525B] hover:text-[#1C1C1E] cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Rotate invite code (stops the old one)</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* Member Detail Modal (Breakdown + Statement + Admin Controls) */}
      {selectedMemberSummary && (
        <Modal
          open
          onOpenChange={(next) => {
            if (!next) setSelectedMemberId(null);
          }}
          title={selectedMemberSummary.member.profile.full_name}
        >
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3 rounded-2xl bg-[#F6F5F2] p-3.5">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white"
                  style={{ backgroundColor: selectedMemberSummary.member.profile.avatar_color }}
                >
                  {getInitials(selectedMemberSummary.member.profile.full_name)}
                </div>
                <div className="min-w-0">
                  <div className="truncate text-xs text-[#8E8E93]">
                    {selectedMemberSummary.member.profile.email}
                  </div>
                  <div className="mt-0.5 text-lg font-bold text-[#1C1C1E] tabular-nums">
                    {formatTZS(selectedMemberSummary.totalPaid)}
                  </div>
                </div>
              </div>
              <span className="shrink-0 rounded-full bg-white px-2.5 py-1 text-[11px] font-medium text-[#52525B] border border-stone-900/[0.08]">
                {selectedMemberSummary.member.role === "admin" ? "Admin" : "Member"}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-[#F6F5F2] p-2.5">
                <div className="text-[10px] text-[#8E8E93]">Pool</div>
                <div className="mt-0.5 text-xs font-semibold text-[#1C1C1E] tabular-nums">
                  {formatTZS(selectedMemberSummary.contributionsPaid)}
                </div>
              </div>
              <div className="rounded-xl bg-[#F6F5F2] p-2.5">
                <div className="text-[10px] text-[#8E8E93]">Bills</div>
                <div className="mt-0.5 text-xs font-semibold text-[#1C1C1E] tabular-nums">
                  {formatTZS(selectedMemberSummary.billsPaid)}
                </div>
              </div>
              <div className="rounded-xl bg-[#F6F5F2] p-2.5">
                <div className="text-[10px] text-[#8E8E93]">Needs</div>
                <div className="mt-0.5 text-xs font-semibold text-[#1C1C1E] tabular-nums">
                  {formatTZS(selectedMemberSummary.needsPaid)}
                </div>
              </div>
            </div>

            {selectedMemberSummary.items.length > 0 && (
              <div className="rounded-2xl border border-stone-900/[0.08] bg-white p-3 space-y-1.5 max-h-48 overflow-y-auto no-scrollbar">
                {selectedMemberSummary.items.map((item, idx) => (
                  <div
                    key={`${item.source}-${idx}`}
                    className="flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0 flex items-center gap-1.5">
                      <span className="shrink-0 rounded bg-[#F6F5F2] px-1.5 py-0.5 font-mono text-[10px] text-[#52525B]">
                        {item.source === "contribution"
                          ? "Pool"
                          : item.source === "bill"
                            ? "Bill"
                            : "Need"}
                      </span>
                      <span className="truncate text-[#1C1C1E]">{item.label}</span>
                    </div>
                    <span className="shrink-0 font-medium text-[#1C1C1E] tabular-nums">
                      {formatTZS(item.amount)}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <SoftButton
              onClick={() => void copyMemberStatement(selectedMemberSummary)}
              icon={
                copiedMemberId === selectedMemberSummary.member.user_id ? (
                  <Check className="h-3.5 w-3.5 text-emerald-700" />
                ) : (
                  <Share2 className="h-3.5 w-3.5" />
                )
              }
              className="w-full"
            >
              {copiedMemberId === selectedMemberSummary.member.user_id
                ? "Copied for WhatsApp"
                : "Copy statement"}
            </SoftButton>

            {isAdmin && selectedMemberSummary.member.user_id !== profile.id && (
              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-stone-900/[0.06]">
                {selectedMemberSummary.member.role !== "admin" && (
                  <SoftButton
                    disabled={busyMemberId === selectedMemberSummary.member.user_id}
                    onClick={() => void handlePromote(selectedMemberSummary.member.user_id)}
                    icon={<ShieldPlus className="h-3.5 w-3.5" />}
                    className="w-full"
                  >
                    Make admin
                  </SoftButton>
                )}
                <SoftButton
                  variant="destructive"
                  disabled={busyMemberId === selectedMemberSummary.member.user_id}
                  onClick={() => setConfirmRemoveId(selectedMemberSummary.member.user_id)}
                  icon={<UserMinus className="h-3.5 w-3.5" />}
                  className={
                    selectedMemberSummary.member.role === "admin" ? "col-span-2 w-full" : "w-full"
                  }
                >
                  Remove
                </SoftButton>
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* Rename Household Modal */}
      {renameOpen && (
        <Modal open onOpenChange={setRenameOpen} title="Rename house">
          <form onSubmit={(e) => void handleRenameSubmit(e)} className="space-y-3.5">
            <SoftInput
              type="text"
              maxLength={80}
              value={houseNameInput}
              onValueChange={setHouseNameInput}
              placeholder="Household name"
              required
            />
            <SoftButton type="submit" variant="filled" disabled={savingHouseName} className="w-full">
              {savingHouseName ? "Saving..." : "Save name"}
            </SoftButton>
          </form>
        </Modal>
      )}

      {/* Activity Log Modal */}
      {activityLogOpen && (
        <Modal open onOpenChange={setActivityLogOpen} title="Activity log">
          {activityLogs.length === 0 ? (
            <p className="py-6 text-center text-xs text-[#8E8E93]">
              No edits or changes recorded yet. Updates to entries, budgets, bills, and members will
              appear here automatically.
            </p>
          ) : (
            <div className="divide-y divide-stone-900/[0.06] max-h-96 overflow-y-auto no-scrollbar">
              {activityLogs.slice(0, 40).map((log) => (
                <div key={log.id} className="py-2.5 first:pt-0 last:pb-0 space-y-0.5">
                  <div className="text-xs font-medium text-[#1C1C1E] leading-snug">
                    {log.summary}
                  </div>
                  <div className="text-[11px] text-[#8E8E93]">
                    {log.actor_name} ·{" "}
                    {new Date(log.created_at).toLocaleString("en-US", {
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Modal>
      )}

      {/* Confirm Settlement Dialog */}
      <Dialog
        open={activeSettlement !== null}
        dismissible={!submittingPayback}
        onOpenChange={(next) => {
          if (!next && !submittingPayback) {
            setActiveSettlement(null);
            setPayAmountInput("");
          }
        }}
        title={
          activeSettlement
            ? `Confirm payback from ${activeSettlement.from.profile.full_name.split(" ")[0]}`
            : "Confirm payback"
        }
        description={
          activeSettlement
            ? `Owes ${formatTZS(activeSettlement.amount)} remaining${
                activeSettlement.paidAmount > 0
                  ? ` (${formatTZS(activeSettlement.paidAmount)} already paid)`
                  : ""
              }. Confirm the full balance or enter a partial amount.`
            : undefined
        }
        actions={
          <>
            <Button
              size="lg"
              disabled={submittingPayback}
              onClick={() => {
                setActiveSettlement(null);
                setPayAmountInput("");
              }}
            >
              Cancel
            </Button>
            <Button
              size="lg"
              variant="filled"
              disabled={submittingPayback || !isPayAmountValid}
              onClick={() => void handleConfirmDebtPayment()}
            >
              {submittingPayback
                ? "Saving..."
                : isPayAmountValid
                  ? `Confirm ${formatTZS(parsedPayAmount)}`
                  : "Confirm"}
            </Button>
          </>
        }
      >
        {activeSettlement && (
          <div className="space-y-2.5">
            <Input
              size="lg"
              type="number"
              inputMode="numeric"
              min={1}
              max={activeSettlement.amount}
              value={payAmountInput}
              onValueChange={setPayAmountInput}
              placeholder="Amount in TZS"
            />
            {activeSettlement.amount >= 1000 && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPayAmountInput(String(activeSettlement.amount))}
                  className="rounded-lg border border-stone-900/10 bg-[#F6F5F2] px-2.5 py-1 text-[11px] font-medium text-[#1C1C1E] hover:bg-stone-200/70 transition-colors cursor-pointer tabular-nums"
                >
                  Full ({formatTZS(activeSettlement.amount)})
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setPayAmountInput(String(Math.round(activeSettlement.amount / 2)))
                  }
                  className="rounded-lg border border-stone-900/10 bg-[#F6F5F2] px-2.5 py-1 text-[11px] font-medium text-[#1C1C1E] hover:bg-stone-200/70 transition-colors cursor-pointer tabular-nums"
                >
                  Half ({formatTZS(Math.round(activeSettlement.amount / 2))})
                </button>
              </div>
            )}
            {isPayAmountValid ? (
              <p className="text-xs text-[#52525B] tabular-nums">
                {parsedPayAmount >= activeSettlement.amount
                  ? `Clears the full balance with ${activeSettlement.from.profile.full_name.split(" ")[0]}.`
                  : `Remaining after this payment: ${formatTZS(activeSettlement.amount - parsedPayAmount)}`}
              </p>
            ) : payAmountInput.trim() !== "" ? (
              <p className="text-xs text-rose-700 tabular-nums">
                Enter an amount between TZS 1 and {formatTZS(activeSettlement.amount)}.
              </p>
            ) : null}
          </div>
        )}
      </Dialog>

      {/* Confirm Remove Member Dialog */}
      <Dialog
        open={confirmRemoveId !== null}
        dismissible={busyMemberId === null}
        onOpenChange={(next) => {
          if (!next && busyMemberId === null) setConfirmRemoveId(null);
        }}
        title="Remove from house?"
        description="They lose access right away (useful if their phone was stolen) and can rejoin later with an invite code."
        actions={
          <>
            <Button
              size="lg"
              disabled={busyMemberId !== null}
              onClick={() => setConfirmRemoveId(null)}
            >
              Cancel
            </Button>
            <Button
              size="lg"
              destructive
              disabled={busyMemberId !== null}
              onClick={() => confirmRemoveId && void handleRemove(confirmRemoveId)}
            >
              {busyMemberId !== null ? "Removing..." : "Confirm"}
            </Button>
          </>
        }
      />
    </div>
  );
}
