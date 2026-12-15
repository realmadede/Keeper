import { useMemo, useState } from "react";
import { SearchField } from "glisse";
import { FileText, RotateCcw, SearchX, ShieldCheck } from "lucide-react";
import { formatTZS, getInitials } from "../lib/format";
import {
  EXPENSE_CATEGORIES,
  getCategoryMeta,
  isOwnPocketExpense,
  type ExpenseCategoryId,
  type HouseholdMember,
  type Transaction,
} from "../types";
import { CategoryIcon } from "./CategoryIcon";
import { SoftButton, SoftSegmented } from "./LightControls";
import { TransactionList } from "./TransactionList";

const PAGE_SIZE = 25;

function formatMonthChip(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  if (!y || !m) return ym;
  return new Date(y, m - 1, 1).toLocaleDateString("en-US", {
    month: "short",
    year: "numeric",
  });
}

interface LedgerViewProps {
  householdName: string;
  transactions: Transaction[];
  members?: HouseholdMember[];
  currentUserId: string;
  newTransactionIds?: Set<string>;
  externalQuery?: string;
  onExternalQueryChange?: (value: string) => void;
  onEdit: (tx: Transaction) => void;
  onDelete: (id: string) => Promise<void>;
  onExportPdf: (exportedTransactions: Transaction[], filterLabel: string) => Promise<void>;
  onOpenVerifyPdf: () => void;
}

