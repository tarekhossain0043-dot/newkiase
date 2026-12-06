import "server-only";

import { createSupabaseServiceClient } from "@/lib/supabase/service";

export type ConsentChannel = "website" | "facebook_messenger" | "instagram_dm" | "whatsapp" | "linkedin_messages" | "phone";
export type ConsentPurpose = "customer_support" | "order_verification_call" | "call_recording" | "call_transcription" | "marketing" | "whatsapp_call_permission" | "messenger_call_permission";
export type ConsentStatus = "granted" | "denied" | "withdrawn";

export function normalizePhoneForConsent(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("0")) return "88" + digits;
  if (digits.length === 13 && digits.startsWith("880")) return digits;
  return digits;
}

export async function recordCustomerConsent(input: {
  phone: string;
  externalCustomerId?: string | null;
  channel: ConsentChannel;
  purpose: ConsentPurpose;
  status: ConsentStatus;
  source: string;
  textVersion?: string;
  evidence?: Record<string, unknown>;
}) {
  const phone = normalizePhoneForConsent(input.phone);
  if (phone.length < 8 || phone.length > 15) throw new Error("A valid customer phone number is required for consent.");
  const db = createSupabaseServiceClient();
  const { data, error } = await db.from("ai_automation_consents").insert({
    customer_phone: phone,
    external_customer_id: input.externalCustomerId || null,
    channel: input.channel,
    purpose: input.purpose,
    consent_status: input.status,
    consent_text_version: input.textVersion || null,
    source: input.source.slice(0, 80),
    evidence: input.evidence || {},
  }).select("id,customer_phone,purpose,consent_status,captured_at").single();
  if (error) throw error;
  return data;
}

export async function getLatestCustomerConsent(phoneInput: string, purpose: ConsentPurpose) {
  const phone = normalizePhoneForConsent(phoneInput);
  const db = createSupabaseServiceClient();
  const { data, error } = await db.from("ai_automation_consents")
    .select("id,consent_status,captured_at,channel,evidence")
    .eq("customer_phone", phone)
    .eq("purpose", purpose)
    .order("captured_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function hasCurrentCustomerConsent(phone: string, purpose: ConsentPurpose): Promise<boolean> {
  const latest = await getLatestCustomerConsent(phone, purpose);
  return latest?.consent_status === "granted";
}

export async function canInitiateOrderVerificationCall(phone: string) {
  const latest = await getLatestCustomerConsent(phone, "order_verification_call");
  return {
    allowed: latest?.consent_status === "granted",
    consentId: latest?.consent_status === "granted" ? latest.id : null,
    reason: latest?.consent_status === "granted"
      ? null
      : latest?.consent_status === "withdrawn"
        ? "Customer withdrew automated order-verification call consent."
        : "Explicit order-verification call consent is not on record.",
  };
}


export async function canRecordCustomerCall(phone: string): Promise<boolean> {
  return hasCurrentCustomerConsent(phone, "call_recording");
}

export async function canTranscribeCustomerCall(phone: string): Promise<boolean> {
  return hasCurrentCustomerConsent(phone, "call_transcription");
}


async function hasUnexpiredCallPermission(phone: string, purpose: "whatsapp_call_permission" | "messenger_call_permission") {
  const latest = await getLatestCustomerConsent(phone, purpose);
  if (latest?.consent_status !== "granted") return false;
  const evidence = latest.evidence && typeof latest.evidence === "object" ? latest.evidence as Record<string, unknown> : {};
  const expiry = Number(evidence.expiration_timestamp || 0);
  return !expiry || expiry * 1000 > Date.now();
}

export async function canInitiateWhatsAppCall(phone: string) {
  const orderConsent = await canInitiateOrderVerificationCall(phone);
  const platformPermission = await hasUnexpiredCallPermission(phone, "whatsapp_call_permission");
  return { allowed: orderConsent.allowed && platformPermission, consentId: platformPermission ? orderConsent.consentId : null, reason: !orderConsent.allowed ? orderConsent.reason : !platformPermission ? "WhatsApp in-app call permission has not been granted or has expired." : null };
}

export async function canInitiateMessengerCall(phone: string) {
  const orderConsent = await canInitiateOrderVerificationCall(phone);
  const platformPermission = await hasUnexpiredCallPermission(phone, "messenger_call_permission");
  return { allowed: orderConsent.allowed && platformPermission, consentId: platformPermission ? orderConsent.consentId : null, reason: !orderConsent.allowed ? orderConsent.reason : !platformPermission ? "Messenger call permission has not been granted or has expired." : null };
}
