import { useMemo, useState } from "react";
import { Menu, Modal, SearchField, type MenuEntry } from "glisse";
import {
  FileText,
  MoreHorizontal,
  RotateCcw,
  SearchX,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type { MonthlyRecap } from "../lib/analytics";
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
  monthlyRecap?: MonthlyRecap;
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
  monthlyRecap,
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
  const query = externalQuery !== undefined ? externalQuery : internalQuery;
  const setQuery = (val: string) => {
    setInternalQuery(val);
    onExternalQueryChange?.(val);
  };
  const [filter, setFilter] = useState<"all" | "contribution" | "expense">("all");
  const [categoryFilter, setCategoryFilter] = useState<"all" | ExpenseCategoryId>("all");
  const [memberFilter, setMemberFilter] = useState<string>("all");
  const [monthFilter, setMonthFilter] = useState<string>("all");
  const [filtersOpen, setFiltersOpen] = useState(false);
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

  const sheetFilterCount =
    (memberFilter !== "all" ? 1 : 0) +
    (monthFilter !== "all" ? 1 : 0) +
    (categoryFilter !== "all" ? 1 : 0);

  const hasActiveFilters = query.trim().length > 0 || filter !== "all" || sheetFilterCount > 0;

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

  const paginated = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);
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

  const handleExportMonthlyRecap = async () => {
    if (!monthlyRecap || monthlyRecap.monthTransactions.length === 0 || exportingPdf) return;
    setExportingPdf(true);
    try {
      await onExportPdf(monthlyRecap.monthTransactions, `${monthlyRecap.monthLabel} recap`);
    } finally {
      setExportingPdf(false);
    }
  };

  const moreMenuItems: MenuEntry[] = [
    {
      label: exportingPdf ? "Preparing PDF..." : `Export filtered PDF (${filtered.length})`,
      icon: <FileText className="h-3.5 w-3.5" />,
      disabled: filtered.length === 0 || exportingPdf,
      onSelect: () => void handleExportPdf(),
    },
    ...(monthlyRecap && monthlyRecap.monthTransactions.length > 0
      ? [
          {
            label: `Download ${monthlyRecap.monthShort} recap PDF`,
            icon: <FileText className="h-3.5 w-3.5" />,
            disabled: exportingPdf,
            onSelect: () => void handleExportMonthlyRecap(),
          } as MenuEntry,
        ]
      : []),
    "separator",
    {
      label: "Verify PDF statement",
      icon: <ShieldCheck className="h-3.5 w-3.5" />,
      onSelect: onOpenVerifyPdf,
    },
  ];

  const activeMemberName =
    memberFilter !== "all"
      ? members.find((m) => m.user_id === memberFilter)?.profile.full_name.split(" ")[0]
      : null;

  return (
    <div className="space-y-3.5">
      {/* Search + Compact Filter & More Row */}
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <SearchField
            size="lg"
            placeholder="Search activity"
            value={query}
            onValueChange={(v) => {
              setQuery(v);
              setVisibleCount(PAGE_SIZE);
            }}
          />
        </div>
        <button
          type="button"
          aria-label="Filter transactions"
          onClick={() => setFiltersOpen(true)}
          className={`relative flex h-10 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium transition-colors cursor-pointer ${
            sheetFilterCount > 0
              ? "border-[#1C1C1E] bg-[#1C1C1E] text-white"
              : "keeper-glass text-[#1C1C1E]"
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          <span>Filter</span>
          {sheetFilterCount > 0 && (
            <span className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#E4CCA0] px-1 text-[10px] font-bold text-[#1C1C1E] tabular-nums">
              {sheetFilterCount}
            </span>
          )}
        </button>
        <Menu
          aria-label="Statement actions"
          align="end"
          icon={<MoreHorizontal className="h-4 w-4 text-[#1C1C1E]" />}
          items={moreMenuItems}
        />
      </div>

      {/* Type Segmented Control */}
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

      {/* Active Filter Chips — shown ONLY when filters are applied */}
      {sheetFilterCount > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {activeMemberName && (
            <button
              type="button"
              onClick={() => setMemberFilter("all")}
              className="inline-flex items-center gap-1 rounded-full bg-[#1C1C1E] px-2.5 py-1 text-[11px] font-medium text-white cursor-pointer"
            >
              <span>{activeMemberName}</span>
              <X className="h-3 w-3 text-stone-300" />
            </button>
          )}
          {monthFilter !== "all" && (
            <button
              type="button"
              onClick={() => setMonthFilter("all")}
              className="inline-flex items-center gap-1 rounded-full bg-[#1C1C1E] px-2.5 py-1 text-[11px] font-medium text-white cursor-pointer"
            >
              <span>{formatMonthChip(monthFilter)}</span>
              <X className="h-3 w-3 text-stone-300" />
            </button>
          )}
          {categoryFilter !== "all" && (
            <button
              type="button"
              onClick={() => setCategoryFilter("all")}
              className="inline-flex items-center gap-1 rounded-full bg-[#1C1C1E] px-2.5 py-1 text-[11px] font-medium text-white cursor-pointer"
            >
              <span>{getCategoryMeta(categoryFilter).label}</span>
              <X className="h-3 w-3 text-stone-300" />
            </button>
          )}
          <button
            type="button"
            onClick={resetFilters}
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#8F703F] hover:text-[#1C1C1E] cursor-pointer"
          >
            <RotateCcw className="h-3 w-3" />
            Clear all
          </button>
        </div>
      )}

      {/* Quiet Single-Line Totals Strip */}
      <div className="flex items-center justify-between gap-2 rounded-2xl border border-stone-900/[0.08] bg-white px-4 py-3 text-xs">
        <div className="flex items-center gap-1.5 tabular-nums">
          <span className="h-1.5 w-1.5 rounded-full bg-[#C6A87C]" />
          <span className="text-[#8E8E93]">In</span>
          <span className="font-semibold text-[#1C1C1E]">{formatTZS(totals.pooled)}</span>
        </div>
        <div className="h-3.5 w-px bg-stone-900/10" />
        <div className="flex items-center gap-1.5 tabular-nums">
          <span className="h-1.5 w-1.5 rounded-full bg-[#1C1C1E]" />
          <span className="text-[#8E8E93]">Out</span>
          <span className="font-semibold text-[#1C1C1E]">{formatTZS(totals.spent)}</span>
        </div>
      </div>

      {/* Date-Grouped Transaction Timeline */}
      <TransactionList
        title={`Entries (${filtered.length})`}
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

      {/* Clean Liquid Glass Filter Sheet */}
      {filtersOpen && (
        <Modal
          open
          onOpenChange={setFiltersOpen}
          title="Filter activity"
        >
          <div className="space-y-4">
            {members.length > 0 && (
              <div>
                <div className="mb-2 text-xs font-medium text-[#52525B]">Member</div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setMemberFilter("all");
                      setVisibleCount(PAGE_SIZE);
                    }}
                    className={`rounded-xl px-3 py-1.5 text-xs font-medium cursor-pointer ${
                      memberFilter === "all"
                        ? "bg-[#1C1C1E] text-white"
                        : "border border-stone-900/10 bg-[#F6F5F2] text-[#52525B]"
                    }`}
                  >
                    Everyone
                  </button>
                  {members.map((m) => {
                    const active = memberFilter === m.user_id;
                    return (
                      <button
                        key={m.user_id}
                        type="button"
                        onClick={() => {
                          setMemberFilter(active ? "all" : m.user_id);
                          setVisibleCount(PAGE_SIZE);
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
                          active
                            ? "bg-[#1C1C1E] text-white"
                            : "border border-stone-900/10 bg-[#F6F5F2] text-[#52525B]"
                        }`}
                      >
                        <span
                          className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[9px] font-semibold text-white"
                          style={{ backgroundColor: m.profile.avatar_color }}
                        >
                          {getInitials(m.profile.full_name)}
                        </span>
                        <span>{m.profile.full_name.split(" ")[0]}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {availableMonths.length > 0 && (
              <div>
                <div className="mb-2 text-xs font-medium text-[#52525B]">Month</div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setMonthFilter("all");
                      setVisibleCount(PAGE_SIZE);
                    }}
                    className={`rounded-xl px-3 py-1.5 text-xs font-medium cursor-pointer ${
                      monthFilter === "all"
                        ? "bg-[#1C1C1E] text-white"
                        : "border border-stone-900/10 bg-[#F6F5F2] text-[#52525B]"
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
                        className={`rounded-xl px-3 py-1.5 font-mono text-xs font-medium cursor-pointer ${
                          active
                            ? "bg-[#1C1C1E] text-white"
                            : "border border-stone-900/10 bg-[#F6F5F2] text-[#52525B]"
                        }`}
                      >
                        {formatMonthChip(ym)}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {filter !== "contribution" && (
              <div>
                <div className="mb-2 text-xs font-medium text-[#52525B]">Category</div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setCategoryFilter("all");
                      setVisibleCount(PAGE_SIZE);
                    }}
                    className={`rounded-xl px-3 py-1.5 text-xs font-medium cursor-pointer ${
                      categoryFilter === "all"
                        ? "bg-[#1C1C1E] text-white"
                        : "border border-stone-900/10 bg-[#F6F5F2] text-[#52525B]"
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
                        className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium cursor-pointer ${
                          active
                            ? "bg-[#1C1C1E] text-white"
                            : "border border-stone-900/10 bg-[#F6F5F2] text-[#52525B]"
                        }`}
                      >
                        <CategoryIcon category={cat.id} className="h-3.5 w-3.5" />
                        <span>{cat.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5 pt-2">
              <SoftButton
                onClick={() => {
                  setMemberFilter("all");
                  setMonthFilter("all");
                  setCategoryFilter("all");
                  setVisibleCount(PAGE_SIZE);
                }}
                className="w-full"
              >
                Reset
              </SoftButton>
              <SoftButton
                variant="filled"
                onClick={() => setFiltersOpen(false)}
                className="w-full"
              >
                Show {filtered.length}
              </SoftButton>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
