import { useEffect, useState } from "react";
import type { DailyBarPoint } from "../lib/analytics";
import { formatCompactTZS, formatFullDayLabel, formatTZS } from "../lib/format";

interface WeeklyBarChartProps {
  dailySeries: DailyBarPoint[];
  periodKind: "week" | "month";
  comparisonLabel: string;
  spentDeltaPct: number | null;
  appliedAdvanceCredit?: number;
  reservedForFutureWeeks?: number;
}

function computeNiceAxisMax(maxVal: number): number {
  if (!Number.isFinite(maxVal) || maxVal <= 0) return 4;
  const rawStep = maxVal / 4;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const normalized = rawStep / magnitude;
  const niceNorm = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 2.5 ? 2.5 : normalized <= 5 ? 5 : 10;
  return niceNorm * magnitude * 4;
}

export function WeeklyBarChart({
  dailySeries,
  periodKind,
  comparisonLabel,
  spentDeltaPct,
  appliedAdvanceCredit = 0,
  reservedForFutureWeeks = 0,
}: WeeklyBarChartProps) {
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const seriesKey = dailySeries.map((d) => d.iso).join(",");

  useEffect(() => {
    setSelectedIndex(null);
  }, [seriesKey]);

  const activeDay = selectedIndex !== null ? (dailySeries[selectedIndex] ?? null) : null;
  const periodContributed = dailySeries.reduce((sum, d) => sum + d.contributed, 0);
  const periodSpent = dailySeries.reduce((sum, d) => sum + d.spent, 0);
  const displayContributed = activeDay
    ? activeDay.contributed
    : Math.max(0, periodContributed - reservedForFutureWeeks + appliedAdvanceCredit);
  const displaySpent = activeDay ? activeDay.spent : periodSpent;
  const hasActivity = periodContributed > 0 || appliedAdvanceCredit > 0 || periodSpent > 0;
  const activeSubtitle = activeDay
    ? periodKind === "month"
      ? `${activeDay.dayShort} · ${activeDay.detailLabel}`
      : formatFullDayLabel(activeDay.iso)
    : periodKind === "month"
      ? "Full month total · tap a bar to inspect"
      : "Full week total · tap a bar to inspect";

  const toggleIndex = (idx: number) => {
    setSelectedIndex((prev) => (prev === idx ? null : idx));
  };

  const maxDataVal = dailySeries.reduce(
    (max, d) => Math.max(max, d.contributed, d.spent),
    0,
  );
  const yMax = computeNiceAxisMax(maxDataVal);
  const yTicks = [yMax, yMax * 0.75, yMax * 0.5, yMax * 0.25, 0];

  return (
    <section className="rounded-2xl border border-stone-900/[0.08] bg-white p-4">
      <div className="flex items-center justify-between mb-3">
        <div>
          <h2 className="text-base font-semibold text-[#1C1C1E]">Pool vs. spend</h2>
          {hasActivity && (
            <p className="text-xs text-[#8E8E93] mt-0.5">{activeSubtitle}</p>
          )}
        </div>
        {activeDay ? (
          <button
            type="button"
            onClick={() => setSelectedIndex(null)}
            className="rounded-lg border border-stone-900/10 bg-[#F6F5F2] px-2 py-1 text-[11px] font-medium text-[#1C1C1E] hover:bg-stone-200/60 transition-colors cursor-pointer"
          >
            All {periodKind}
          </button>
        ) : (
          <span className="font-mono text-[11px] text-[#8E8E93]">
            {periodKind === "month"
              ? "W1 - W5"
              : `${dailySeries[0]?.dayShort ?? "Mon"} - ${dailySeries[dailySeries.length - 1]?.dayShort ?? "Sun"}`}
          </span>
        )}
      </div>

      {!hasActivity ? (
        <div className="my-3 rounded-xl bg-[#F6F5F2] py-10 px-4 text-center">
          <p className="text-sm font-medium text-[#52525B]">
            No activity recorded this {periodKind}
          </p>
          <p className="mt-1 text-xs text-[#8E8E93]">
            Use the + button below to record a contribution or household expense
          </p>
        </div>
      ) : (
        <>
          <div className="mb-3 grid grid-cols-2 gap-3 rounded-xl bg-[#F6F5F2] px-3 py-2.5">
            <div>
              <div className="flex items-center gap-1.5 text-[11px] text-[#52525B]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#C6A87C]" />
                <span>Contributed</span>
              </div>
              <div className="mt-0.5 text-sm font-semibold text-[#1C1C1E] tabular-nums">
                {formatTZS(displayContributed)}
              </div>
            </div>
            <div>
              <div className="flex items-center gap-1.5 text-[11px] text-[#52525B]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#1C1C1E]" />
                <span>Spent</span>
              </div>
              <div className="mt-0.5 text-sm font-semibold text-[#1C1C1E] tabular-nums">
                {formatTZS(displaySpent)}
              </div>
            </div>
          </div>

          {/* Instant zero-dependency paired bar chart (no Recharts bundle or layout skeleton delay) */}
          <div className="w-full select-none pt-1">
            <div className="flex items-stretch gap-2">
              {/* Y-Axis ticks */}
              <div className="flex h-[164px] w-10 shrink-0 flex-col justify-between text-right font-mono text-[11px] leading-none text-[#8E8E93] tabular-nums">
                {yTicks.map((tick, idx) => (
                  <span key={idx}>{tick === 0 ? "0" : formatCompactTZS(tick)}</span>
                ))}
              </div>

              {/* Plot Area */}
              <div className="relative flex-1 h-[164px]">
                {/* Horizontal dashed gridlines */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 flex flex-col justify-between"
                >
                  {[0, 1, 2, 3].map((row) => (
                    <div key={row} className="w-full border-t border-dashed border-[#EFECE6]" />
                  ))}
                  <div className="w-full border-t border-[#EFECE6]" />
                </div>

                {/* Interactive Bar Columns */}
                <div className="relative z-10 flex h-full items-end justify-between gap-1 px-1">
                  {dailySeries.map((entry, idx) => {
                    const isActive = selectedIndex === null || idx === selectedIndex;
                    const contribPct =
                      entry.contributed > 0
                        ? Math.max(3, Math.min(100, (entry.contributed / yMax) * 100))
                        : 0;
                    const spentPct =
                      entry.spent > 0
                        ? Math.max(3, Math.min(100, (entry.spent / yMax) * 100))
                        : 0;

                    return (
                      <button
                        key={entry.iso}
                        type="button"
                        aria-label={`${entry.dayShort}: contributed ${formatTZS(entry.contributed)}, spent ${formatTZS(entry.spent)}`}
                        aria-pressed={selectedIndex === idx}
                        onClick={() => toggleIndex(idx)}
                        className="flex h-full flex-1 items-end justify-center gap-1 rounded-t-md focus-visible:outline-2 focus-visible:outline-stone-900 cursor-pointer"
                      >
                        <span
                          className="w-2.5 sm:w-3 max-w-[14px] rounded-t-[4px] rounded-b-[2px] transition-colors duration-150"
                          style={{
                            height: `${contribPct}%`,
                            backgroundColor: isActive ? "#C6A87C" : "#E7E5E4",
                          }}
                        />
                        <span
                          className="w-2.5 sm:w-3 max-w-[14px] rounded-t-[4px] rounded-b-[2px] transition-colors duration-150"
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

            {/* X-Axis labels */}
            <div className="flex items-center justify-between gap-1 pl-12 pr-1 pt-2">
              {dailySeries.map((entry, idx) => {
                const isSelected = selectedIndex === idx;
                return (
                  <button
                    key={`x-${entry.iso}`}
                    type="button"
                    onClick={() => toggleIndex(idx)}
                    className={`flex-1 text-center font-mono text-[11px] leading-none cursor-pointer ${
                      isSelected ? "font-semibold text-[#1C1C1E]" : "text-[#8E8E93]"
                    }`}
                  >
                    {entry.dayShort}
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}

      {/* Footer Legend & Delta */}
      <div className="mt-3 flex items-center justify-between border-t border-stone-900/[0.06] pt-3 text-xs">
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5 text-[#52525B]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#C6A87C]" />
            <span>Contributed</span>
          </span>
          <span className="inline-flex items-center gap-1.5 text-[#52525B]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#1C1C1E]" />
            <span>Spent</span>
          </span>
        </div>
        {spentDeltaPct !== null && (
          <span className="inline-flex items-center gap-1 text-[11px] tabular-nums">
            <span
              className={`font-medium ${
                spentDeltaPct <= 0 ? "text-emerald-700" : "text-rose-700"
              }`}
            >
              {spentDeltaPct >= 0 ? "+" : "-"}
              {Math.abs(spentDeltaPct)}%
            </span>
            <span className="text-[#8E8E93]">{comparisonLabel.toLowerCase()}</span>
          </span>
        )}
      </div>
    </section>
  );
}
