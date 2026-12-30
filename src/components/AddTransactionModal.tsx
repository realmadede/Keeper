import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Modal } from "glisse";
import { Calendar, FileText, Wallet } from "lucide-react";
import type { TransactionInput } from "../hooks/useKeeperStore";
import { computeFrequentExpenses } from "../lib/analytics";
import { formatShortDate, formatTZS, getInitials, toISODate } from "../lib/format";
import {
  EXPENSE_CATEGORIES,
  type ExpenseCategoryId,
  type HouseholdMember,
  type Transaction,
  type TransactionFundingSource,
  type TransactionType,
} from "../types";
import { CategoryIcon } from "./CategoryIcon";
import { IosDatePicker } from "./IosDatePicker";
import { SoftButton, SoftInput, SoftSegmented } from "./LightControls";

export interface TransactionPrefill {
  type: TransactionType;
  amount?: number;
  category?: ExpenseCategoryId;
  description?: string;
  needId?: string;
  billId?: string;
}

interface AddTransactionModalProps {
  open: boolean;
  initialType?: TransactionType;
  prefillDraft?: TransactionPrefill | null;
  members: HouseholdMember[];
  transactions?: Transaction[];
  currentUserId: string;
  editingTransaction?: Transaction | null;
  onClose: () => void;
  onSubmit: (
    input: TransactionInput,
    prefill?: TransactionPrefill | null,
  ) => Promise<void>;
  onUpdate?: (id: string, input: TransactionInput) => Promise<void>;
}

const QUICK_AMOUNTS = [5000, 10000, 20000, 50000, 60000];

const SHORT_CATEGORY_LABELS: Record<ExpenseCategoryId, string> = {
  food: "Food",
  electricity_water: "Power",
  rent: "Rent",
  security_internet: "Security",
  wifi_internet: "Wi-Fi",
  supplies: "Supplies",
  transport: "Transport",
};

