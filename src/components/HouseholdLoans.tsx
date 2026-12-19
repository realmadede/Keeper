import { useMemo, useState, type FormEvent } from "react";
import { Button, Combobox, Input } from "glisse";
import { Check, CircleDollarSign, Clock3, HandCoins, X } from "lucide-react";
import { formatTZS } from "../lib/format";
import type {
  Household,
  HouseholdLoan,
  HouseholdLoanRepayment,
  HouseholdMember,
  Profile,
} from "../types";
import { SoftButton } from "./LightControls";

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
  if (status === "pending") return "Waiting for approval";
  if (status === "active") return "Repayment in progress";
  if (status === "settled") return "Repaid";
  return "Declined";
}

function getRepaymentStatusLabel(status: HouseholdLoanRepayment["status"]): string {
  if (status === "pending") return "Awaiting receipt confirmation";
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
  const isAdmin = members.some(
    (member) => member.user_id === profile.id && member.role === "admin",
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
    const amount = Math.round(
      Number((repaymentInput[loan.id] ?? "").replace(/,/g, "").trim()),
    );
    if (!Number.isFinite(amount) || amount <= 0) return;
    await runAction(`repay-${loan.id}`, async () => {
      await onRequestRepayment(loan.id, amount, repaymentNotes[loan.id] ?? "");
      setRepaymentInput((previous) => ({ ...previous, [loan.id]: "" }));
      setRepaymentNotes((previous) => ({ ...previous, [loan.id]: "" }));
    });
  };

  return (
    <section className="rounded-2xl border border-stone-900/[0.08] bg-white p-4 space-y-4">
      <div className="flex items-start gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#F6F5F2] text-[#8F703F]">
          <HandCoins className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-[#1C1C1E]">Borrow &amp; repay</h3>
          <p className="mt-0.5 text-xs text-[#8E8E93]">
            Pool cash available: <span className="font-medium tabular-nums text-[#52525B]">{formatTZS(poolCashAvailable)}</span>
          </p>
        </div>
      </div>

      <form onSubmit={(event) => void handleRequestLoan(event)} className="space-y-3 rounded-xl bg-[#F8F7F4] p-3">
        <div className="text-xs font-semibold text-[#52525B]">Request a loan</div>
        <div
          role="group"
          aria-label="Loan source"
          className="grid w-full grid-cols-2 gap-2 rounded-xl border border-stone-900/[0.08] bg-white/70 p-1"
        >
          <button
            type="button"
            data-no-tab-swipe
            aria-pressed={source === "pool"}
            onClick={() => setSource("pool")}
            className={`flex min-w-0 w-full items-center justify-center rounded-lg px-3 py-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8F703F] sm:text-sm ${
              source === "pool"
                ? "bg-[#1C1C1E] text-white shadow-sm"
                : "text-[#52525B] hover:bg-stone-100"
            }`}
          >
            House pool
          </button>
          <button
            type="button"
            data-no-tab-swipe
            aria-pressed={source === "member"}
            onClick={() => setSource("member")}
            className={`flex min-w-0 w-full items-center justify-center rounded-lg px-3 py-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8F703F] sm:text-sm ${
              source === "member"
                ? "bg-[#1C1C1E] text-white shadow-sm"
                : "text-[#52525B] hover:bg-stone-100"
            }`}
          >
            Roommate
          </button>
        </div>
        {source === "member" && (
          <Combobox
            aria-label="Choose a roommate to borrow from"
            placeholder="Choose a roommate"
            value={lenderUserId}
            onValueChange={(value) => setLenderUserId(value ?? "")}
            items={otherMembers.map((member) => ({
              value: member.user_id,
              label: member.profile.full_name,
            }))}
            size="md"
            className="w-full"
          />
        )}
        <Input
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
          value={purpose}
          onValueChange={setPurpose}
          maxLength={200}
          placeholder="What is the money for?"
          aria-label="Reason for loan"
        />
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

      {errorMessage && (
        <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {errorMessage}
        </p>
      )}

      <div className="space-y-3">
        {loans.length === 0 ? (
          <p className="rounded-xl border border-dashed border-stone-900/10 px-3 py-5 text-center text-xs text-[#8E8E93]">
            No loan requests yet.
          </p>
        ) : (
          loans.map((loan) => {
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
                : members.find((member) => member.user_id === loan.lender_user_id)?.profile
                    .full_name ?? "Roommate";
            const borrowerName =
              members.find((member) => member.user_id === loan.borrower_user_id)?.profile
                .full_name ?? "Former member";

            return (
              <article
                key={loan.id}
                className="rounded-xl border border-stone-900/[0.08] p-3 space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1C1C1E]">
                      <CircleDollarSign className="h-3.5 w-3.5 text-[#8F703F]" />
                      {formatTZS(loan.amount)} · {loan.source === "pool" ? "Pool loan" : "Roommate loan"}
                    </div>
                    <p className="mt-1 break-words text-xs text-[#52525B]">{loan.purpose}</p>
                    <p className="mt-1 text-[11px] text-[#8E8E93]">
                      {borrowerName} borrowed from {lenderName}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full bg-[#F6F5F2] px-2 py-1 text-[10px] font-medium text-[#52525B]">
                    {getLoanStatusLabel(loan.status)}
                  </span>
                </div>

                {loan.status === "active" && (
                  <div className="rounded-lg bg-[#F8F7F4] px-3 py-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#52525B]">Remaining after confirmed repayments</span>
                      <span className="font-semibold tabular-nums text-[#1C1C1E]">
                        {formatTZS(remaining)}
                      </span>
                    </div>
                    {pendingTotal > 0 && (
                      <p className="mt-1 text-[11px] text-[#8E8E93]">
                        {formatTZS(pendingTotal)} waiting for receipt confirmation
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
                      className="flex-1"
                    >
                      Approve &amp; disburse
                    </SoftButton>
                    <SoftButton
                      variant="glass"
                      disabled={busyAction !== null}
                      onClick={() =>
                        void runAction(`reject-${loan.id}`, () => onDecideLoan(loan.id, false))
                      }
                      className="flex-1"
                    >
                      Decline
                    </SoftButton>
                  </div>
                )}

                {loan.status === "active" &&
                  loan.borrower_user_id === profile.id &&
                  remaining > 0 &&
                  availableToRepay > 0 && (
                  <div className="space-y-2 rounded-lg border border-stone-900/[0.06] p-3">
                    <div className="text-xs font-medium text-[#52525B]">Record a repayment</div>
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
                        <div
                          key={repayment.id}
                          className="flex items-center justify-between gap-2 text-xs"
                        >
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
                                className="rounded-lg bg-emerald-50 px-2 py-1 font-medium text-emerald-800 disabled:opacity-50"
                              >
                                Confirm received
                              </button>
                              <button
                                type="button"
                                disabled={busyAction !== null}
                                onClick={() =>
                                  void runAction(`reject-${repayment.id}`, () =>
                                    onDecideRepayment(repayment.id, false),
                                  )
                                }
                                className="rounded-lg bg-stone-100 px-2 py-1 font-medium text-[#52525B] disabled:opacity-50"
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
                              className="shrink-0 rounded-lg bg-stone-100 px-2 py-1 text-[10px] font-medium text-[#52525B] disabled:opacity-50"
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
          })
        )}
      </div>
    </section>
  );
}
