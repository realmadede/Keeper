import { Check } from "lucide-react";
import type { MemberContributionStatus } from "../lib/analytics";
import { formatCompactTZS, formatTZS, getInitials } from "../lib/format";

interface HomeHeroCardProps {
  allTimeBalance: number;
  totalContributed: number;
  totalSpent: number;
  effectiveTarget: number;
  appliedAdvanceCredit?: number;
  reservedForFutureWeeks?: number;
  periodLabel: string;
  comparisonLabel: string;
  spentDeltaPct: number | null;
  memberStatuses: MemberContributionStatus[];
  currentUserId: string;
  onOpenPool: () => void;
}

export function HomeHeroCard({
  allTimeBalance,
  totalContributed,
  totalSpent,
  effectiveTarget,
  appliedAdvanceCredit = 0,
  reservedForFutureWeeks = 0,
  periodLabel,
  comparisonLabel,
  spentDeltaPct,
  memberStatuses,
  currentUserId,
  onOpenPool,
}: HomeHeroCardProps) {
  const hasTarget = effectiveTarget > 0;
  const rawPct = hasTarget ? Math.round((totalSpent / effectiveTarget) * 100) : 0;
  const barPct = Math.min(100, Math.max(0, rawPct));
  const overspent = hasTarget ? Math.max(0, totalSpent - effectiveTarget) : 0;
  const leftInBudget = hasTarget ? Math.max(0, effectiveTarget - totalSpent) : 0;

  return (
    <section
      data-keeper-hero
      className="relative overflow-hidden rounded-[24px] border border-[#C6A87C]/25 bg-[#1C1C1E] p-5 text-white shadow-[0_14px_34px_rgba(28,28,30,0.18)]"
    >
      {/* Subtle warm brass ambient sheen */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-16 -right-12 h-40 w-40 rounded-full bg-[#C6A87C]/15 blur-2xl"
      />

      {/* Eyebrow & Period Pill */}
      <div className="relative flex items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-300">
          <span className="h-1.5 w-1.5 rounded-full bg-[#E4CCA0]" />
          <span>Cash on hand</span>
        </div>
        <span className="rounded-full border border-white/10 bg-white/[0.07] px-2.5 py-0.5 text-[11px] font-medium text-stone-300">
          {periodLabel}
        </span>
      </div>

      {/* Hero Anchor Figure */}
      <div
        className={`relative mt-2 text-[32px] font-bold tracking-tight tabular-nums leading-none ${
          allTimeBalance >= 0 ? "text-white" : "text-rose-300"
        }`}
      >
        {formatTZS(allTimeBalance)}
      </div>

      {/* Embedded Budget Pace Bar */}
      {hasTarget && (
        <div className="relative mt-4 space-y-1.5">
          <div className="flex items-baseline justify-between gap-2 text-xs tabular-nums">
            <span className="text-stone-300">
              Spent <strong className="font-semibold text-white">{formatTZS(totalSpent)}</strong>{" "}
              <span className="text-stone-400">of {formatTZS(effectiveTarget)}</span>
            </span>
            {overspent > 0 ? (
              <span className="font-medium text-rose-300">+{formatTZS(overspent)} over</span>
            ) : (
              <span className="font-medium text-[#E4CCA0]">{formatTZS(leftInBudget)} left</span>
            )}
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/12">
            <div
              className={`h-full rounded-full transition-[width] duration-300 ${
                overspent > 0 ? "bg-rose-400" : "bg-[#E4CCA0]"
              }`}
              style={{ width: `${barPct}%` }}
            />
          </div>
        </div>
      )}

      {/* Quiet Secondary Figures: Pooled & Spent */}
      <div className="relative mt-4 grid grid-cols-2 gap-3 border-t border-white/10 pt-3.5">
        <div className="min-w-0">
          <div className="text-[11px] text-stone-400">Pooled</div>
          <div className="mt-0.5 truncate text-sm font-semibold text-white tabular-nums">
            {formatTZS(totalContributed)}
          </div>
          {reservedForFutureWeeks > 0 ? (
            <div className="mt-0.5 truncate text-[11px] text-[#E4CCA0] tabular-nums">
              +{formatCompactTZS(reservedForFutureWeeks)} for next weeks
            </div>
          ) : appliedAdvanceCredit > 0 ? (
            <div className="mt-0.5 truncate text-[11px] text-[#E4CCA0] tabular-nums">
              Incl. {formatCompactTZS(appliedAdvanceCredit)} early
            </div>
          ) : null}
        </div>

        <div className="min-w-0 border-l border-white/10 pl-3">
          <div className="text-[11px] text-stone-400">Spent</div>
          <div className="mt-0.5 truncate text-sm font-semibold text-white tabular-nums">
            {formatTZS(totalSpent)}
          </div>
          {spentDeltaPct !== null && (
            <div className="mt-0.5 truncate text-[11px] tabular-nums">
              <span className={spentDeltaPct <= 0 ? "text-emerald-300" : "text-rose-300"}>
                {spentDeltaPct >= 0 ? "+" : "-"}
                {Math.abs(spentDeltaPct)}%
              </span>{" "}
              <span className="text-stone-400">{comparisonLabel.toLowerCase()}</span>
            </div>
          )}
        </div>
      </div>

      {/* Roommate Weekly Pulse Dots */}
      {memberStatuses.length > 0 && (
        <button
          type="button"
          onClick={onOpenPool}
          className="relative mt-3.5 flex w-full flex-wrap items-center gap-1.5 border-t border-white/10 pt-3 text-left cursor-pointer group"
        >
          {memberStatuses.map((ms) => {
            const isSelf = ms.member.user_id === currentUserId;
            const firstName = isSelf
              ? "You"
              : ms.member.profile.full_name.trim().split(/\s+/)[0] || "Member";
            const isDone = ms.remainingDue <= 0;
            return (
              <span
                key={ms.member.user_id}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.07] py-1 pl-1 pr-2.5 text-[11px] font-medium text-stone-200 transition-colors group-hover:bg-white/[0.12]"
              >
                <span
                  className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[9px] font-bold text-white"
                  style={{ backgroundColor: ms.member.profile.avatar_color }}
                >
                  {getInitials(ms.member.profile.full_name)}
                </span>
                <span>{firstName}</span>
                {isDone ? (
                  <Check className="h-3 w-3 text-[#E4CCA0]" strokeWidth={2.5} />
                ) : (
                  <span className="font-mono text-[10px] text-[#E4CCA0] tabular-nums">
                    {formatCompactTZS(ms.remainingDue)} left
                  </span>
                )}
              </span>
            );
          })}
        </button>
      )}
    </section>
  );
}