export function AddTransactionModal({
  open,
  initialType = "expense",
  prefillDraft,
  members,
  transactions = [],
  currentUserId,
  editingTransaction,
  onClose,
  onSubmit,
  onUpdate,
}: AddTransactionModalProps) {
  const [type, setType] = useState<TransactionType>(initialType);
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState<ExpenseCategoryId>("food");
  const [paidBy, setPaidBy] = useState(currentUserId);
  const [fundingSource, setFundingSource] = useState<TransactionFundingSource>("pool");
  const [description, setDescription] = useState("");
  const [date, setDate] = useState(() => toISODate(new Date()));
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const isEditing = Boolean(editingTransaction);
  const frequentExpenses = useMemo(() => computeFrequentExpenses(transactions, 4), [transactions]);
  const parsedPreview = Number(amount.replace(/,/g, "").trim());
  const hasValidPreview = Number.isFinite(parsedPreview) && parsedPreview > 0;

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, open]);

  useEffect(() => {
    if (!open) return;
    setFormError(null);
    setShowDatePicker(false);
    if (editingTransaction) {
      setType(editingTransaction.type);
      setAmount(String(editingTransaction.amount));
      setCategory(
        editingTransaction.category === "contribution" ? "food" : editingTransaction.category,
      );
      setPaidBy(editingTransaction.paid_by || editingTransaction.recorded_by);
      setFundingSource(
        editingTransaction.type === "expense" && editingTransaction.funding_source === "own_pocket"
          ? "own_pocket"
          : "pool",
      );
      setDescription(editingTransaction.description);
      setDate(editingTransaction.transaction_date);
    } else if (prefillDraft) {
      setType(prefillDraft.type);
      setAmount(prefillDraft.amount ? String(prefillDraft.amount) : "");
      setCategory(prefillDraft.category ?? "food");
      setPaidBy(currentUserId);
      setFundingSource("pool");
      setDescription(prefillDraft.description ?? "");
      setDate(toISODate(new Date()));
    } else {
      setType(initialType);
      setAmount("");
      setCategory("food");
      setPaidBy(currentUserId);
      setFundingSource("pool");
      setDescription("");
      setDate(toISODate(new Date()));
    }
  }, [currentUserId, editingTransaction, initialType, open, prefillDraft]);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const numericAmount = Number(amount.replace(/,/g, "").trim());
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setFormError("Enter a valid amount in TZS greater than 0.");
      return;
    }
    const cleanDesc =
      description.trim() ||
      (type === "contribution"
        ? "Weekly household contribution"
        : EXPENSE_CATEGORIES.find((c) => c.id === category)?.label ?? "Household purchase");

    const resolvedFundingSource: TransactionFundingSource =
      type === "expense" ? fundingSource : "pool";
    const payload: TransactionInput = {
      type,
      amount: numericAmount,
      category: type === "contribution" ? "contribution" : category,
      description: cleanDesc,
      transaction_date: date,
      paid_by:
        type === "contribution" || resolvedFundingSource === "own_pocket" ? paidBy : currentUserId,
      funding_source: resolvedFundingSource,
    };

    setSubmitting(true);
    try {
      if (editingTransaction && onUpdate) {
        await onUpdate(editingTransaction.id, payload);
      } else {
        await onSubmit(payload, prefillDraft);
      }
      onClose();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not save record.");
    } finally {
      setSubmitting(false);
    }
  };

  const payerMember = members.find((m) => m.user_id === paidBy);
  const payerFirstName = payerMember?.profile?.full_name?.trim().split(/\s+/)[0] || "your";
  const possessivePayer = paidBy === currentUserId ? "your" : `${payerFirstName}'s`;

  return (
    <Modal
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={isEditing ? "Edit entry" : "Record entry"}
    >
      <div className="mb-3.5">
        <SoftSegmented
          value={type}
          onValueChange={(v) => setType(v as TransactionType)}
          items={[
            { value: "expense", label: "Expense" },
            { value: "contribution", label: "Contribution" },
          ]}
        />
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
        {/* Hero Centered Amount Input */}
        <div className="rounded-2xl bg-[#F6F5F2] px-4 py-3.5 text-center">
          <div className="flex items-baseline justify-center gap-1.5">
            <span className="font-mono text-sm font-semibold text-[#8E8E93]">TZS</span>
            <input
              type="number"
              inputMode="numeric"
              min="1"
              step="1"
              placeholder="0"
              aria-label="Amount in TZS"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              required
              className="w-40 bg-transparent text-center text-3xl font-bold tracking-tight text-[#1C1C1E] tabular-nums outline-none placeholder:text-stone-300"
            />
          </div>
          {hasValidPreview && (
            <div className="mt-0.5 text-[11px] font-medium text-[#8F703F] tabular-nums">
              {formatTZS(parsedPreview)}
            </div>
          )}

          {/* Quick Amount Chips */}
          <div className="mt-3 flex flex-wrap justify-center gap-1.5">
            {QUICK_AMOUNTS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setAmount(String(preset))}
                className="rounded-full border border-stone-900/10 bg-white px-2.5 py-1 font-mono text-[11px] font-medium text-[#52525B] hover:border-[#1C1C1E] hover:text-[#1C1C1E] transition-colors tabular-nums cursor-pointer"
              >
                {(preset / 1000).toFixed(0)}k
              </button>
            ))}
          </div>
        </div>

        {/* 1-Tap Frequent Expense Picks */}
        {!isEditing && type === "expense" && !prefillDraft && frequentExpenses.length > 0 && (
          <div
            data-no-tab-swipe
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5"
          >
            {frequentExpenses.map((pick) => {
              const selected =
                description.trim().toLowerCase() === pick.description.toLowerCase() &&
                Number(amount) === pick.amount;
              return (
                <button
                  key={pick.description.toLowerCase()}
                  type="button"
                  onClick={() => {
                    setAmount(String(pick.amount));
                    setCategory(pick.category);
                    setDescription(pick.description);
                    setFormError(null);
                  }}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    selected
                      ? "border-[#1C1C1E] bg-[#1C1C1E] text-white"
                      : "border-stone-900/10 bg-white text-[#1C1C1E] hover:bg-[#F6F5F2]"
                  }`}
                >
                  <span className="max-w-[110px] truncate">{pick.description}</span>
                  <span
                    className={`font-mono text-[11px] tabular-nums ${
                      selected ? "text-[#E4CCA0]" : "text-[#8F703F]"
                    }`}
                  >
                    {pick.amount.toLocaleString("en-US")}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Compact 4-Column Category Icon Grid (Expenses only) */}
        {type === "expense" && (
          <div className="grid grid-cols-4 gap-1.5">
            {EXPENSE_CATEGORIES.map((cat) => {
              const selected = category === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategory(cat.id)}
                  className={`flex flex-col items-center justify-center gap-1 rounded-xl border px-1.5 py-2 text-center transition-colors cursor-pointer ${
                    selected
                      ? "border-[#1C1C1E] bg-[#1C1C1E] text-white"
                      : "border-stone-900/[0.08] bg-white text-[#52525B] hover:border-stone-900/20"
                  }`}
                >
                  <CategoryIcon category={cat.id} className="h-4 w-4 shrink-0" />
                  <span className="truncate w-full text-[11px] font-medium">
                    {SHORT_CATEGORY_LABELS[cat.id]}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Description */}
        <SoftInput
          type="text"
          placeholder={
            type === "contribution"
              ? "Note (e.g. M-Pesa weekly share)"
              : "Note (e.g. LUKU tokens, rice & oil)"
          }
          value={description}
          onValueChange={setDescription}
          icon={<FileText className="h-4 w-4" />}
        />

        {/* Compact Metadata Strip: Date & Source Pills */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowDatePicker((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
              showDatePicker
                ? "border-[#1C1C1E] bg-[#1C1C1E] text-white"
                : "border-stone-900/10 bg-[#F6F5F2] text-[#1C1C1E]"
            }`}
          >
            <Calendar className="h-3.5 w-3.5" />
            <span>{formatShortDate(date)}</span>
          </button>

          {type === "expense" && (
            <button
              type="button"
              onClick={() =>
                setFundingSource((prev) => (prev === "pool" ? "own_pocket" : "pool"))
              }
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                fundingSource === "own_pocket"
                  ? "border-[#C6A87C] bg-[#1C1C1E] text-[#E4CCA0]"
                  : "border-stone-900/10 bg-[#F6F5F2] text-[#1C1C1E]"
              }`}
            >
              <Wallet className="h-3.5 w-3.5" />
              <span>{fundingSource === "own_pocket" ? "Own pocket" : "House cash"}</span>
            </button>
          )}
        </div>

        {/* Own-Pocket Info Banner (only when Own pocket is toggled on) */}
        {type === "expense" && fundingSource === "own_pocket" && (
          <div className="rounded-xl border border-stone-900/[0.08] bg-[#F6F5F2] px-3 py-2 text-[11px] leading-snug text-[#52525B]">
            Counts <strong className="text-[#1C1C1E]">{hasValidPreview ? formatTZS(parsedPreview) : "this"}</strong> toward{" "}
            {possessivePayer} weekly share. Cash on hand stays unchanged.
          </div>
        )}

        {/* Collapsible Date Picker */}
        {showDatePicker && <IosDatePicker value={date} onChange={setDate} />}

        {/* Member Picker (Contributions OR Own-Pocket Expenses) */}
        {(type === "contribution" || (type === "expense" && fundingSource === "own_pocket")) &&
          members.length > 0 && (
            <div>
              <label className="block text-xs font-medium text-[#52525B] mb-1.5">
                {type === "contribution" ? "Contributed by" : "Paid out-of-pocket by"}
              </label>
              <div className="grid grid-cols-2 gap-2">
                {members.map((m) => {
                  const selected = paidBy === m.user_id;
                  const memberName = m.profile?.full_name ?? "Roommate";
                  const memberColor = m.profile?.avatar_color ?? "#BFA377";
                  return (
                    <button
                      key={m.user_id}
                      type="button"
                      onClick={() => setPaidBy(m.user_id)}
                      className={`flex items-center gap-2 rounded-xl border px-2.5 py-2 text-left text-xs font-medium transition-colors cursor-pointer ${
                        selected
                          ? "border-[#1C1C1E] bg-[#1C1C1E] text-white"
                          : "border-stone-900/10 bg-white text-[#52525B] hover:border-stone-900/25"
                      }`}
                    >
                      <span
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white"
                        style={{ backgroundColor: memberColor }}
                      >
                        {getInitials(memberName)}
                      </span>
                      <span className="truncate">
                        {memberName.split(" ")[0]}
                        {m.user_id === currentUserId ? " (You)" : ""}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

        {formError && (
          <div className="rounded-xl bg-rose-50/70 border border-rose-700/20 px-3 py-2 text-xs font-medium text-rose-700">
            {formError}
          </div>
        )}

        <SoftButton
          type="submit"
          variant="filled"
          disabled={submitting}
          className="w-full !h-11 !text-sm font-medium"
        >
          {submitting
            ? "Saving..."
            : isEditing
              ? "Save changes"
              : type === "contribution"
                ? "Record contribution"
                : fundingSource === "own_pocket"
                  ? "Record own-pocket expense"
                  : "Record expense"}
        </SoftButton>
      </form>
    </Modal>
  );
}