export function LedgerView({
  householdName: _householdName,
  transactions,
  members = [],
  currentUserId,
  newTransactionIds,
  externalQuery,
  onExternalQueryChange,
  onEdit,
  onDelete,
  onExportPdf,
  onOpenVerifyPdf,
}: LedgerViewProps) {
  const [internalQuery, setInternalQuery] = useState("");
  const query = externalQuery ?? internalQuery;
  const setQuery = (v: string) => {
    setInternalQuery(v);
    onExternalQueryChange?.(v);
  };
  const [filter, setFilter] = useState<"all" | "contribution" | "expense">("all");
  const [categoryFilter, setCategoryFilter] = useState<"all" | ExpenseCategoryId>("all");
  const [memberFilter, setMemberFilter] = useState<string>("all");
  const [monthFilter, setMonthFilter] = useState<string>("all");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [exportingPdf, setExportingPdf] = useState(false);

  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    for (const tx of transactions) {
      const ym = tx.transaction_date.slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(ym)) set.add(ym);
    }
    return Array.from(set).sort((a, b) => (a > b ? -1 : 1));
  }, [transactions]);

  const hasActiveFilters =
    query.trim().length > 0 ||
    filter !== "all" ||
    categoryFilter !== "all" ||
    memberFilter !== "all" ||
    monthFilter !== "all";

  const resetFilters = () => {
    setQuery("");
    setFilter("all");
    setCategoryFilter("all");
    setMemberFilter("all");
    setMonthFilter("all");
    setVisibleCount(PAGE_SIZE);
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const numericQuery = q.replace(/[,\s]/g, "");

    return transactions.filter((tx) => {
      if (filter !== "all" && tx.type !== filter) return false;
      if (categoryFilter !== "all" && tx.category !== categoryFilter) return false;
      if (memberFilter !== "all") {
        const creditedId =
          tx.type === "contribution" || isOwnPocketExpense(tx)
            ? tx.paid_by || tx.recorded_by
            : tx.recorded_by;
        if (creditedId !== memberFilter && tx.recorded_by !== memberFilter) return false;
      }
      if (monthFilter !== "all" && !tx.transaction_date.startsWith(monthFilter)) return false;
      if (!q) return true;

      const cat = getCategoryMeta(tx.category).label.toLowerCase();
      const who = (tx.recorder?.full_name ?? "").toLowerCase();
      const payer = (tx.payer?.full_name ?? "").toLowerCase();
      const amountRaw = String(tx.amount);
      const amountFormatted = formatTZS(tx.amount).toLowerCase();

      return (
        tx.description.toLowerCase().includes(q) ||
        cat.includes(q) ||
        who.includes(q) ||
        payer.includes(q) ||
        (isOwnPocketExpense(tx) && "own pocket".includes(q)) ||
        tx.transaction_date.includes(q) ||
        amountFormatted.includes(q) ||
        (numericQuery.length > 0 && amountRaw.includes(numericQuery))
      );
    });
  }, [categoryFilter, filter, memberFilter, monthFilter, query, transactions]);

  const paginated = useMemo(
    () => filtered.slice(0, visibleCount),
    [filtered, visibleCount],
  );
  const remainingCount = Math.max(0, filtered.length - paginated.length);

  const totals = useMemo(() => {
    let pooled = 0;
    let spent = 0;
    for (const tx of filtered) {
      if (tx.type === "contribution") {
        pooled += tx.amount;
      } else {
        spent += tx.amount;
        if (isOwnPocketExpense(tx)) pooled += tx.amount;
      }
    }
    return { pooled, spent };
  }, [filtered]);

  const activeFilterSummary = useMemo(() => {
    const parts: string[] = [];
    if (monthFilter !== "all") parts.push(formatMonthChip(monthFilter));
    if (filter === "contribution") parts.push("Contributions");
    else if (filter === "expense") parts.push("Expenses");
    if (categoryFilter !== "all") parts.push(getCategoryMeta(categoryFilter).label);
    if (memberFilter !== "all") {
      const m = members.find((mem) => mem.user_id === memberFilter);
      if (m) parts.push(m.profile.full_name.split(" ")[0]);
    }
    if (query.trim()) parts.push(`"${query.trim()}"`);
    return parts.length > 0 ? parts.join(" · ") : "All entries";
  }, [categoryFilter, filter, memberFilter, members, monthFilter, query]);

  const handleExportPdf = async () => {
    if (filtered.length === 0 || exportingPdf) return;
    setExportingPdf(true);
    try {
      await onExportPdf(filtered, activeFilterSummary);
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="space-y-2.5">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 lg:items-center">
          <div className="lg:col-span-7">
            <SearchField
              size="lg"
              placeholder="Search ledger"
              value={query}
              onValueChange={(v) => {
                setQuery(v);
                setVisibleCount(PAGE_SIZE);
              }}
            />
          </div>
          <div className="lg:col-span-5">
            <SoftSegmented
              value={filter}
              onValueChange={(v) => {
                const next = v as "all" | "contribution" | "expense";
                setFilter(next);
                if (next === "contribution") setCategoryFilter("all");
                setVisibleCount(PAGE_SIZE);
              }}
              items={[
                { value: "all", label: "All" },
                { value: "contribution", label: "Pooled" },
                { value: "expense", label: "Expenses" },
              ]}
            />
          </div>
        </div>

        {/* Roommate Filter Chips */}
        {members.length > 0 && (
          <div
            data-no-tab-swipe
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar -mx-4 px-4 lg:mx-0 lg:px-0 lg:flex-wrap pb-0.5"
          >
            <button
              type="button"
              onClick={() => {
                setMemberFilter("all");
                setVisibleCount(PAGE_SIZE);
              }}
              className={`shrink-0 rounded-xl px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                memberFilter === "all"
                  ? "bg-[#1C1C1E] text-white"
                  : "border border-stone-900/10 bg-white text-[#52525B] hover:bg-stone-50"
              }`}
            >
              All members
            </button>
            {members.map((m) => {
              const active = memberFilter === m.user_id;
              const firstName = m.profile.full_name.split(" ")[0];
              return (
                <button
                  key={m.user_id}
                  type="button"
                  onClick={() => {
                    setMemberFilter(active ? "all" : m.user_id);
                    setVisibleCount(PAGE_SIZE);
                  }}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? "bg-[#1C1C1E] text-white"
                      : "border border-stone-900/10 bg-white text-[#52525B] hover:bg-stone-50"
                  }`}
                >
                  <span
                    className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[9px] font-semibold text-white"
                    style={{ backgroundColor: m.profile.avatar_color }}
                  >
                    {getInitials(m.profile.full_name)}
                  </span>
                  <span>{firstName}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Month Filter Chips */}
        {availableMonths.length > 0 && (
          <div
            data-no-tab-swipe
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar -mx-4 px-4 pb-0.5"
          >
            <button
              type="button"
              onClick={() => {
                setMonthFilter("all");
                setVisibleCount(PAGE_SIZE);
              }}
              className={`shrink-0 rounded-xl px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                monthFilter === "all"
                  ? "bg-[#1C1C1E] text-white"
                  : "border border-stone-900/10 bg-white text-[#52525B] hover:bg-stone-50"
              }`}
            >
              All months
            </button>
            {availableMonths.map((ym) => {
              const active = monthFilter === ym;
              return (
                <button
                  key={ym}
                  type="button"
                  onClick={() => {
                    setMonthFilter(active ? "all" : ym);
                    setVisibleCount(PAGE_SIZE);
                  }}
                  className={`shrink-0 rounded-xl px-3 py-1 font-mono text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? "bg-[#1C1C1E] text-white"
                      : "border border-stone-900/10 bg-white text-[#52525B] hover:bg-stone-50"
                  }`}
                >
                  {formatMonthChip(ym)}
                </button>
              );
            })}
          </div>
        )}

        {/* Category Filter Chips (hidden when viewing Pooled contributions only) */}
        {filter !== "contribution" && (
          <div
            data-no-tab-swipe
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar -mx-4 px-4 pb-0.5"
          >
            <button
              type="button"
              onClick={() => {
                setCategoryFilter("all");
                setVisibleCount(PAGE_SIZE);
              }}
              className={`shrink-0 rounded-xl px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                categoryFilter === "all"
                  ? "bg-[#1C1C1E] text-white"
                  : "border border-stone-900/10 bg-white text-[#52525B] hover:bg-stone-50"
              }`}
            >
              All categories
            </button>
            {EXPENSE_CATEGORIES.map((cat) => {
              const active = categoryFilter === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setCategoryFilter(active ? "all" : cat.id);
                    setVisibleCount(PAGE_SIZE);
                  }}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? "bg-[#1C1C1E] text-white"
                      : "border border-stone-900/10 bg-white text-[#52525B] hover:bg-stone-50"
                  }`}
                >
                  <CategoryIcon category={cat.id} className="h-3.5 w-3.5" />
                  <span>{cat.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Quiet Warm-Stone Summary Strip */}
      <div className="grid grid-cols-2 divide-x divide-stone-900/[0.06] rounded-2xl border border-stone-900/[0.08] bg-white p-4">
        <div className="pr-3">
          <div className="flex items-center gap-1.5 text-xs text-[#52525B]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#C6A87C]" />
            <span>Filtered pooled</span>
          </div>
          <div className="mt-1 text-base font-semibold text-[#1C1C1E] tabular-nums">
            {formatTZS(totals.pooled)}
          </div>
        </div>
        <div className="pl-3">
          <div className="flex items-center gap-1.5 text-xs text-[#52525B]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#1C1C1E]" />
            <span>Filtered spent</span>
          </div>
          <div className="mt-1 text-base font-semibold text-[#1C1C1E] tabular-nums">
            {formatTZS(totals.spent)}
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2">
        {hasActiveFilters ? (
          <button
            type="button"
            onClick={resetFilters}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#52525B] hover:text-[#1C1C1E] transition-colors cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Clear filters
          </button>
        ) : (
          <span className="font-mono text-[11px] text-[#8E8E93]">
            {paginated.length} of {filtered.length} entries
          </span>
        )}

        <div className="flex items-center gap-1.5">
          <SoftButton
            onClick={onOpenVerifyPdf}
            icon={<ShieldCheck className="h-3.5 w-3.5 text-[#8F703F]" />}
            className="!h-9 !px-3 text-xs font-medium"
          >
            Verify
          </SoftButton>
          <SoftButton
            variant="filled"
            onClick={() => void handleExportPdf()}
            disabled={filtered.length === 0 || exportingPdf}
            icon={<FileText className="h-3.5 w-3.5" />}
            className="!h-9 !px-3 text-xs font-medium"
          >
            {exportingPdf ? "Creating PDF..." : `Export PDF (${filtered.length})`}
          </SoftButton>
        </div>
      </div>

      <TransactionList
        title={`Household ledger (${filtered.length})`}
        transactions={paginated}
        currentUserId={currentUserId}
        newTransactionIds={newTransactionIds}
        onEdit={onEdit}
        onDelete={onDelete}
        emptyState={
          hasActiveFilters ? (
            <div className="my-2 rounded-xl bg-[#F6F5F2] py-8 px-4 text-center space-y-2.5">
              <div className="mx-auto flex h-9 w-9 items-center justify-center rounded-xl bg-white border border-stone-900/[0.08] text-[#52525B]">
                <SearchX className="h-4 w-4" />
              </div>
              <div>
                <p className="text-sm font-medium text-[#1C1C1E]">No matching entries</p>
                <p className="text-xs text-[#8E8E93] mt-0.5">
                  {query.trim()
                    ? `No transactions found for "${query.trim()}"`
                    : "Try switching or clearing your active filters"}
                </p>
              </div>
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#1C1C1E] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#2C2C30] transition-colors cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                Clear filters
              </button>
            </div>
          ) : undefined
        }
      />

      {remainingCount > 0 && (
        <SoftButton
          onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
          className="w-full !h-10 text-xs font-medium"
        >
          Load more ({remainingCount} remaining)
        </SoftButton>
      )}
    </div>
  );
}
