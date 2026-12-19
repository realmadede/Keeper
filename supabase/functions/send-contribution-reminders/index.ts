import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import {
  formatTZS,
  parseFirebaseServiceAccount,
  sendFcmMessages,
  verifyPushWebhookSecret,
} from "../_shared/fcm.ts";

interface WeeklyBoostEntry {
  weekStartISO?: string;
  extraPerMember?: number;
}

interface RecurringBillRow {
  id: string;
  household_id: string;
  title: string;
  amount: number;
  due_day: number;
  interval_months: number | null;
  last_paid_month: string | null;
  paid_mode: string | null;
  paid_by: string | null;
  settled_by: string[] | null;
  pool_amount_used: number | null;
  created_at: string;
}

interface BoughtNeedRow {
  id: string;
  household_id: string;
  title: string;
  actual_amount: number | null;
  estimated_amount: number | null;
  paid_mode: string | null;
  paid_by: string | null;
  settled_by: string[] | null;
  pool_amount_used: number | null;
  bought_at: string | null;
  created_at: string;
}

const WEEK_MS = 7 * 86400000;

function toISODateUTC(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function parseISODateUTC(iso: string | null | undefined): Date | null {
  if (!iso || iso.length < 10) return null;
  const match = iso.slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}

/**
 * Computes current date in East Africa Time (UTC+3, fixed offset) as a UTC-midnight Date.
 */
function getTodayEAT(): Date {
  const eatMs = Date.now() + 3 * 3600 * 1000;
  const eat = new Date(eatMs);
  return new Date(Date.UTC(eat.getUTCFullYear(), eat.getUTCMonth(), eat.getUTCDate()));
}

function getWeekCycleInfo(
  todayUTC: Date,
  startDayOfWeek: number,
): { startISO: string; endISO: string; dayIndex: number; startMs: number } {
  const currentDay = todayUTC.getUTCDay();
  const delta = (currentDay - startDayOfWeek + 7) % 7;
  const start = new Date(todayUTC.getTime() - delta * 86400000);
  const end = new Date(start.getTime() + 6 * 86400000);
  return {
    startISO: toISODateUTC(start),
    endISO: toISODateUTC(end),
    dayIndex: delta,
    startMs: start.getTime(),
  };
}

function toCycleStartMs(iso: string, startDayOfWeek: number): number {
  const dt = parseISODateUTC(iso) ?? new Date(Date.UTC(2026, 0, 1));
  const diff = -((dt.getUTCDay() - startDayOfWeek + 7) % 7);
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.getTime();
}

function resolveStartWeekday(earliestTxISO: string | null, householdCreatedAt: string): number {
  if (earliestTxISO && /^\d{4}-\d{2}-\d{2}$/.test(earliestTxISO)) {
    const [y, m, d] = earliestTxISO.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  }
  const parsed = new Date(householdCreatedAt);
  if (!Number.isNaN(parsed.getTime())) {
    const eat = new Date(parsed.getTime() + 3 * 3600 * 1000);
    return eat.getUTCDay();
  }
  return 1;
}

function computeBillDaysUntilDue(bill: RecurringBillRow, todayUTC: Date): number {
  const intervalMonths = Math.max(1, Math.round(bill.interval_months ?? 1));
  const year = todayUTC.getUTCFullYear();
  const month = todayUTC.getUTCMonth();

  if (bill.last_paid_month && /^\d{4}-\d{2}$/.test(bill.last_paid_month)) {
    const [paidYear, paidMonth1] = bill.last_paid_month.split("-").map(Number);
    const targetMonthIdx = paidMonth1 - 1 + intervalMonths;
    const nextYear = paidYear + Math.floor(targetMonthIdx / 12);
    const nextMonth0 = ((targetMonthIdx % 12) + 12) % 12;
    const nextMonthDays = new Date(Date.UTC(nextYear, nextMonth0 + 1, 0)).getUTCDate();
    const nextDueDay = Math.min(bill.due_day, nextMonthDays);
    const nextDueDate = new Date(Date.UTC(nextYear, nextMonth0, nextDueDay));
    return Math.round((nextDueDate.getTime() - todayUTC.getTime()) / 86400000);
  }

  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const clampedDueDay = Math.min(bill.due_day, daysInMonth);
  return clampedDueDay - todayUTC.getUTCDate();
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) {
    return new Response(JSON.stringify({ error: "Server not configured" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false },
  });

  const authorized = await verifyPushWebhookSecret(
    supabaseAdmin,
    req.headers.get("x-keeper-push-secret"),
  );
  if (!authorized) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const sa = parseFirebaseServiceAccount();
  if (!sa) {
    return new Response(
      JSON.stringify({ ok: true, skipped: "FIREBASE_SERVICE_ACCOUNT_JSON not configured" }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }

  const todayEAT = getTodayEAT();
  const todayISO = toISODateUTC(todayEAT);

  const { data: households } = await supabaseAdmin
    .from("households")
    .select(
      "id, name, member_weekly_share, weekly_boosts, week_start_day, week_cycle_start, created_at",
    );

  let totalSent = 0;
  let totalBillPushesSent = 0;
  let totalPaybackPushesSent = 0;
  let totalSkipped = 0;
  const staleTokens: string[] = [];

  for (const hh of households ?? []) {
    const householdId = String(hh.id);
    const householdName = String(hh.name || "your household");
    const baseShare = Number(hh.member_weekly_share) || 0;

    const [{ data: memberRows }, { data: billRows }, { data: boughtNeedRows }, { data: billPayRows }] =
      await Promise.all([
        supabaseAdmin
          .from("household_members")
          .select("user_id, joined_at, profiles(full_name)")
          .eq("household_id", householdId),
        supabaseAdmin
          .from("recurring_bills")
          .select(
            "id, household_id, title, amount, due_day, interval_months, last_paid_month, paid_mode, paid_by, settled_by, pool_amount_used, created_at",
          )
          .eq("household_id", householdId),
        supabaseAdmin
          .from("household_needs")
          .select(
            "id, household_id, title, actual_amount, estimated_amount, paid_mode, paid_by, settled_by, pool_amount_used, bought_at, created_at",
          )
          .eq("household_id", householdId)
          .eq("is_bought", true)
          .eq("paid_mode", "single"),
        supabaseAdmin
          .from("bill_payments")
          .select("bill_id, paid_date")
          .eq("household_id", householdId)
          .order("paid_date", { ascending: false })
          .limit(200),
      ]);

    const memberIds = (memberRows ?? []).map((m) => String(m.user_id)).filter(Boolean);
    if (memberIds.length === 0) continue;

    const firstNameByUser = new Map<string, string>();
    const joinedIsoByUser = new Map<string, string>();
    for (const m of memberRows ?? []) {
      const uid = String(m.user_id);
      const prof = m.profiles as { full_name?: string } | { full_name?: string }[] | null;
      const fullName = Array.isArray(prof) ? prof[0]?.full_name : prof?.full_name;
      const firstName = String(fullName || "A roommate").trim().split(/\s+/)[0] || "A roommate";
      firstNameByUser.set(uid, firstName);
      if (m.joined_at) joinedIsoByUser.set(uid, String(m.joined_at).slice(0, 10));
    }

    const { data: allTokenRows } = await supabaseAdmin
      .from("device_push_tokens")
      .select("user_id, token")
      .in("user_id", memberIds);

    const tokensByUser = new Map<string, string[]>();
    for (const row of allTokenRows ?? []) {
      const uid = String(row.user_id);
      const tok = String(row.token);
      if (!tokensByUser.has(uid)) tokensByUser.set(uid, []);
      tokensByUser.get(uid)!.push(tok);
    }

    // -------------------------------------------------------------------
    // Part A: Recurring Bill Due Reminders (2 days before, due today, 1 day overdue)
    // Deduplicated per member per day via push_reminder_log (reminder_day = 0)
    // -------------------------------------------------------------------
    const dueBills = ((billRows ?? []) as RecurringBillRow[])
      .map((bill) => ({ bill, daysUntilDue: computeBillDaysUntilDue(bill, todayEAT) }))
      .filter(({ daysUntilDue }) => daysUntilDue === 2 || daysUntilDue === 0 || daysUntilDue === -1);

    if (dueBills.length > 0) {
      const { data: billSentLogs } = await supabaseAdmin
        .from("push_reminder_log")
        .select("user_id")
        .eq("household_id", householdId)
        .eq("week_start_iso", todayISO)
        .eq("reminder_day", 0);

      const billAlreadySent = new Set((billSentLogs ?? []).map((r) => String(r.user_id)));

      let billTitle: string;
      let billBody: string;
      if (dueBills.length === 1) {
        const { bill, daysUntilDue } = dueBills[0];
        billTitle =
          daysUntilDue < 0
            ? `Bill overdue: ${bill.title}`
            : daysUntilDue === 0
              ? `Bill due today: ${bill.title}`
              : `Bill due in 2 days: ${bill.title}`;
        billBody =
          daysUntilDue < 0
            ? `${formatTZS(bill.amount)} was due yesterday for ${householdName}. Open Bills to mark paid.`
            : daysUntilDue === 0
              ? `${formatTZS(bill.amount)} is due today for ${householdName}. Open Bills to mark paid.`
              : `${formatTZS(bill.amount)} is due in 2 days for ${householdName}. Open Bills to review.`;
      } else {
        const names = dueBills
          .slice(0, 3)
          .map(({ bill }) => bill.title)
          .join(", ");
        billTitle = `${dueBills.length} household bills due soon`;
        billBody = `${names} for ${householdName} — open Bills to review or mark paid.`;
      }

      for (const uid of memberIds) {
        if (billAlreadySent.has(uid)) continue;
        const tokens = tokensByUser.get(uid) ?? [];
        if (tokens.length === 0) continue;

        const res = await sendFcmMessages(sa, tokens, {
          title: billTitle,
          body: billBody,
          data: {
            type: "bill_due",
            tab: "budget",
            household_id: householdId,
          },
        });
        staleTokens.push(...res.invalidTokens);
        if (res.sent > 0) {
          totalBillPushesSent += res.sent;
          await supabaseAdmin.from("push_reminder_log").upsert(
            {
              household_id: householdId,
              user_id: uid,
              week_start_iso: todayISO,
              reminder_day: 0,
            },
            { onConflict: "household_id,user_id,week_start_iso,reminder_day" },
          );
        }
      }
    }

    // -------------------------------------------------------------------
    // Part C: Automatic Overdue Roommate Payback Reminders (every 3 days: Day 3, 6, 9...)
    // Deduplicated via push_reminder_log (reminder_day = 3 for debtors, 5 for creditors)
    // -------------------------------------------------------------------
    const memberCount = Math.max(1, memberIds.length);
    const latestBillPaidDate = new Map<string, string>();
    for (const bp of billPayRows ?? []) {
      const bid = String(bp.bill_id);
      if (!latestBillPaidDate.has(bid) && bp.paid_date) {
        latestBillPaidDate.set(bid, String(bp.paid_date));
      }
    }

    type OverdueDebtItem = {
      creditorId: string;
      debtorId: string;
      title: string;
      share: number;
      daysAgo: number;
    };
    const overdueDebts: OverdueDebtItem[] = [];

    for (const bill of (billRows ?? []) as RecurringBillRow[]) {
      if (!bill.last_paid_month || bill.paid_mode !== "single" || !bill.paid_by) continue;
      if (!memberIds.includes(bill.paid_by)) continue;
      const poolUsed = Math.max(0, Math.min(bill.amount, Number(bill.pool_amount_used) || 0));
      const remainder = Math.max(0, Number(bill.amount) - poolUsed);
      if (remainder <= 0) continue;
      const paidDate =
        parseISODateUTC(latestBillPaidDate.get(bill.id)) ?? parseISODateUTC(bill.created_at);
      if (!paidDate) continue;
      const daysAgo = Math.floor((todayEAT.getTime() - paidDate.getTime()) / 86400000);
      if (daysAgo < 3 || daysAgo % 3 !== 0) continue;

      const share = Math.round(remainder / memberCount);
      const settled = new Set(Array.isArray(bill.settled_by) ? bill.settled_by.map(String) : []);
      for (const uid of memberIds) {
        if (uid === bill.paid_by || settled.has(uid)) continue;
        overdueDebts.push({
          creditorId: bill.paid_by,
          debtorId: uid,
          title: bill.title,
          share,
          daysAgo,
        });
      }
    }

    for (const need of (boughtNeedRows ?? []) as BoughtNeedRow[]) {
      if (!need.paid_by || !memberIds.includes(need.paid_by)) continue;
      const finalAmt = Number(need.actual_amount ?? need.estimated_amount ?? 0);
      if (finalAmt <= 0) continue;
      const poolUsed = Math.max(0, Math.min(finalAmt, Number(need.pool_amount_used) || 0));
      const remainder = Math.max(0, finalAmt - poolUsed);
      if (remainder <= 0) continue;
      const paidDate = parseISODateUTC(need.bought_at ?? need.created_at);
      if (!paidDate) continue;
      const daysAgo = Math.floor((todayEAT.getTime() - paidDate.getTime()) / 86400000);
      if (daysAgo < 3 || daysAgo % 3 !== 0) continue;

      const share = Math.round(remainder / memberCount);
      const settled = new Set(Array.isArray(need.settled_by) ? need.settled_by.map(String) : []);
      for (const uid of memberIds) {
        if (uid === need.paid_by || settled.has(uid)) continue;
        overdueDebts.push({
          creditorId: need.paid_by,
          debtorId: uid,
          title: need.title,
          share,
          daysAgo,
        });
      }
    }

    if (overdueDebts.length > 0) {
      const { data: paybackLogs } = await supabaseAdmin
        .from("push_reminder_log")
        .select("user_id, reminder_day")
        .eq("household_id", householdId)
        .eq("week_start_iso", todayISO)
        .in("reminder_day", [3, 5]);

      const debtorNotifiedToday = new Set(
        (paybackLogs ?? [])
          .filter((r) => Number(r.reminder_day) === 3)
          .map((r) => String(r.user_id)),
      );
      const creditorNotifiedToday = new Set(
        (paybackLogs ?? [])
          .filter((r) => Number(r.reminder_day) === 5)
          .map((r) => String(r.user_id)),
      );

      // Group per debtor
      const byDebtor = new Map<string, OverdueDebtItem[]>();
      const byCreditor = new Map<string, { debtors: Set<string>; total: number; maxDays: number }>();
      for (const d of overdueDebts) {
        if (!byDebtor.has(d.debtorId)) byDebtor.set(d.debtorId, []);
        byDebtor.get(d.debtorId)!.push(d);
        const cEntry = byCreditor.get(d.creditorId) ?? {
          debtors: new Set<string>(),
          total: 0,
          maxDays: 0,
        };
        cEntry.debtors.add(d.debtorId);
        cEntry.total += d.share;
        cEntry.maxDays = Math.max(cEntry.maxDays, d.daysAgo);
        byCreditor.set(d.creditorId, cEntry);
      }

      // Notify each debtor
      for (const [debtorId, items] of byDebtor.entries()) {
        if (debtorNotifiedToday.has(debtorId)) continue;
        const tokens = tokensByUser.get(debtorId) ?? [];
        if (tokens.length === 0) continue;

        const debtorName = firstNameByUser.get(debtorId) ?? "there";
        const totalOwed = items.reduce((s, i) => s + i.share, 0);
        const firstItem = items[0];
        const creditorName = firstNameByUser.get(firstItem.creditorId) ?? "a roommate";
        const body =
          items.length === 1
            ? `Hi ${debtorName}, you still owe ${creditorName} ${formatTZS(totalOwed)} for ${firstItem.title} (${firstItem.daysAgo} days ago).`
            : `Hi ${debtorName}, you still have ${formatTZS(totalOwed)} in unsettled paybacks (${items.length} items) in ${householdName}.`;

        const res = await sendFcmMessages(sa, tokens, {
          title: "Payback reminder",
          body,
          data: {
            type: "payback_overdue",
            tab: "household",
            household_id: householdId,
          },
        });
        staleTokens.push(...res.invalidTokens);
        if (res.sent > 0) {
          totalPaybackPushesSent += res.sent;
          await supabaseAdmin.from("push_reminder_log").upsert(
            {
              household_id: householdId,
              user_id: debtorId,
              week_start_iso: todayISO,
              reminder_day: 3,
            },
            { onConflict: "household_id,user_id,week_start_iso,reminder_day" },
          );
        }
      }

      // Notify each creditor with a concise digest
      for (const [creditorId, summary] of byCreditor.entries()) {
        if (creditorNotifiedToday.has(creditorId)) continue;
        const tokens = tokensByUser.get(creditorId) ?? [];
        if (tokens.length === 0) continue;

        const count = summary.debtors.size;
        const res = await sendFcmMessages(sa, tokens, {
          title: "Pending paybacks",
          body: `${count} ${count === 1 ? "roommate still owes" : "roommates still owe"} you ${formatTZS(summary.total)} from ${summary.maxDays}+ days ago.`,
          data: {
            type: "payback_creditor_digest",
            tab: "household",
            household_id: householdId,
          },
        });
        staleTokens.push(...res.invalidTokens);
        if (res.sent > 0) {
          totalPaybackPushesSent += res.sent;
          await supabaseAdmin.from("push_reminder_log").upsert(
            {
              household_id: householdId,
              user_id: creditorId,
              week_start_iso: todayISO,
              reminder_day: 5,
            },
            { onConflict: "household_id,user_id,week_start_iso,reminder_day" },
          );
        }
      }
    }

    // -------------------------------------------------------------------
    // Part B: Every-2-Day Unpaid Weekly Contribution Reminders (day 2, 4, 6)
    // Accounts for multi-week advance credit and prior shortfall (matches analytics.ts)
    // -------------------------------------------------------------------
    if (baseShare <= 0) continue;

    const { data: allTxRows } = await supabaseAdmin
      .from("transactions")
      .select("type, funding_source, paid_by, recorded_by, amount, transaction_date")
      .eq("household_id", householdId)
      .lte("transaction_date", cycleEndOrToday(todayEAT))
      .order("transaction_date", { ascending: true });

    const earliestISO = allTxRows?.[0]?.transaction_date
      ? String(allTxRows[0].transaction_date)
      : null;
    const storedStartDay = hh.week_start_day == null ? Number.NaN : Number(hh.week_start_day);
    const startDay =
      Number.isInteger(storedStartDay) && storedStartDay >= 0 && storedStartDay <= 6
        ? storedStartDay
        : resolveStartWeekday(earliestISO, String(hh.created_at || ""));
    const cycle = getWeekCycleInfo(todayEAT, startDay);
    const freshStartISO =
      typeof hh.week_cycle_start === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(hh.week_cycle_start)
        ? hh.week_cycle_start
        : null;

    if (cycle.dayIndex !== 2 && cycle.dayIndex !== 4 && cycle.dayIndex !== 6) {
      totalSkipped += 1;
      continue;
    }

    const boosts = Array.isArray(hh.weekly_boosts)
      ? (hh.weekly_boosts as WeeklyBoostEntry[])
      : [];
    const activeBoost = boosts.find((b) => b?.weekStartISO === cycle.startISO);
    const effectiveShare = baseShare + Math.max(0, Number(activeBoost?.extraPerMember) || 0);

    const { data: sentLogRows } = await supabaseAdmin
      .from("push_reminder_log")
      .select("user_id")
      .eq("household_id", householdId)
      .eq("week_start_iso", cycle.startISO)
      .eq("reminder_day", cycle.dayIndex);

    const alreadyNotified = new Set((sentLogRows ?? []).map((r) => String(r.user_id)));

    const currentWeekPaid = new Map<string, number>();
    const priorPaid = new Map<string, number>();
    const earliestMemberPrior = new Map<string, string>();
    let earliestPriorISO: string | null = null;

    for (const tx of allTxRows ?? []) {
      const txDate = String(tx.transaction_date || "");
      if (!txDate) continue;
      const countsAsContribution =
        tx.type === "contribution" ||
        (tx.type === "expense" && String(tx.funding_source || "pool") === "own_pocket");
      if (txDate < cycle.startISO && (!freshStartISO || txDate >= freshStartISO)) {
        if (!earliestPriorISO || txDate < earliestPriorISO) earliestPriorISO = txDate;
        if (countsAsContribution) {
          const uid = String(tx.paid_by ?? tx.recorded_by ?? "");
          if (uid) {
            priorPaid.set(uid, (priorPaid.get(uid) ?? 0) + (Number(tx.amount) || 0));
            const prevEarliest = earliestMemberPrior.get(uid);
            if (!prevEarliest || txDate < prevEarliest) earliestMemberPrior.set(uid, txDate);
          }
        }
      } else if (txDate <= cycle.endISO && countsAsContribution) {
        const uid = String(tx.paid_by ?? tx.recorded_by ?? "");
        if (uid) {
          currentWeekPaid.set(uid, (currentWeekPaid.get(uid) ?? 0) + (Number(tx.amount) || 0));
        }
      }
    }

    for (const uid of memberIds) {
      if (alreadyNotified.has(uid)) continue;
      const contributedThisWeek = currentWeekPaid.get(uid) ?? 0;
      const priorContributed = priorPaid.get(uid) ?? 0;

      let carryOverCredit = 0;
      let priorShortfall = 0;
      if (priorContributed > 0 && earliestPriorISO) {
        const joinedISO = joinedIsoByUser.get(uid) ?? earliestPriorISO;
        const memberFirst = earliestMemberPrior.get(uid);
        const anchorISO =
          memberFirst && memberFirst < joinedISO
            ? memberFirst
            : joinedISO > earliestPriorISO
              ? joinedISO
              : earliestPriorISO;
        if (anchorISO < cycle.startISO) {
          const anchorCycleMs = toCycleStartMs(anchorISO, startDay);
          const anchorCycleISO = toISODateUTC(new Date(anchorCycleMs));
          const elapsedWeeks = Math.max(1, Math.round((cycle.startMs - anchorCycleMs) / WEEK_MS));
          let priorBoostSum = 0;
          for (const b of boosts) {
            if (
              b?.weekStartISO &&
              b.weekStartISO >= anchorCycleISO &&
              b.weekStartISO < cycle.startISO
            ) {
              priorBoostSum += Math.max(0, Number(b.extraPerMember) || 0);
            }
          }
          const priorExpected = elapsedWeeks * baseShare + priorBoostSum;
          carryOverCredit = Math.max(0, priorContributed - priorExpected);
          priorShortfall = Math.max(0, priorExpected - priorContributed);
        }
      }

      const effectiveContributed = contributedThisWeek + carryOverCredit - priorShortfall;
      const remaining = Math.max(0, effectiveShare - effectiveContributed);
      if (remaining <= 0) continue;

      const tokens = tokensByUser.get(uid) ?? [];
      if (tokens.length === 0) continue;

      const firstName = firstNameByUser.get(uid) ?? "there";

      const res = await sendFcmMessages(sa, tokens, {
        title: "Weekly contribution reminder",
        body: `Hi ${firstName}, you still have ${formatTZS(remaining)} remaining for ${householdName} this week.`,
        data: {
          type: "contribution_reminder",
          tab: "budget",
          household_id: householdId,
        },
      });
      staleTokens.push(...res.invalidTokens);
      if (res.sent > 0) {
        totalSent += res.sent;
        await supabaseAdmin.from("push_reminder_log").upsert(
          {
            household_id: householdId,
            user_id: uid,
            week_start_iso: cycle.startISO,
            reminder_day: cycle.dayIndex,
          },
          { onConflict: "household_id,user_id,week_start_iso,reminder_day" },
        );
      }
    }
  }

  if (staleTokens.length > 0) {
    await supabaseAdmin.from("device_push_tokens").delete().in("token", staleTokens);
  }

  return new Response(
    JSON.stringify({
      ok: true,
      sent: totalSent,
      billPushesSent: totalBillPushesSent,
      paybackPushesSent: totalPaybackPushesSent,
      skippedHouseholds: totalSkipped,
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
});

function cycleEndOrToday(todayUTC: Date): string {
  return toISODateUTC(new Date(todayUTC.getTime() + 7 * 86400000));
}
