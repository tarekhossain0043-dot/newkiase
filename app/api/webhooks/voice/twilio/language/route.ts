import { NextResponse } from "next/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { canInitiateOrderVerificationCall } from "@/lib/ai-automation/consent";
import { escapeXml, verifyTwilioWebhookSignature } from "@/lib/ai-automation/voice/twilio-signature";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function xml(body: string) {
  return new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`, {
    status: 200, headers: { "Content-Type": "text/xml; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export async function POST(request: Request) {
  const form = await request.formData();
  const params = Object.fromEntries([...form.entries()].map(([key, value]) => [key, String(value)]));
  if (!verifyTwilioWebhookSignature(request, params)) return NextResponse.json({ error: "Invalid Twilio signature." }, { status: 401 });

  const url = new URL(request.url);
  const callLogId = url.searchParams.get("callLogId") || "";
  const callSid = params.CallSid || "";
  const language = params.Digits === "2" ? "en" : "bn";
  const db = createSupabaseServiceClient();
  const { data: call, error } = await db.from("ai_automation_call_logs")
    .select("id,customer_phone,consent_id,provider_call_id")
    .eq("id", callLogId).eq("provider", "twilio").maybeSingle();
  if (error || !call || (call.provider_call_id && call.provider_call_id !== callSid)) {
    return xml("<Say>We cannot verify this call. Goodbye.</Say><Hangup/>");
  }

  const consent = await canInitiateOrderVerificationCall(call.customer_phone);
  if (!consent.allowed || consent.consentId !== call.consent_id) {
    await db.from("ai_automation_call_logs").update({ call_status: "cancelled", outcome: "needs_human", ended_at: new Date().toISOString() }).eq("id", callLogId);
    return xml("<Say>We no longer have permission to continue. Goodbye.</Say><Hangup/>");
  }

  await db.from("ai_automation_call_logs").update({
    language,
    provider_call_id: call.provider_call_id || callSid,
  }).eq("id", callLogId);

  const action = escapeXml(`${process.env.NEXT_PUBLIC_SITE_URL}/api/webhooks/voice/twilio/response?callLogId=${encodeURIComponent(callLogId)}&language=${language}`);
  if (language === "en") {
    return xml(`<Gather input="dtmf" numDigits="1" timeout="10" action="${action}" method="POST"><Say language="en-IN" voice="Google.en-IN-Standard-B">I am NEXORA's automated assistant. I am calling to verify the order you recently placed. If you placed this order, press 1. If you did not place it, press 2. To request a human team member to contact you, press 0.</Say></Gather><Say language="en-US">No selection was received. Goodbye.</Say><Hangup/>`);
  }
  return xml(`<Gather input="dtmf" numDigits="1" timeout="10" action="${action}" method="POST"><Say language="bn-IN" voice="Google.bn-IN-Standard-B">আপনি কি NEXORA-তে এই অর্ডারটি করেছেন? অর্ডারটি আপনি করে থাকলে ১ চাপুন। আপনি অর্ডার না করে থাকলে ২ চাপুন। আমাদের একজন প্রতিনিধির সঙ্গে কথা বলতে চাইলে ০ চাপুন।</Say></Gather><Say language="bn-IN" voice="Google.bn-IN-Standard-B">আপনার উত্তর পাওয়া যায়নি। ধন্যবাদ।</Say><Hangup/>`);
}
