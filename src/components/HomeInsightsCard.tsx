import { useId, useMemo, useRef, useState, type PointerEvent } from "react";
import {
  computeSpendTrajectory,
  type CategoryBreakdownItem,
  type WeekWindow,
} from "../lib/analytics";
import { formatCompactTZS, formatTZS } from "../lib/format";
import type { Transaction } from "../types";
import { CategoryIcon } from "./CategoryIcon";
import { SoftSegmented } from "./LightControls";

interface HomeInsightsCardProps {
  categories: CategoryBreakdownItem[];
  transactions: Transaction[];
  periodWindow: WeekWindow;
  effectiveTarget: number;
  onOpenLedger: () => void;
}

function buildSmoothPath(coords: { x: number; y: number }[]): string {
  if (coords.length === 0) return "";
  if (coords.length === 1) return `M ${coords[0].x} ${coords[0].y}`;
  let d = `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
  for (let i = 0; i < coords.length - 1; i++) {
    const p0 = coords[Math.max(0, i - 1)];
    const p1 = coords[i];
    const p2 = coords[i + 1];
    const p3 = coords[Math.min(coords.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

export function HomeInsightsCard({
  categories,
  transactions,
  periodWindow,
  effectiveTarget,
  onOpenLedger,
}: HomeInsightsCardProps) {
  const [mode, setMode] = useState<"spending" | "forecast">("spending");
  const [scrubIndex, setScrubIndex] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const gradId = useId().replace(/:/g, "");

  const trajectory = useMemo(
    () => computeSpendTrajectory(transactions, periodWindow, effectiveTarget),
    [effectiveTarget, periodWindow, transactions],
  );

  // SVG coordinate system
  const W = 320;
  const H = 136;
  const PAD_X = 6;
  const PAD_TOP = 14;
  const PAD_BOTTOM = 12;
  const plotW = W - PAD_X * 2;
  const plotH = H - PAD_TOP - PAD_BOTTOM;

  const totalPoints = Math.max(2, trajectory.points.length);
  const maxVal = Math.max(
    1,
    trajectory.currentSpent,
    trajectory.projectedTotal,
    effectiveTarget,
  ) * 1.12;

  const xFor = (idx: number) =>
    PAD_X + (totalPoints > 1 ? (idx / (totalPoints - 1)) * plotW : 0);
  const yFor = (val: number) =>
    PAD_TOP + plotH - Math.min(1, Math.max(0, val / maxVal)) * plotH;

  const actualCoords = useMemo(
    () =>
      trajectory.points
        .slice(0, trajectory.lastActualIndex + 1)
        .map((p, idx) => ({ x: xFor(idx), y: yFor(p.cumulativeSpent) })),
    [trajectory, maxVal],
  );

  const actualLinePath = useMemo(() => buildSmoothPath(actualCoords), [actualCoords]);
  const actualAreaPath = useMemo(() => {
    if (actualCoords.length < 2) return "";
    const last = actualCoords[actualCoords.length - 1];
    const first = actualCoords[0];
    const baseY = (PAD_TOP + plotH).toFixed(1);
    return `${actualLinePath} L ${last.x.toFixed(1)} ${baseY} L ${first.x.toFixed(1)} ${baseY} Z`;
  }, [actualCoords, actualLinePath, plotH]);

  const lastActual = actualCoords[actualCoords.length - 1];
  const endX = xFor(totalPoints - 1);
  const projY = yFor(trajectory.projectedTotal);
  const ceilingY = effectiveTarget > 0 ? yFor(effectiveTarget) : null;
  const forecastColor = trajectory.willExceedBudget ? "#F43F5E" : "#C6A87C";

  // Soft confidence cone around projected end
  const coneSpread = Math.min(16, Math.max(6, plotH * 0.1));
  const conePath =
    trajectory.remainingDays > 0 && lastActual
      ? `M ${lastActual.x.toFixed(1)} ${lastActual.y.toFixed(1)} L ${endX.toFixed(1)} ${Math.max(PAD_TOP, projY - coneSpread).toFixed(1)} L ${endX.toFixed(1)} ${Math.min(PAD_TOP + plotH, projY + coneSpread).toFixed(1)} Z`
      : "";

  const updateScrubFromClientX = (clientX: number) => {
    const svg = svgRef.current;
    if (!svg || trajectory.points.length === 0) return;
    const rect = svg.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
    const idx = Math.min(
      trajectory.lastActualIndex,
      Math.max(0, Math.round(ratio * (totalPoints - 1))),
    );
    setScrubIndex(idx);
  };

  const handlePointerDown = (e: PointerEvent<SVGSVGElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    updateScrubFromClientX(e.clientX);
  };

  const handlePointerMove = (e: PointerEvent<SVGSVGElement>) => {
    if (e.buttons === 0 && scrubIndex === null) return;
    updateScrubFromClientX(e.clientX);
  };

  const scrubbedPoint =
    scrubIndex !== null ? (trajectory.points[scrubIndex] ?? null) : null;
  const scrubbedCoord =
    scrubIndex !== null ? (actualCoords[scrubIndex] ?? null) : null;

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
        onValueChange={(v) => {
          setMode(v as "spending" | "forecast");
          setScrubIndex(null);
        }}
        items={[
          { value: "spending", label: "Spending" },
          { value: "forecast", label: "Forecast" },
        ]}
      />

      {mode === "spending" ? (
        categories.length === 0 ? (
          <div className="rounded-xl bg-[#F6F5F2] py-7 px-4 text-center">
            <p className="text-sm font-medium text-[#52525B]">
              No expenses this {periodWindow.kind}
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

            {/* Clean Borderless Category Rows */}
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
      ) : (
        <div className="space-y-3">
          {/* Header Subtitle or Live Scrub Readout */}
          <div className="flex items-center justify-between gap-2 min-h-[28px]">
            {scrubbedPoint ? (
              <div className="flex w-full items-center justify-between gap-2 rounded-xl bg-[#F6F5F2] px-3 py-1.5 text-xs tabular-nums">
                <span className="font-medium text-[#1C1C1E]">
                  {scrubbedPoint.label}:{" "}
                  <strong>{formatTZS(scrubbedPoint.cumulativeSpent)}</strong>
                  {scrubbedPoint.dailySpent > 0 && (
                    <span className="ml-1.5 text-[#8E8E93]">
                      (+{formatCompactTZS(scrubbedPoint.dailySpent)} that day)
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => setScrubIndex(null)}
                  className="text-[11px] font-medium text-[#8F703F] cursor-pointer"
                >
                  Done
                </button>
              </div>
            ) : (
              <>
                <span className="text-[11px] text-[#8E8E93]">
                  {trajectory.rangeLabel} · Tap or scrub curve
                </span>
                {effectiveTarget > 0 && (
                  <span className="font-mono text-[10px] text-[#8E8E93] tabular-nums">
                    Target {formatCompactTZS(effectiveTarget)}
                  </span>
                )}
              </>
            )}
          </div>

          {/* Interactive Smooth Spend Trajectory & Forecast Curve */}
          <div data-no-tab-swipe className="relative w-full select-none touch-none">
            <svg
              ref={svgRef}
              viewBox={`0 0 ${W} ${H}`}
              className="h-[144px] w-full overflow-visible cursor-crosshair"
              role="img"
              aria-label={`Spend trajectory and forecast from ${trajectory.rangeLabel}`}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={() => {}}
            >
              <defs>
                <linearGradient id={`area-${gradId}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#C6A87C" stopOpacity="0.32" />
                  <stop offset="100%" stopColor="#C6A87C" stopOpacity="0.02" />
                </linearGradient>
                <linearGradient id={`cone-${gradId}`} x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor={forecastColor} stopOpacity="0.18" />
                  <stop offset="100%" stopColor={forecastColor} stopOpacity="0.04" />
                </linearGradient>
              </defs>

              {/* Subtle Horizontal Gridlines */}
              {[0.25, 0.5, 0.75, 1].map((frac) => {
                const y = PAD_TOP + plotH * frac;
                return (
                  <line
                    key={frac}
                    x1={PAD_X}
                    x2={W - PAD_X}
                    y1={y}
                    y2={y}
                    stroke="currentColor"
                    strokeOpacity={0.07}
                    strokeWidth={1}
                  />
                );
              })}

              {/* Budget Ceiling Dashed Line */}
              {ceilingY !== null && (
                <line
                  x1={PAD_X}
                  x2={W - PAD_X}
                  y1={ceilingY}
                  y2={ceilingY}
                  stroke="#8F703F"
                  strokeOpacity={0.35}
                  strokeWidth={1}
                  strokeDasharray="4 4"
                />
              )}

              {/* Forecast Confidence Cone */}
              {conePath && <path d={conePath} fill={`url(#cone-${gradId})`} />}

              {/* Actual Cumulative Spend Gradient Fill */}
              {actualAreaPath && <path d={actualAreaPath} fill={`url(#area-${gradId})`} />}

              {/* Dashed Forecast Projection Line */}
              {trajectory.remainingDays > 0 && lastActual && (
                <line
                  x1={lastActual.x}
                  y1={lastActual.y}
                  x2={endX}
                  y2={projY}
                  stroke={forecastColor}
                  strokeWidth={2}
                  strokeDasharray="4 4"
                  strokeLinecap="round"
                />
              )}

              {/* Actual Cumulative Spend Curve */}
              {actualLinePath && (
                <path
                  d={actualLinePath}
                  fill="none"
                  stroke="#C6A87C"
                  strokeWidth={2.25}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}

              {/* Glowing Current Day Anchor Dot */}
              {lastActual && (
                <g>
                  <circle
                    cx={lastActual.x}
                    cy={lastActual.y}
                    r={6}
                    fill="#C6A87C"
                    fillOpacity={0.22}
                  />
                  <circle cx={lastActual.x} cy={lastActual.y} r={3.2} fill="#C6A87C" />
                </g>
              )}

              {/* Active Scrub Crosshair */}
              {scrubbedCoord && (
                <g>
                  <line
                    x1={scrubbedCoord.x}
                    x2={scrubbedCoord.x}
                    y1={PAD_TOP}
                    y2={PAD_TOP + plotH}
                    stroke="#C6A87C"
                    strokeOpacity={0.5}
                    strokeWidth={1}
                    strokeDasharray="2 2"
                  />
                  <circle
                    cx={scrubbedCoord.x}
                    cy={scrubbedCoord.y}
                    r={4.5}
                    fill="#1C1C1E"
                    stroke="#E4CCA0"
                    strokeWidth={2}
                  />
                </g>
              )}
            </svg>
          </div>

          {/* 3 Plain-Human Household Metrics */}
          <div className="grid grid-cols-3 gap-2 border-t border-stone-900/[0.06] pt-3">
            <div className="min-w-0">
              <div className="text-[11px] text-[#8E8E93]">Daily pace</div>
              <div className="mt-0.5 truncate text-xs font-semibold text-[#1C1C1E] tabular-nums">
                {formatTZS(trajectory.dailyPace)}/d
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[11px] text-[#8E8E93]">Projected</div>
              <div
                className={`mt-0.5 truncate text-xs font-semibold tabular-nums ${
                  trajectory.willExceedBudget ? "text-rose-700" : "text-[#1C1C1E]"
                }`}
              >
                {formatTZS(trajectory.projectedTotal)}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[11px] text-[#8E8E93]">Safe/day left</div>
              <div className="mt-0.5 truncate text-xs font-semibold text-[#8F703F] tabular-nums">
                {trajectory.safePerDayLeft !== null
                  ? `${formatTZS(trajectory.safePerDayLeft)}/d`
                  : "Cycle done"}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
