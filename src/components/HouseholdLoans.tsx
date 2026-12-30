import { useMemo, useState, type FormEvent } from "react";
import { Button, Glass, Input, Menu, Modal, type MenuEntry } from "glisse";
import {
  Check,
  ChevronDown,
  ChevronUp,
  CircleDollarSign,
  Clock3,
  HandCoins,
  Plus,
  UserRound,
  X,
} from "lucide-react";
import { formatTZS } from "../lib/format";
import type {
  Household,
  HouseholdLoan,
  HouseholdLoanRepayment,
  HouseholdMember,
  Profile,
} from "../types";
import { SoftButton, SoftSegmented } from "./LightControls";

interface HouseholdLoansProps {
  household: Household;
  profile: Profile;
  members: HouseholdMember[];
  loans: HouseholdLoan[];
  repayments: HouseholdLoanRepayment[];
  poolCashAvailable: number;
  onRequestLoan: (input: {
    source: "pool" | "member";
    lenderUserId: string | null;
    amount: number;
    purpose: string;
  }) => Promise<void>;
  onDecideLoan: (loanId: string, approve: boolean) => Promise<void>;
  onRequestRepayment: (loanId: string, amount: number, note?: string) => Promise<void>;
  onDecideRepayment: (repaymentId: string, confirm: boolean) => Promise<void>;
  onCancelRepayment: (repaymentId: string) => Promise<void>;
}

function getLoanStatusLabel(status: HouseholdLoan["status"]): string {
  if (status === "pending") return "Pending approval";
  if (status === "active") return "Active";
  if (status === "settled") return "Repaid";
  return "Declined";
}

function getRepaymentStatusLabel(status: HouseholdLoanRepayment["status"]): string {
  if (status === "pending") return "Awaiting confirmation";
  if (status === "confirmed") return "Received";
  if (status === "cancelled") return "Cancelled";
  return "Not confirmed";
}

