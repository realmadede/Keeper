import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import {
  formatTZS,
  parseFirebaseServiceAccount,
  sendFcmMessages,
  verifyPushWebhookSecret,
} from "../_shared/fcm.ts";

interface PushEventPayload {
  table?: string;
  event?: "INSERT" | "UPDATE" | "DELETE";
  actor_id?: string | null;
  recipient_ids?: string[];
  record?: Record<string, unknown> | null;
  old_record?: Record<string, unknown> | null;
}

function buildMessage(
  payload: PushEventPayload,
  actorFirstName: string,
): { title: string; body: string; tab: string } | null {
  const { table, event, record, old_record } = payload;
  const row = event === "DELETE" ? old_record : record;
  if (!row || !table || !event) return null;

  if (table === "transactions") {
    const amount = Number(row.amount) || 0;
    const desc = String(row.description || "Household entry").trim();
    const txType = String(row.type || "expense");
    const isOwnPocket = txType === "expense" && String(row.funding_source || "pool") === "own_pocket";
    if (event === "DELETE") {
      return {
        title: "Entry removed",
        body: `${actorFirstName} deleted ${desc} (${formatTZS(amount)})`,
        tab: "ledger",
      };
    }
    if (event === "UPDATE") {
      return {
        title: "Entry edited",
        body: `${actorFirstName} updated ${desc} (${formatTZS(amount)})`,
        tab: "ledger",
      };
    }
    if (txType === "contribution") {
      return {
        title: "New contribution",
        body: `${actorFirstName} added ${formatTZS(amount)} · ${desc}`,
        tab: "ledger",
      };
    }
    if (isOwnPocket) {
      return {
        title: "New expense (own pocket)",
        body: `${actorFirstName} recorded ${formatTZS(amount)} from own pocket · ${desc}`,
        tab: "ledger",
      };
    }
    return {
      title: "New expense",
      body: `${actorFirstName} recorded ${formatTZS(amount)} · ${desc}`,
      tab: "ledger",
    };
  }

  if (table === "household_needs") {
    const itemTitle = String(row.title || "House item").trim();
    if (event === "DELETE") {
      const amt = Number(row.actual_amount ?? row.estimated_amount) || 0;
      const wasBought = Boolean(row.is_bought);
      return {
        title: wasBought ? "Bought item removed" : "House need removed",
        body:
          amt > 0
            ? `${actorFirstName} removed ${itemTitle} (${formatTZS(amt)})`
            : `${actorFirstName} removed ${itemTitle}`,
        tab: "budget",
      };
    }
    if (event === "INSERT") {
      const est = Number(row.estimated_amount) || 0;
      return {
        title: "New house need",
        body:
          est > 0
            ? `${actorFirstName} added ${itemTitle} (Est. ${formatTZS(est)})`
            : `${actorFirstName} added ${itemTitle}`,
        tab: "budget",
      };
    }
    if (event === "UPDATE" && Boolean(row.is_bought)) {
      const amt = Number(row.actual_amount ?? row.estimated_amount) || 0;
      return {
        title: "House need bought",
        body:
          amt > 0
            ? `${actorFirstName} bought ${itemTitle} (${formatTZS(amt)})`
            : `${actorFirstName} bought ${itemTitle}`,
        tab: "budget",
      };
    }
    return null;
  }

  if (table === "recurring_bills") {
    const billTitle = String(row.title || "Household bill").trim();
    const amount = Number(row.amount) || 0;
    if (event === "DELETE") {
      return {
        title: "Bill removed",
        body: `${actorFirstName} removed ${billTitle} (${formatTZS(amount)})`,
        tab: "budget",
      };
    }
    if (event === "INSERT") {
      return {
        title: "New recurring bill",
        body: `${actorFirstName} added ${billTitle} (${formatTZS(amount)})`,
        tab: "budget",
      };
    }
    if (event === "UPDATE") {
      const oldPaid = old_record?.last_paid_month ? String(old_record.last_paid_month) : null;
      const newPaid = row.last_paid_month ? String(row.last_paid_month) : null;
      if (newPaid && newPaid !== oldPaid) {
        return {
          title: "Bill marked paid",
          body: `${actorFirstName} marked ${billTitle} (${formatTZS(amount)}) paid`,
          tab: "budget",
        };
      }
      return {
        title: "Bill updated",
        body: `${actorFirstName} updated ${billTitle} (${formatTZS(amount)})`,
        tab: "budget",
      };
    }
  }

  if (table === "household_loans") {
    const amount = Number(row.amount) || 0;
    const purpose = String(row.purpose || "Loan request").trim();
    if (event === "INSERT") {
      const source = String(row.source || "pool");
      const destination =
        source === "pool" ? "the household pool" : "a roommate";
      return {
        title: "New loan request",
        body: `${actorFirstName} requests ${formatTZS(amount)} from ${destination} · ${purpose}`,
        tab: "household",
      };
    }
    if (event === "UPDATE") {
      const status = String(row.status || "");
      if (status === "active") {
        return {
          title: "Loan approved",
          body: `${actorFirstName} approved your ${formatTZS(amount)} loan request.`,
          tab: "household",
        };
      }
      if (status === "rejected") {
        return {
          title: "Loan request declined",
          body: `${actorFirstName} declined your ${formatTZS(amount)} loan request.`,
          tab: "household",
        };
      }
    }
    return null;
  }

  if (table === "household_loan_repayments") {
    const amount = Number(row.amount) || 0;
    const purpose = String(row.purpose || "loan").trim();
    if (event === "INSERT") {
      return {
        title: "Repayment awaiting confirmation",
        body: `${actorFirstName} recorded ${formatTZS(amount)} toward a ${purpose}.`,
        tab: "household",
      };
    }
    if (event === "UPDATE") {
      const status = String(row.status || "");
      if (status === "confirmed") {
        return {
          title: "Repayment confirmed",
          body: `${actorFirstName} confirmed receipt of ${formatTZS(amount)}.`,
          tab: "household",
        };
      }
      if (status === "rejected") {
        return {
          title: "Repayment not confirmed",
          body: `${actorFirstName} did not confirm receipt of ${formatTZS(amount)}.`,
          tab: "household",
        };
      }
      if (status === "cancelled") {
        return {
          title: "Repayment cancelled",
          body: `${actorFirstName} cancelled a ${formatTZS(amount)} repayment request.`,
          tab: "household",
        };
      }
    }
    return null;
  }

  return null;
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

  let payload: PushEventPayload;
  try {
    payload = (await req.json()) as PushEventPayload;
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const sourceRow = payload.event === "DELETE" ? payload.old_record : payload.record;
  const householdId = sourceRow?.household_id ? String(sourceRow.household_id) : null;
  if (!householdId) {
    return new Response(JSON.stringify({ ok: true, skipped: "Missing household_id" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  const actorId = payload.actor_id ? String(payload.actor_id) : null;
  let actorFirstName = "A roommate";
  if (actorId) {
    const { data: actorProfile } = await supabaseAdmin
      .from("profiles")
      .select("full_name")
      .eq("id", actorId)
      .maybeSingle();
    if (actorProfile?.full_name) {
      actorFirstName = String(actorProfile.full_name).trim().split(/\s+/)[0] || "A roommate";
    }
  }

  const message = buildMessage(payload, actorFirstName);
  if (!message) {
    return new Response(JSON.stringify({ ok: true, skipped: "No notification for event" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  const { data: members } = await supabaseAdmin
    .from("household_members")
    .select("user_id")
    .eq("household_id", householdId);

  const memberIds = new Set((members ?? []).map((m) => String(m.user_id)));
  const requestedRecipients = Array.isArray(payload.recipient_ids)
    ? payload.recipient_ids.map(String)
    : [...memberIds];
  const recipientIds = requestedRecipients.filter(
    (uid) => uid && uid !== actorId && memberIds.has(uid),
  );

  if (recipientIds.length === 0) {
    return new Response(JSON.stringify({ ok: true, sent: 0 }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  const { data: tokenRows } = await supabaseAdmin
    .from("device_push_tokens")
    .select("token")
    .in("user_id", recipientIds);

  const tokens = (tokenRows ?? []).map((r) => String(r.token));
  const result = await sendFcmMessages(sa, tokens, {
    title: message.title,
    body: message.body,
    data: {
      type: "household_change",
      table: String(payload.table ?? ""),
      tab: message.tab,
      household_id: householdId,
    },
  });

  if (result.invalidTokens.length > 0) {
    await supabaseAdmin.from("device_push_tokens").delete().in("token", result.invalidTokens);
  }

  return new Response(JSON.stringify({ ok: true, ...result }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
});
