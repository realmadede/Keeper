import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { formatTZS, parseFirebaseServiceAccount, sendFcmMessages } from "../_shared/fcm.ts";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

interface NudgeRequest {
  householdId?: string;
  targetUserId?: string;
  kind?: "contribution" | "bill_payback";
  amount?: number;
  billTitle?: string;
}

function getTodayISOEAT(): string {
  const eat = new Date(Date.now() + 3 * 3600 * 1000);
  const y = eat.getUTCFullYear();
  const m = String(eat.getUTCMonth() + 1).padStart(2, "0");
  const d = String(eat.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const authHeader = req.headers.get("Authorization");
  if (!supabaseUrl || !anonKey || !serviceKey || !authHeader) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  // Authenticate caller from their Supabase JWT
  const supabaseUser = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false },
  });
  const { data: userData, error: userErr } = await supabaseUser.auth.getUser();
  const senderId = userData?.user?.id;
  if (userErr || !senderId) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  let body: NudgeRequest;
  try {
    body = (await req.json()) as NudgeRequest;
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON" }), {
      status: 400,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  const householdId = String(body.householdId || "").trim();
  const targetUserId = String(body.targetUserId || "").trim();
  const kind = body.kind === "bill_payback" ? "bill_payback" : "contribution";
  const amount = Math.max(0, Math.round(Number(body.amount) || 0));
  const billTitle = String(body.billTitle || "").trim().slice(0, 80);

  if (!householdId || !targetUserId || amount <= 0 || senderId === targetUserId) {
    return new Response(JSON.stringify({ error: "Invalid nudge request" }), {
      status: 400,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false },
  });

  // Verify both sender and recipient belong to the same household
  const { data: membershipRows } = await supabaseAdmin
    .from("household_members")
    .select("user_id")
    .eq("household_id", householdId)
    .in("user_id", [senderId, targetUserId]);

  const memberSet = new Set((membershipRows ?? []).map((r) => String(r.user_id)));
  if (!memberSet.has(senderId) || !memberSet.has(targetUserId)) {
    return new Response(JSON.stringify({ error: "Forbidden" }), {
      status: 403,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  // Rate limit: 1 nudge per day per (household, recipient, kind)
  // Uses reminder_day = 1 (contribution nudge) or 3 (bill payback nudge) — separate from cron (0, 2, 4, 6)
  const todayISO = getTodayISOEAT();
  const reminderDayCode = kind === "bill_payback" ? 3 : 1;

  const { data: existingLog } = await supabaseAdmin
    .from("push_reminder_log")
    .select("id")
    .eq("household_id", householdId)
    .eq("user_id", targetUserId)
    .eq("week_start_iso", todayISO)
    .eq("reminder_day", reminderDayCode)
    .maybeSingle();

  if (existingLog) {
    return new Response(
      JSON.stringify({ ok: true, status: "rate_limited", message: "Already reminded today" }),
      { status: 200, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } },
    );
  }

  const sa = parseFirebaseServiceAccount();
  if (!sa) {
    return new Response(
      JSON.stringify({ ok: true, status: "no_device", message: "Push service not configured" }),
      { status: 200, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } },
    );
  }

  const [{ data: tokenRows }, { data: senderProfile }, { data: householdRow }] = await Promise.all([
    supabaseAdmin.from("device_push_tokens").select("token").eq("user_id", targetUserId),
    supabaseAdmin.from("profiles").select("full_name").eq("id", senderId).maybeSingle(),
    supabaseAdmin.from("households").select("name").eq("id", householdId).maybeSingle(),
  ]);

  const tokens = (tokenRows ?? []).map((r) => String(r.token));
  if (tokens.length === 0) {
    return new Response(
      JSON.stringify({ ok: true, status: "no_device", message: "No device registered for push" }),
      { status: 200, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } },
    );
  }

  const senderFirstName =
    String(senderProfile?.full_name || "A roommate").trim().split(/\s+/)[0] || "A roommate";
  const householdName = String(householdRow?.name || "your household");

  const title =
    kind === "bill_payback"
      ? `Bill payback reminder from ${senderFirstName}`
      : `Friendly reminder from ${senderFirstName}`;
  const pushBody =
    kind === "bill_payback"
      ? `${billTitle || "Shared bill"}: ${formatTZS(amount)} share pending for ${householdName}.`
      : `${formatTZS(amount)} remaining for ${householdName}'s weekly pool.`;

  const res = await sendFcmMessages(sa, tokens, {
    title,
    body: pushBody,
    data: {
      type: kind === "bill_payback" ? "bill_payback_nudge" : "contribution_nudge",
      tab: "budget",
      household_id: householdId,
    },
  });

  if (res.invalidTokens.length > 0) {
    await supabaseAdmin.from("device_push_tokens").delete().in("token", res.invalidTokens);
  }

  if (res.sent > 0) {
    await supabaseAdmin.from("push_reminder_log").upsert(
      {
        household_id: householdId,
        user_id: targetUserId,
        week_start_iso: todayISO,
        reminder_day: reminderDayCode,
      },
      { onConflict: "household_id,user_id,week_start_iso,reminder_day" },
    );
    return new Response(JSON.stringify({ ok: true, status: "sent", sent: res.sent }), {
      status: 200,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  return new Response(JSON.stringify({ ok: true, status: "no_device", sent: 0 }), {
    status: 200,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
});
