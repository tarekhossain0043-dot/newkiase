import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { canInitiateOrderVerificationCall } from "@/lib/ai-automation/consent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorized(request: Request) {
  const secret = process.env.AI_AUTOMATION_WORKER_SECRET;
  const supplied = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || "";
  if (!secret || !supplied) return false;
  const a = Buffer.from(secret);
  const b = Buffer.from(supplied);
  return a.length === b.length && timingSafeEqual(a, b);
}

function inBangladeshCallWindow() {
  const hour = Number(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dhaka", hour: "2-digit", hourCycle: "h23",
  }).format(new Date()));
  return hour >= 9 && hour < 20;
}

function toE164Bangladesh(phone: string) {
  const digits = phone.replace(/\D/g, "");
  if (/^01[3-9]\d{8}$/.test(digits)) return "+88" + digits;
  if (/^8801[3-9]\d{8}$/.test(digits)) return "+" + digits;
  throw new Error("Customer phone must be a valid Bangladesh mobile number.");
}

async function startTwilioCall(callLog: any) {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const callerId = process.env.TWILIO_CALLER_ID;
  const baseUrl = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "");
  if (!accountSid || !authToken || !callerId || !baseUrl) {
    throw new Error("Twilio Account SID, Auth Token, verified caller ID, and NEXT_PUBLIC_SITE_URL are required.");
  }

  const toNumber = toE164Bangladesh(callLog.customer_phone);
  const db = createSupabaseServiceClient();
  const { data: latest, error: latestError } = await db.from("ai_automation_call_logs")
    .select("id,order_id,customer_phone,consent_id,call_status,attempt_number")
    .eq("id", callLog.id).eq("call_status", "queued").single();
  if (latestError || !latest) throw latestError || new Error("Call task is no longer queued.");

  const eligibility = await canInitiateOrderVerificationCall(latest.customer_phone);
  if (!eligibility.allowed || eligibility.consentId !== latest.consent_id) {
    await db.from("ai_automation_call_logs").update({
      call_status: "cancelled",
      outcome: "needs_human",
      ended_at: new Date().toISOString(),
      metadata: { cancellation_reason: eligibility.reason || "Consent changed." },
    }).eq("id", latest.id).eq("call_status", "queued");
    return "cancelled";
  }

  // Lock the task before the external API request. If the process dies after
  // Twilio accepts it, the scheduler will not place a duplicate call.
  const { data: locked, error: lockError } = await db.from("ai_automation_call_logs")
    .update({ call_status: "initiated", started_at: new Date().toISOString() })
    .eq("id", latest.id).eq("call_status", "queued")
    .select("id").maybeSingle();
  if (lockError) throw lockError;
  if (!locked) return "skipped";

  const callLogId = encodeURIComponent(latest.id);
  const form = new URLSearchParams({
    To: toNumber,
    From: callerId,
    Url: `${baseUrl}/api/webhooks/voice/twilio/twiml?callLogId=${callLogId}`,
    Method: "POST",
    StatusCallback: `${baseUrl}/api/webhooks/voice/twilio/status?callLogId=${callLogId}`,
    StatusCallbackMethod: "POST",
    Timeout: "25",
  });
  for (const event of ["initiated", "ringing", "answered", "completed"]) {
    form.append("StatusCallbackEvent", event);
  }

  const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Calls.json`, {
    method: "POST",
    headers: {
      Authorization: "Basic " + Buffer.from(`${accountSid}:${authToken}`).toString("base64"),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: form.toString(),
    cache: "no-store",
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || typeof result.sid !== "string") {
    await db.from("ai_automation_call_logs").update({
      call_status: "failed",
      outcome: "needs_human",
      ended_at: new Date().toISOString(),
      metadata: { provider_error: String(result.message || "Twilio rejected the call").slice(0, 500) },
    }).eq("id", latest.id);
    throw new Error(`Twilio call creation failed (${response.status}).`);
  }

  const { error: saveError } = await db.from("ai_automation_call_logs")
    .update({ provider_call_id: result.sid })
    .eq("id", latest.id);
  if (saveError) {
    // The task is already locked as initiated, so it will not be auto-called
    // again. Reconcile the missing SID from Twilio Console if this occurs.
    console.error("Twilio accepted call but call SID could not be saved:", latest.id, result.sid);
  }
  return "initiated";
}

async function run(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (process.env.AI_AUTOMATION_VOICE_ENABLED !== "true" || process.env.TELEPHONY_PROVIDER !== "twilio") {
    return NextResponse.json({ error: "Twilio voice calling is disabled or not selected." }, { status: 503 });
  }
  if (!inBangladeshCallWindow()) {
    return NextResponse.json({ processed: 0, skipped: 0, outsideCallWindow: true });
  }

  const db = createSupabaseServiceClient();
  const { data: tasks, error } = await db.from("ai_automation_call_logs")
    .select("id,order_id,customer_phone,consent_id,call_status,attempt_number,provider")
    .eq("provider", "twilio")
    .eq("call_status", "queued")
    .order("created_at", { ascending: true })
    .limit(5);
  if (error) return NextResponse.json({ error: "Could not read voice call queue." }, { status: 500 });

  let initiated = 0;
  let skipped = 0;
  let failed = 0;
  for (const task of tasks || []) {
    try {
      const result = await startTwilioCall(task);
      if (result === "initiated") initiated += 1;
      else skipped += 1;
    } catch (error) {
      console.error("Twilio call task failed:", task.id, error);
      failed += 1;
    }
  }
  return NextResponse.json({ initiated, skipped, failed, checked: (tasks || []).length });
}

export async function POST(request: Request) { return run(request); }
export async function GET(request: Request) { return run(request); }
