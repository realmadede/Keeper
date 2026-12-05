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
}

function toISODateUTC(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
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
): { startISO: string; endISO: string; dayIndex: number } {
  const currentDay = todayUTC.getUTCDay();
  const delta = (currentDay - startDayOfWeek + 7) % 7;
  const start = new Date(todayUTC.getTime() - delta * 86400000);
  const end = new Date(start.getTime() + 6 * 86400000);
  return {
    startISO: toISODateUTC(start),
    endISO: toISODateUTC(end),
    dayIndex: delta,
  };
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
    .select("id, name, member_weekly_share, weekly_boosts, created_at");

  let totalSent = 0;
  let totalBillPushesSent = 0;
  let totalSkipped = 0;
  const staleTokens: string[] = [];

  for (const hh of households ?? []) {
    const householdId = String(hh.id);
    const householdName = String(hh.name || "your household");
    const baseShare = Number(hh.member_weekly_share) || 0;

    const [{ data: memberRows }, { data: billRows }] = await Promise.all([
      supabaseAdmin
        .from("household_members")
        .select("user_id, profiles(full_name)")
        .eq("household_id", householdId),
      supabaseAdmin
        .from("recurring_bills")
        .select("id, household_id, title, amount, due_day, interval_months, last_paid_month")
        .eq("household_id", householdId),
    ]);

    const memberIds = (memberRows ?? []).map((m) => String(m.user_id)).filter(Boolean);
    if (memberIds.length === 0) continue;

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
    // Part B: Every-2-Day Unpaid Weekly Contribution Reminders (day 2, 4, 6)
    // -------------------------------------------------------------------
    if (baseShare <= 0) continue;

    const { data: earliestRows } = await supabaseAdmin
      .from("transactions")
      .select("transaction_date")
      .eq("household_id", householdId)
      .order("transaction_date", { ascending: true })
      .limit(1);

    const earliestISO = earliestRows?.[0]?.transaction_date
      ? String(earliestRows[0].transaction_date)
      : null;
    const startDay = resolveStartWeekday(earliestISO, String(hh.created_at || ""));
    const cycle = getWeekCycleInfo(todayEAT, startDay);

    if (cycle.dayIndex !== 2 && cycle.dayIndex !== 4 && cycle.dayIndex !== 6) {
      totalSkipped += 1;
      continue;
    }

    const boosts = Array.isArray(hh.weekly_boosts)
      ? (hh.weekly_boosts as WeeklyBoostEntry[])
      : [];
    const activeBoost = boosts.find((b) => b?.weekStartISO === cycle.startISO);
    const effectiveShare = baseShare + Math.max(0, Number(activeBoost?.extraPerMember) || 0);

    const [{ data: contribRows }, { data: sentLogRows }] = await Promise.all([
      supabaseAdmin
        .from("transactions")
        .select("paid_by, recorded_by, amount")
        .eq("household_id", householdId)
        .eq("type", "contribution")
        .gte("transaction_date", cycle.startISO)
        .lte("transaction_date", cycle.endISO),
      supabaseAdmin
        .from("push_reminder_log")
        .select("user_id")
        .eq("household_id", householdId)
        .eq("week_start_iso", cycle.startISO)
        .eq("reminder_day", cycle.dayIndex),
    ]);

    const alreadyNotified = new Set((sentLogRows ?? []).map((r) => String(r.user_id)));
    const paidByMember = new Map<string, number>();
    for (const tx of contribRows ?? []) {
      const uid = String(tx.paid_by ?? tx.recorded_by ?? "");
      if (!uid) continue;
      paidByMember.set(uid, (paidByMember.get(uid) ?? 0) + (Number(tx.amount) || 0));
    }

    for (const m of memberRows ?? []) {
      const uid = String(m.user_id);
      if (!uid || alreadyNotified.has(uid)) continue;
      const contributed = paidByMember.get(uid) ?? 0;
      const remaining = Math.max(0, effectiveShare - contributed);
      if (remaining <= 0) continue;

      const tokens = tokensByUser.get(uid) ?? [];
      if (tokens.length === 0) continue;

      const prof = m.profiles as { full_name?: string } | { full_name?: string }[] | null;
      const fullName = Array.isArray(prof) ? prof[0]?.full_name : prof?.full_name;
      const firstName = String(fullName || "there").trim().split(/\s+/)[0] || "there";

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
      skippedHouseholds: totalSkipped,
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
});
