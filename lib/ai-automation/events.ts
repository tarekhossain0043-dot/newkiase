import "server-only";

import { createSupabaseServiceClient } from "@/lib/supabase/service";

export type AutomationProvider =
  | "meta_messenger"
  | "meta_instagram"
  | "meta_facebook"
  | "whatsapp"
  | "linkedin"
  | "website"
  | "telephony";

export type AutomationEventStatus =
  | "received"
  | "processing"
  | "processed"
  | "retry"
  | "failed"
  | "ignored";

export interface InboundAutomationEvent {
  provider: AutomationProvider;
  eventId: string;
  eventType: string;
  /** Set true only after the provider signature/token or trusted internal caller is verified. */
  signatureVerified: boolean;
  payload: Record<string, unknown>;
}

export interface StoredAutomationEvent {
  id: string;
  provider: AutomationProvider;
  event_id: string;
  event_type: string;
  processing_status: AutomationEventStatus;
  attempt_count: number;
}

export type IngestAutomationEventResult =
  | { accepted: true; duplicate: false; event: StoredAutomationEvent }
  | { accepted: true; duplicate: true; event: StoredAutomationEvent };

const MAX_EVENT_ID_LENGTH = 512;
const MAX_EVENT_TYPE_LENGTH = 160;
const MAX_PAYLOAD_BYTES = 64 * 1024;
const PROVIDERS = new Set<AutomationProvider>([
  "meta_messenger",
  "meta_instagram",
  "meta_facebook",
  "whatsapp",
  "linkedin",
  "website",
  "telephony",
]);

function assertValidEvent(input: InboundAutomationEvent): void {
  if (!PROVIDERS.has(input.provider)) {
    throw new Error("Unsupported automation event provider.");
  }
  if (!input.signatureVerified) {
    throw new Error("Unverified automation events cannot be ingested.");
  }
  if (
    typeof input.eventId !== "string" ||
    input.eventId.trim().length === 0 ||
    input.eventId.length > MAX_EVENT_ID_LENGTH
  ) {
    throw new Error("Invalid automation event ID.");
  }
  if (
    typeof input.eventType !== "string" ||
    input.eventType.trim().length === 0 ||
    input.eventType.length > MAX_EVENT_TYPE_LENGTH
  ) {
    throw new Error("Invalid automation event type.");
  }
  if (
    !input.payload ||
    typeof input.payload !== "object" ||
    Array.isArray(input.payload)
  ) {
    throw new Error("Automation event payload must be a JSON object.");
  }

  let serialized: string;
  try {
    serialized = JSON.stringify(input.payload);
  } catch {
    throw new Error("Automation event payload must be JSON serializable.");
  }
  if (Buffer.byteLength(serialized, "utf8") > MAX_PAYLOAD_BYTES) {
    throw new Error("Automation event payload exceeds the 64 KB limit.");
  }
}

/**
 * Persist an authenticated event before acknowledging the provider webhook.
 * The database unique key (provider, event_id) is the source of truth for
 * deduplication across retries and concurrent webhook deliveries.
 */
export async function ingestAutomationEvent(
  input: InboundAutomationEvent,
): Promise<IngestAutomationEventResult> {
  assertValidEvent(input);

  const db = createSupabaseServiceClient();
  const { data, error } = await db
    .from("ai_automation_events")
    .insert({
      provider: input.provider,
      event_id: input.eventId.trim(),
      event_type: input.eventType.trim(),
      signature_verified: true,
      processing_status: "received",
      payload: input.payload,
    })
    .select("id, provider, event_id, event_type, processing_status, attempt_count")
    .single();

  if (!error && data) {
    return {
      accepted: true,
      duplicate: false,
      event: data as StoredAutomationEvent,
    };
  }

  if (error?.code === "23505") {
    const { data: existing, error: lookupError } = await db
      .from("ai_automation_events")
      .select("id, provider, event_id, event_type, processing_status, attempt_count")
      .eq("provider", input.provider)
      .eq("event_id", input.eventId.trim())
      .maybeSingle();

    if (lookupError) throw lookupError;
    if (existing) {
      return {
        accepted: true,
        duplicate: true,
        event: existing as StoredAutomationEvent,
      };
    }
  }

  if (error) throw new Error(`Could not persist automation event: ${error.message}`);
  throw new Error("Could not persist automation event.");
}

/**
 * Atomically claims one received/retry event. The conditional status update
 * ensures concurrent workers cannot both claim the same event.
 */
export async function claimAutomationEvent(eventId: string): Promise<StoredAutomationEvent | null> {
  if (!eventId || eventId.length > 64) throw new Error("Invalid automation event record ID.");

  const db = createSupabaseServiceClient();
  const { data: current, error: readError } = await db
    .from("ai_automation_events")
    .select("attempt_count")
    .eq("id", eventId)
    .in("processing_status", ["received", "retry"])
    .maybeSingle();

  if (readError) throw readError;
  if (!current) return null;

  const { data, error } = await db
    .from("ai_automation_events")
    .update({
      processing_status: "processing",
      attempt_count: Number(current.attempt_count || 0) + 1,
      last_error: null,
    })
    .eq("id", eventId)
    .in("processing_status", ["received", "retry"])
    .select("id, provider, event_id, event_type, processing_status, attempt_count")
    .maybeSingle();

  if (error) throw error;
  return (data as StoredAutomationEvent | null) ?? null;
}

export async function completeAutomationEvent(
  eventId: string,
  status: "processed" | "ignored",
): Promise<void> {
  const db = createSupabaseServiceClient();
  const { data, error } = await db
    .from("ai_automation_events")
    .update({
      processing_status: status,
      processed_at: new Date().toISOString(),
      last_error: null,
    })
    .eq("id", eventId)
    .eq("processing_status", "processing")
    .select("id")
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new Error("Automation event was not in processing state.");
}

export async function failAutomationEvent(
  eventId: string,
  reason: string,
  options: { retryable?: boolean } = {},
): Promise<void> {
  const db = createSupabaseServiceClient();
  const safeReason = reason.trim().slice(0, 2000) || "Unknown event processing error.";
  const { data, error } = await db
    .from("ai_automation_events")
    .update({
      processing_status: options.retryable ? "retry" : "failed",
      last_error: safeReason,
    })
    .eq("id", eventId)
    .eq("processing_status", "processing")
    .select("id")
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new Error("Automation event was not in processing state.");
}


/** Release a successfully ingested inbound event to the background AI worker. */
export async function queueAutomationEventForWorker(eventId: string): Promise<void> {
  const db = createSupabaseServiceClient();
  const { data, error } = await db
    .from("ai_automation_events")
    .update({ processing_status: "retry", last_error: null })
    .eq("id", eventId)
    .eq("processing_status", "processing")
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Automation event was not in processing state.");
}
