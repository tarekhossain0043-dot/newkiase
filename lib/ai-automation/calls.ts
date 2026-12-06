import "server-only";

import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { canInitiateOrderVerificationCall } from "@/lib/ai-automation/consent";

export async function queueOrderVerificationCall(orderId: string, customerPhone: string) {
  const eligibility = await canInitiateOrderVerificationCall(customerPhone);
  if (!eligibility.allowed || !eligibility.consentId) {
    return { queued: false, reason: eligibility.reason || "Consent required." };
  }

  const db = createSupabaseServiceClient();
  const { data: existing, error: existingError } = await db.from("ai_automation_call_logs")
    .select("id,call_status,attempt_number")
    .eq("order_id", orderId)
    .in("call_status", ["queued", "initiated", "ringing", "answered"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existingError) throw existingError;
  if (existing) return { queued: true, duplicate: true, callId: existing.id };

  const { count, error: countError } = await db.from("ai_automation_call_logs")
    .select("id", { count: "exact", head: true })
    .eq("order_id", orderId);
  if (countError) throw countError;
  if ((count || 0) >= 3) return { queued: false, reason: "Maximum verification call attempts reached." };

  const provider = process.env.TELEPHONY_PROVIDER === "twilio" ? "twilio" : "unconfigured";
  const { data, error } = await db.from("ai_automation_call_logs").insert({
    order_id: orderId,
    customer_phone: customerPhone,
    channel: "phone",
    provider,
    consent_id: eligibility.consentId,
    call_status: "queued",
    attempt_number: (count || 0) + 1,
    language: "bn-en",
    metadata: {
      source: "checkout_order_verification_consent",
      provider_configured: provider === "twilio" && Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_CALLER_ID),
      permitted_call_window: { timezone: "Asia/Dhaka", start_hour: 9, end_hour: 20 },
      recording_allowed: false,
      transcription_allowed: false,
    },
  }).select("id,call_status,attempt_number,provider").single();
  if (error) throw error;
  return { queued: true, duplicate: false, callId: data.id, provider: data.provider };
}
