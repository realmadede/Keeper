import { useState } from "react";
import { FileText, TrendingDown, TrendingUp } from "lucide-react";
import type { MonthlyRecap } from "../lib/analytics";
import { formatTZS } from "../lib/format";
import type { Transaction } from "../types";

interface MonthlyRecapCardProps {
  recap: MonthlyRecap;
  onDownloadMonthlyPdf: (transactions: Transaction[], label: string) => Promise<void>;
}

export function MonthlyRecapCard({ recap, onDownloadMonthlyPdf }: MonthlyRecapCardProps) {
  const [exporting, setExporting] = useState(false);

  if (recap.monthTransactions.length === 0 && recap.prevSpent === 0) {
    return null;
  }

  const handleExport = async () => {
    if (recap.monthTransactions.length === 0 || exporting) return;
    setExporting(true);
    try {
      await onDownloadMonthlyPdf(recap.monthTransactions, `${recap.monthLabel} recap`);
    } finally {
      setExporting(false);
    }
  };

  const spentDown = recap.spentDeltaPercent !== null && recap.spentDeltaPercent < 0;
  const spentUp = recap.spentDeltaPercent !== null && recap.spentDeltaPercent > 0;

  return (
    <section className="rounded-2xl border border-stone-900/[0.08] bg-white p-4 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-[#1C1C1E]">{recap.monthLabel} recap</h2>
          <p className="text-xs text-[#52525B] mt-0.5">
            {recap.entryCount} {recap.entryCount === 1 ? "entry" : "entries"} this month
          </p>
        </div>

        {recap.spentDeltaPercent !== null && recap.prevSpent > 0 && (
          <span
            className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium tabular-nums ${
              spentDown
                ? "bg-emerald-50 text-emerald-700"
                : spentUp
                  ? "bg-amber-50 text-amber-800"
                  : "bg-stone-100 text-[#52525B]"
            }`}
          >
            {spentDown ? (
              <TrendingDown className="h-3 w-3" />
            ) : spentUp ? (
              <TrendingUp className="h-3 w-3" />
            ) : null}
            <span>
              {recap.spentDeltaPercent === 0
                ? `Same as ${recap.prevMonthShort}`
                : `${Math.abs(recap.spentDeltaPercent)}% ${spentDown ? "less" : "more"} than ${recap.prevMonthShort}`}
            </span>
          </span>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <div className="rounded-xl bg-[#F6F5F2] px-3 py-2.5">
          <div className="text-[11px] font-medium text-[#52525B]">Pooled</div>
          <div className="mt-0.5 text-sm font-semibold text-emerald-700 tabular-nums">
            {formatTZS(recap.totalPooled)}
          </div>
        </div>
        <div className="rounded-xl bg-[#F6F5F2] px-3 py-2.5">
          <div className="text-[11px] font-medium text-[#52525B]">Spent</div>
          <div className="mt-0.5 text-sm font-semibold text-[#1C1C1E] tabular-nums">
            {formatTZS(recap.totalSpent)}
          </div>
        </div>
      </div>

      {recap.topCategory && (
        <div className="text-xs text-[#52525B] tabular-nums">
          Top category:{" "}
          <span className="font-medium text-[#1C1C1E]">{recap.topCategory.label}</span> (
          {formatTZS(recap.topCategory.amount)}
          {recap.topCategory.deltaPercent !== null && recap.topCategory.prevAmount > 0
            ? `, ${
                recap.topCategory.deltaPercent === 0
                  ? `same as ${recap.prevMonthShort}`
                  : `${Math.abs(recap.topCategory.deltaPercent)}% ${
                      recap.topCategory.deltaPercent < 0 ? "down" : "up"
                    }`
              }`
            : ""}
          )
        </div>
      )}

      {recap.monthTransactions.length > 0 && (
        <button
          type="button"
          disabled={exporting}
          onClick={() => void handleExport()}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-stone-900/10 bg-[#F6F5F2] px-3 py-2 text-xs font-medium text-[#1C1C1E] hover:bg-stone-200/60 disabled:opacity-50 transition-colors cursor-pointer"
        >
          <FileText className="h-3.5 w-3.5 text-[#8F703F]" />
          <span>{exporting ? "Preparing monthly PDF..." : `Download ${recap.monthShort} PDF`}</span>
        </button>
      )}
    </section>
  );
}