export function HouseholdLoans({
  household,
  profile,
  members,
  loans,
  repayments,
  poolCashAvailable,
  onRequestLoan,
  onDecideLoan,
  onRequestRepayment,
  onDecideRepayment,
  onCancelRepayment,
}: HouseholdLoansProps) {
  const [requestOpen, setRequestOpen] = useState(false);
  const [showPastLoans, setShowPastLoans] = useState(false);
  const [source, setSource] = useState<"pool" | "member">("pool");
  const [lenderUserId, setLenderUserId] = useState("");
  const [amountInput, setAmountInput] = useState("");
  const [purpose, setPurpose] = useState("");
  const [repaymentInput, setRepaymentInput] = useState<Record<string, string>>({});
  const [repaymentNotes, setRepaymentNotes] = useState<Record<string, string>>({});
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const otherMembers = useMemo(
    () => members.filter((member) => member.user_id !== profile.id),
    [members, profile.id],
  );
  const selectedLender = otherMembers.find((member) => member.user_id === lenderUserId);
  const roommateMenuItems: MenuEntry[] = otherMembers.map((member) => ({
    label: member.profile.full_name,
    icon:
      member.user_id === lenderUserId ? (
        <Check className="h-3.5 w-3.5" />
      ) : (
        <UserRound className="h-3.5 w-3.5" />
      ),
    onSelect: () => setLenderUserId(member.user_id),
  }));
  const isAdmin = members.some(
    (member) => member.user_id === profile.id && member.role === "admin",
  );

  const activeLoans = useMemo(
    () => loans.filter((l) => l.status === "pending" || l.status === "active"),
    [loans],
  );
  const pastLoans = useMemo(
    () => loans.filter((l) => l.status === "settled" || l.status === "rejected"),
    [loans],
  );

  const handleRequestLoan = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const amount = Math.round(Number(amountInput.replace(/,/g, "").trim()));
    if (!Number.isFinite(amount) || amount <= 0 || !purpose.trim()) return;
    setBusyAction("new-loan");
    setErrorMessage(null);
    try {
      await onRequestLoan({
        source,
        lenderUserId: source === "member" ? lenderUserId : null,
        amount,
        purpose: purpose.trim(),
      });
      setAmountInput("");
      setPurpose("");
      setRequestOpen(false);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Could not send this request.");
    } finally {
      setBusyAction(null);
    }
  };

  const runAction = async (key: string, action: () => Promise<void>) => {
    setBusyAction(key);
    setErrorMessage(null);
    try {
      await action();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Could not complete this action.");
    } finally {
      setBusyAction(null);
    }
  };

  const submitRepayment = async (loan: HouseholdLoan) => {
    const amount = Math.round(Number((repaymentInput[loan.id] ?? "").replace(/,/g, "").trim()));
    if (!Number.isFinite(amount) || amount <= 0) return;
    await runAction(`repay-${loan.id}`, async () => {
      await onRequestRepayment(loan.id, amount, repaymentNotes[loan.id] ?? "");
      setRepaymentInput((previous) => ({ ...previous, [loan.id]: "" }));
      setRepaymentNotes((previous) => ({ ...previous, [loan.id]: "" }));
    });
  };

  const renderLoanCard = (loan: HouseholdLoan) => {
    const loanRepayments = repayments
      .filter((repayment) => repayment.loan_id === loan.id)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    const confirmedTotal = loanRepayments
      .filter((repayment) => repayment.status === "confirmed")
      .reduce((sum, repayment) => sum + repayment.amount, 0);
    const pendingTotal = loanRepayments
      .filter((repayment) => repayment.status === "pending")
      .reduce((sum, repayment) => sum + repayment.amount, 0);
    const remaining = Math.max(0, loan.amount - confirmedTotal);
    const availableToRepay = Math.max(0, remaining - pendingTotal);
    const canDecideLoan =
      loan.status === "pending" &&
      (loan.source === "pool" ? isAdmin : loan.lender_user_id === profile.id);
    const canReceiveRepayment =
      loan.source === "pool" ? isAdmin : loan.lender_user_id === profile.id;
    const lenderName =
      loan.source === "pool"
        ? `${household.name} pool`
        : members.find((member) => member.user_id === loan.lender_user_id)?.profile.full_name ??
          "Roommate";
    const borrowerName =
      members.find((member) => member.user_id === loan.borrower_user_id)?.profile.full_name ??
      "Former member";

    return (
      <article
        key={loan.id}
        className="rounded-xl border border-stone-900/[0.08] bg-[#FAF9F7] p-3 space-y-2.5"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-sm font-semibold text-[#1C1C1E] tabular-nums">
              <CircleDollarSign className="h-3.5 w-3.5 text-[#8F703F]" />
              {formatTZS(loan.amount)}
              <span className="text-xs font-normal text-[#8E8E93]">
                · {loan.source === "pool" ? "Pool" : "Roommate"}
              </span>
            </div>
            <p className="mt-0.5 break-words text-xs text-[#52525B]">{loan.purpose}</p>
            <p className="mt-0.5 text-[11px] text-[#8E8E93]">
              {borrowerName.split(" ")[0]} → {lenderName.split(" ")[0]}
            </p>
          </div>
          <span
            className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
              loan.status === "settled"
                ? "bg-emerald-50 text-emerald-700"
                : loan.status === "pending"
                  ? "bg-amber-50 text-amber-800"
                  : "bg-white text-[#52525B] border border-stone-900/[0.08]"
            }`}
          >
            {getLoanStatusLabel(loan.status)}
          </span>
        </div>

        {loan.status === "active" && (
          <div className="rounded-lg bg-white px-3 py-2 text-xs border border-stone-900/[0.06]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#52525B]">Remaining</span>
              <span className="font-semibold tabular-nums text-[#1C1C1E]">
                {formatTZS(remaining)}
              </span>
            </div>
            {pendingTotal > 0 && (
              <p className="mt-0.5 text-[11px] text-[#8F703F]">
                {formatTZS(pendingTotal)} awaiting confirmation
              </p>
            )}
          </div>
        )}

        {canDecideLoan && (
          <div className="flex gap-2">
            <SoftButton
              variant="filled"
              disabled={busyAction !== null}
              onClick={() =>
                void runAction(`approve-${loan.id}`, () => onDecideLoan(loan.id, true))
              }
              className="flex-1 !h-9 text-xs"
            >
              Approve
            </SoftButton>
            <SoftButton
              variant="glass"
              disabled={busyAction !== null}
              onClick={() =>
                void runAction(`reject-${loan.id}`, () => onDecideLoan(loan.id, false))
              }
              className="flex-1 !h-9 text-xs"
            >
              Decline
            </SoftButton>
          </div>
        )}

        {loan.status === "active" &&
          loan.borrower_user_id === profile.id &&
          remaining > 0 &&
          availableToRepay > 0 && (
            <div className="space-y-2 rounded-lg bg-white border border-stone-900/[0.06] p-2.5">
              <div className="text-[11px] font-medium text-[#52525B]">Record repayment</div>
              <div className="flex gap-2">
                <Input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={availableToRepay}
                  step={1}
                  value={repaymentInput[loan.id] ?? ""}
                  onValueChange={(value) =>
                    setRepaymentInput((previous) => ({ ...previous, [loan.id]: value }))
                  }
                  placeholder="Amount in TZS"
                  aria-label={`Repayment amount for ${loan.purpose}`}
                />
                <Button
                  variant="filled"
                  disabled={
                    busyAction !== null ||
                    !repaymentInput[loan.id] ||
                    Math.round(Number(repaymentInput[loan.id])) > availableToRepay
                  }
                  onClick={() => void submitRepayment(loan)}
                >
                  {busyAction === `repay-${loan.id}` ? "Sending..." : "Send"}
                </Button>
              </div>
              <Input
                value={repaymentNotes[loan.id] ?? ""}
                onValueChange={(value) =>
                  setRepaymentNotes((previous) => ({ ...previous, [loan.id]: value }))
                }
                maxLength={200}
                placeholder="Optional note"
                aria-label="Optional repayment note"
              />
            </div>
          )}

        {loanRepayments.length > 0 && (
          <div className="space-y-2 border-t border-stone-900/[0.06] pt-2">
            {loanRepayments.map((repayment) => {
              const canCancel =
                repayment.recorded_by === profile.id && repayment.status === "pending";
              return (
                <div key={repayment.id} className="flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium tabular-nums text-[#1C1C1E]">
                      {formatTZS(repayment.amount)}
                    </div>
                    <div className="flex items-center gap-1 text-[10px] text-[#8E8E93]">
                      {repayment.status === "pending" ? (
                        <Clock3 className="h-3 w-3" />
                      ) : repayment.status === "confirmed" ? (
                        <Check className="h-3 w-3 text-emerald-700" />
                      ) : (
                        <X className="h-3 w-3" />
                      )}
                      {getRepaymentStatusLabel(repayment.status)}
                      {repayment.note ? ` · ${repayment.note}` : ""}
                    </div>
                  </div>
                  {repayment.status === "pending" && canReceiveRepayment && (
                    <div className="flex shrink-0 gap-1">
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() =>
                          void runAction(`confirm-${repayment.id}`, () =>
                            onDecideRepayment(repayment.id, true),
                          )
                        }
                        className="rounded-lg bg-emerald-50 px-2 py-1 font-medium text-emerald-800 disabled:opacity-50 cursor-pointer"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() =>
                          void runAction(`reject-${repayment.id}`, () =>
                            onDecideRepayment(repayment.id, false),
                          )
                        }
                        className="rounded-lg bg-stone-100 px-2 py-1 font-medium text-[#52525B] disabled:opacity-50 cursor-pointer"
                      >
                        Reject
                      </button>
                    </div>
                  )}
                  {canCancel && (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() =>
                        void runAction(`cancel-${repayment.id}`, () =>
                          onCancelRepayment(repayment.id),
                        )
                      }
                      className="shrink-0 rounded-lg bg-stone-100 px-2 py-1 text-[10px] font-medium text-[#52525B] disabled:opacity-50 cursor-pointer"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </article>
    );
  };

  return (
    <section className="rounded-2xl border border-stone-900/[0.08] bg-white p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F6F5F2] text-[#8F703F]">
            <HandCoins className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-[#1C1C1E]">Borrow &amp; repay</h3>
            <p className="text-xs text-[#8E8E93] tabular-nums">
              Pool available: {formatTZS(poolCashAvailable)}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setErrorMessage(null);
            setRequestOpen(true);
          }}
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-[#1C1C1E] px-3 text-xs font-medium text-white hover:bg-[#2C2C30] transition-colors cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Request</span>
        </button>
      </div>

      {errorMessage && (
        <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {errorMessage}
        </p>
      )}

      {activeLoans.length === 0 ? (
        <p className="rounded-xl bg-[#F6F5F2] px-3 py-4 text-center text-xs text-[#8E8E93]">
          No active loans right now
        </p>
      ) : (
        <div className="space-y-2.5">{activeLoans.map(renderLoanCard)}</div>
      )}

      {pastLoans.length > 0 && (
        <div className="pt-1 border-t border-stone-900/[0.06]">
          <button
            type="button"
            onClick={() => setShowPastLoans((v) => !v)}
            className="flex w-full items-center justify-between py-1 text-xs font-medium text-[#52525B] hover:text-[#1C1C1E] cursor-pointer"
          >
            <span>Past loans ({pastLoans.length})</span>
            {showPastLoans ? (
              <ChevronUp className="h-3.5 w-3.5 text-[#8E8E93]" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 text-[#8E8E93]" />
            )}
          </button>
          {showPastLoans && <div className="mt-2 space-y-2">{pastLoans.map(renderLoanCard)}</div>}
        </div>
      )}

      {/* Request Loan Sheet/Modal */}
      {requestOpen && (
        <Modal
          open
          onOpenChange={setRequestOpen}
          title="Request a loan"
        >
          <form onSubmit={(event) => void handleRequestLoan(event)} className="space-y-3.5">
            <p className="text-xs text-[#52525B]">
              Pool cash available:{" "}
              <strong className="text-[#1C1C1E] tabular-nums">{formatTZS(poolCashAvailable)}</strong>
            </p>
            <SoftSegmented
              value={source}
              onValueChange={(value) => {
                if (value === "pool" || value === "member") setSource(value);
              }}
              items={[
                { value: "pool", label: "House pool" },
                { value: "member", label: "Roommate" },
              ]}
            />
            {source === "member" && (
              <div className="flex w-full min-w-0 items-center gap-2">
                <Glass className="min-w-0 flex-1 truncate rounded-xl px-3 py-2 text-xs font-medium text-[#1C1C1E]">
                  {selectedLender?.profile.full_name ??
                    (otherMembers.length > 0 ? "Select roommate" : "No other roommates")}
                </Glass>
                {otherMembers.length > 0 && (
                  <Menu
                    aria-label="Choose a roommate"
                    align="end"
                    icon={<ChevronDown className="h-4 w-4 text-[#1C1C1E]" />}
                    items={roommateMenuItems}
                  />
                )}
              </div>
            )}
            <Input
              size="lg"
              type="number"
              inputMode="numeric"
              min={1}
              max={10_000_000_000}
              value={amountInput}
              onValueChange={setAmountInput}
              placeholder="Amount in TZS"
              aria-label="Loan amount in TZS"
            />
            <Input
              size="lg"
              value={purpose}
              onValueChange={setPurpose}
              maxLength={200}
              placeholder="What is the money for?"
              aria-label="Reason for loan"
            />
            {errorMessage && (
              <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {errorMessage}
              </p>
            )}
            <SoftButton
              type="submit"
              variant="filled"
              disabled={
                busyAction !== null ||
                !amountInput ||
                !purpose.trim() ||
                (source === "member" && (!lenderUserId || otherMembers.length === 0))
              }
              className="w-full"
            >
              {busyAction === "new-loan" ? "Sending request..." : "Send loan request"}
            </SoftButton>
          </form>
        </Modal>
      )}
    </section>
  );
}
