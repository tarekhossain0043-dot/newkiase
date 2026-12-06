import { NextResponse } from "next/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { canInitiateOrderVerificationCall } from "@/lib/ai-automation/consent";
import { verifyTwilioWebhookSignature } from "@/lib/ai-automation/voice/twilio-signature";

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
  const digits = params.Digits || "";
  const language = url.searchParams.get("language") === "en" ? "en" : "bn";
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

  const outcome = digits === "1" ? "confirmed" : digits === "2" ? "declined" : digits === "0" ? "needs_human" : "unclear";
  const { error: updateError } = await db.from("ai_automation_call_logs").update({
    call_status: "completed",
    outcome,
    ended_at: new Date().toISOString(),
    summary: outcome === "confirmed"
      ? "Customer explicitly confirmed the order using keypad input."
      : outcome === "declined"
        ? "Customer explicitly denied placing the order using keypad input."
        : outcome === "needs_human"
          ? "Customer requested human follow-up."
          : "No valid keypad response was received.",
  }).eq("id", callLogId);
  if (updateError) console.error("Could not save order verification call outcome:", updateError);

  if (language === "en") {
    const message = outcome === "confirmed" ? "Thank you. Your confirmation has been recorded. Our team will review the order." : outcome === "declined" ? "Thank you. We have recorded that you did not place this order. Our team will review it." : "Thank you. Our team will contact you for assistance.";
    return xml(`<Say language="en-IN" voice="Google.en-IN-Standard-B">${message}</Say><Hangup/>`);
  }
  const message = outcome === "confirmed" ? "ধন্যবাদ। আপনার অর্ডার নিশ্চিত করার উত্তরটি সংরক্ষণ করা হয়েছে। আমাদের টিম অর্ডারটি পর্যালোচনা করবে।" : outcome === "declined" ? "ধন্যবাদ। আপনি অর্ডারটি করেননি বলে জানিয়েছেন। আমাদের টিম বিষয়টি পর্যালোচনা করবে।" : "ধন্যবাদ। আমাদের টিম আপনার সঙ্গে যোগাযোগ করবে।";
  return xml(`<Say language="bn-IN" voice="Google.bn-IN-Standard-B">${message}</Say><Hangup/>`);
}
