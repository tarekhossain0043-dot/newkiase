import { NextResponse } from "next/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { canInitiateOrderVerificationCall } from "@/lib/ai-automation/consent";
import { escapeXml, verifyTwilioWebhookSignature } from "@/lib/ai-automation/voice/twilio-signature";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function xml(body: string) {
  return new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`, {
    status: 200,
    headers: { "Content-Type": "text/xml; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export async function POST(request: Request) {
  const form = await request.formData();
  const params = Object.fromEntries([...form.entries()].map(([key, value]) => [key, String(value)]));
  if (!verifyTwilioWebhookSignature(request, params)) {
    return NextResponse.json({ error: "Invalid Twilio signature." }, { status: 401 });
  }
  const callLogId = new URL(request.url).searchParams.get("callLogId") || "";
  const callSid = params.CallSid || "";
  if (!callLogId || !callSid) return xml("<Say>We cannot verify this call. Goodbye.</Say><Hangup/>");

  const db = createSupabaseServiceClient();
  const { data: call, error } = await db.from("ai_automation_call_logs")
    .select("id,customer_phone,consent_id,provider_call_id,call_status")
    .eq("id", callLogId).eq("provider", "twilio").maybeSingle();
  if (error || !call || (call.provider_call_id && call.provider_call_id !== callSid)) {
    return xml("<Say>We cannot verify this call. Goodbye.</Say><Hangup/>");
  }

  const consent = await canInitiateOrderVerificationCall(call.customer_phone);
  if (!consent.allowed || consent.consentId !== call.consent_id) {
    await db.from("ai_automation_call_logs").update({
      call_status: "cancelled",
      outcome: "needs_human",
      ended_at: new Date().toISOString(),
    }).eq("id", callLogId);
    return xml("<Say language=\"en-US\">We do not have your current permission to continue this verification call. Goodbye.</Say><Hangup/>");
  }

  if (!call.provider_call_id) {
    await db.from("ai_automation_call_logs").update({
      provider_call_id: callSid,
      ai_disclosure_played_at: new Date().toISOString(),
    }).eq("id", callLogId);
  } else {
    await db.from("ai_automation_call_logs").update({
      ai_disclosure_played_at: new Date().toISOString(),
    }).eq("id", callLogId);
  }

  const action = escapeXml(`${process.env.NEXT_PUBLIC_SITE_URL}/api/webhooks/voice/twilio/language?callLogId=${encodeURIComponent(callLogId)}`);
  return xml(`<Gather input="dtmf" numDigits="1" timeout="8" action="${action}" method="POST"><Say language="bn-IN" voice="Google.bn-IN-Standard-B">আসসালামু আলাইকুম। আমি NEXORA-এর স্বয়ংক্রিয় AI সহকারী। আপনার অর্ডার যাচাই করার জন্য ফোন করেছি। বাংলায় কথা বলতে ১ চাপুন, English-এ কথা বলতে ২ চাপুন।</Say></Gather><Say language="en-US">We did not receive a selection. Goodbye.</Say><Hangup/>`);
}
