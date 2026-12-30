import { useEffect, useState } from "react";
import type { CategoryBreakdownItem, DailyBarPoint } from "../lib/analytics";
import { formatCompactTZS, formatFullDayLabel, formatTZS } from "../lib/format";
import { CategoryIcon } from "./CategoryIcon";
import { SoftSegmented } from "./LightControls";

interface HomeInsightsCardProps {
  categories: CategoryBreakdownItem[];
  dailySeries: DailyBarPoint[];
  periodKind: "week" | "month";
  onOpenLedger: () => void;
}

function computeNiceAxisMax(maxVal: number): number {
  if (!Number.isFinite(maxVal) || maxVal <= 0) return 4;
  const rawStep = maxVal / 4;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const normalized = rawStep / magnitude;
  const niceNorm =
    normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 2.5 ? 2.5 : normalized <= 5 ? 5 : 10;
  return niceNorm * magnitude * 4;
}

export function HomeInsightsCard({
  categories,
  dailySeries,
  periodKind,
  onOpenLedger,
}: HomeInsightsCardProps) {
  const [mode, setMode] = useState<"spending" | "trend">("spending");
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const seriesKey = dailySeries.map((d) => d.iso).join(",");

  useEffect(() => {
    setSelectedIndex(null);
  }, [seriesKey]);

  const activeDay = selectedIndex !== null ? (dailySeries[selectedIndex] ?? null) : null;
  const hasTrendActivity = dailySeries.some((d) => d.contributed > 0 || d.spent > 0);
  const maxDataVal = dailySeries.reduce((max, d) => Math.max(max, d.contributed, d.spent), 0);
  const yMax = computeNiceAxisMax(maxDataVal);
  const yTicks = [yMax, yMax * 0.5, 0];

  return (
    <section className="rounded-2xl border border-stone-900/[0.08] bg-white p-4 space-y-3.5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-[#1C1C1E]">Insights</h2>
        <button
          type="button"
          onClick={onOpenLedger}
          className="text-xs font-medium text-[#8F703F] hover:text-[#1C1C1E] transition-colors cursor-pointer"
        >
          Open activity
        </button>
      </div>

      <SoftSegmented
        value={mode}
        onValueChange={(v) => setMode(v as "spending" | "trend")}
        items={[
          { value: "spending", label: "Spending" },
          { value: "trend", label: "Daily trend" },
        ]}
      />

      {mode === "spending" ? (
        categories.length === 0 ? (
          <div className="rounded-xl bg-[#F6F5F2] py-7 px-4 text-center">
            <p className="text-sm font-medium text-[#52525B]">
              No expenses this {periodKind}
            </p>
            <p className="mt-1 text-xs text-[#8E8E93]">
              Category breakdown appears once you log an expense
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {/* Single Clean Stacked Share Bar */}
            <div className="flex h-2 w-full overflow-hidden rounded-full bg-stone-100 gap-0.5">
              {categories.map((cat, idx) => (
                <div
                  key={cat.id}
                  style={{
                    width: `${Math.max(4, cat.percent)}%`,
                    backgroundColor: idx === 0 ? "#1C1C1E" : idx === 1 ? "#C6A87C" : "#A8A29E",
                  }}
                  className="h-full first:rounded-l-full last:rounded-r-full transition-[width] duration-300"
                />
              ))}
            </div>

            {/* Clean Borderless Category Rows (No Redundant Per-Row Progress Bars) */}
            <div className="divide-y divide-stone-900/[0.06]">
              {categories.map((cat, idx) => {
                const dotColor = idx === 0 ? "#1C1C1E" : idx === 1 ? "#C6A87C" : "#A8A29E";
                return (
                  <div
                    key={cat.id}
                    className="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0 text-sm"
                  >
                    <span className="inline-flex items-center gap-2.5 min-w-0 font-medium text-[#1C1C1E]">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: dotColor }}
                      />
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#F6F5F2] text-[#52525B]">
                        <CategoryIcon category={cat.id} className="h-3.5 w-3.5" />
                      </span>
                      <span className="truncate">{cat.label}</span>
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-2 tabular-nums">
                      <span className="font-mono text-[11px] text-[#8E8E93]">{cat.percent}%</span>
                      <span className="font-semibold text-[#1C1C1E]">{formatTZS(cat.amount)}</span>
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )
      ) : !hasTrendActivity ? (
        <div className="rounded-xl bg-[#F6F5F2] py-7 px-4 text-center">
          <p className="text-sm font-medium text-[#52525B]">
            No activity recorded this {periodKind}
          </p>
          <p className="mt-1 text-xs text-[#8E8E93]">
            Tap + below to record a contribution or expense
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Interactive Day Detail Pill — only appears when user taps a bar */}
          {activeDay ? (
            <div className="flex items-center justify-between gap-2 rounded-xl bg-[#F6F5F2] px-3 py-2 text-xs">
              <div className="min-w-0">
                <div className="font-medium text-[#1C1C1E] truncate">
                  {periodKind === "month"
                    ? `${activeDay.dayShort} · ${activeDay.detailLabel}`
                    : formatFullDayLabel(activeDay.iso)}
                </div>
                <div className="mt-0.5 text-[11px] text-[#52525B] tabular-nums">
                  In <strong className="text-[#1C1C1E]">{formatTZS(activeDay.contributed)}</strong> ·
                  Out <strong className="text-[#1C1C1E]">{formatTZS(activeDay.spent)}</strong>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedIndex(null)}
                className="shrink-0 rounded-lg bg-white px-2 py-1 text-[11px] font-medium text-[#52525B] border border-stone-900/10 cursor-pointer"
              >
                Reset
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between text-[11px] text-[#8E8E93]">
              <span>Tap any bar to inspect exact day</span>
              <span className="inline-flex items-center gap-3">
                <span className="inline-flex items-center gap-1">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#C6A87C]" />
                  In
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#1C1C1E]" />
                  Out
                </span>
              </span>
            </div>
          )}

          {/* Compact Paired Bar Chart */}
          <div className="w-full select-none pt-1">
            <div className="flex items-stretch gap-2">
              <div className="flex h-[132px] w-9 shrink-0 flex-col justify-between text-right font-mono text-[10px] leading-none text-[#8E8E93] tabular-nums">
                {yTicks.map((tick, idx) => (
                  <span key={idx}>{tick === 0 ? "0" : formatCompactTZS(tick)}</span>
                ))}
              </div>

              <div className="relative flex-1 h-[132px]">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 flex flex-col justify-between"
                >
                  <div className="w-full border-t border-dashed border-[#EFECE6]" />
                  <div className="w-full border-t border-dashed border-[#EFECE6]" />
                  <div className="w-full border-t border-[#EFECE6]" />
                </div>

                <div className="relative z-10 flex h-full items-end justify-between gap-1 px-1">
                  {dailySeries.map((entry, idx) => {
                    const isActive = selectedIndex === null || idx === selectedIndex;
                    const contribPct =
                      entry.contributed > 0
                        ? Math.max(4, Math.min(100, (entry.contributed / yMax) * 100))
                        : 0;
                    const spentPct =
                      entry.spent > 0
                        ? Math.max(4, Math.min(100, (entry.spent / yMax) * 100))
                        : 0;

                    return (
                      <button
                        key={entry.iso}
                        type="button"
                        aria-label={`${entry.dayShort}: contributed ${formatTZS(entry.contributed)}, spent ${formatTZS(entry.spent)}`}
                        aria-pressed={selectedIndex === idx}
                        onClick={() => setSelectedIndex((prev) => (prev === idx ? null : idx))}
                        className="flex h-full flex-1 items-end justify-center gap-1 rounded-t-md focus-visible:outline-2 focus-visible:outline-stone-900 cursor-pointer"
                      >
                        <span
                          className="w-2.5 max-w-[12px] rounded-t-[4px] rounded-b-[2px] transition-colors duration-150"
                          style={{
                            height: `${contribPct}%`,
                            backgroundColor: isActive ? "#C6A87C" : "#E7E5E4",
                          }}
                        />
                        <span
                          className="w-2.5 max-w-[12px] rounded-t-[4px] rounded-b-[2px] transition-colors duration-150"
                          style={{
                            height: `${spentPct}%`,
                            backgroundColor: isActive ? "#1C1C1E" : "#D6D3D1",
                          }}
                        />
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-1 pl-11 pr-1 pt-2">
              {dailySeries.map((entry, idx) => (
                <button
                  key={`x-${entry.iso}`}
                  type="button"
                  onClick={() => setSelectedIndex((prev) => (prev === idx ? null : idx))}
                  className={`flex-1 text-center font-mono text-[11px] leading-none cursor-pointer ${
                    selectedIndex === idx ? "font-semibold text-[#1C1C1E]" : "text-[#8E8E93]"
                  }`}
                >
                  {entry.dayShort}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
