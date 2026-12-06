import { NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "node:crypto";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { normalizePhoneForConsent, recordCustomerConsent } from "@/lib/ai-automation/consent";
import { isCallOptOutKeyword } from "@/lib/ai-automation/validation.mjs";
import { claimAutomationEvent, completeAutomationEvent, failAutomationEvent, ingestAutomationEvent, queueAutomationEventForWorker } from "@/lib/ai-automation/events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function verifySignature(rawBody: string, signature: string | null, secret: string) {
  if (!signature?.startsWith("sha256=")) return false;
  const expected = "sha256=" + createHmac("sha256", secret).update(rawBody).digest("hex");
  const actual = Buffer.from(signature);
  const digest = Buffer.from(expected);
  return actual.length === digest.length && timingSafeEqual(actual, digest);
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN;
  const valid = url.searchParams.get("hub.mode") === "subscribe"
    && Boolean(verifyToken)
    && url.searchParams.get("hub.verify_token") === verifyToken
    && Boolean(url.searchParams.get("hub.challenge"));
  return valid
    ? new Response(url.searchParams.get("hub.challenge"), { status: 200, headers: { "Content-Type": "text/plain" } })
    : NextResponse.json({ error: "WhatsApp webhook verification failed." }, { status: 403 });
}

function messageContent(message: any): { content: string | null; contentType: "text" | "image" | "audio" | "video" | "location" | "interactive" | "file" | "other" } {
  const type = String(message.type || "other");
  if (type === "text") return { content: String(message.text?.body || "").slice(0, 4000), contentType: "text" };
  if (type === "image" || type === "audio" || type === "video" || type === "location" || type === "interactive" || type === "document") {
    return { content: null, contentType: type === "document" ? "file" : type };
  }
  return { content: null, contentType: "other" };
}

async function persistInboundMessage(args: {
  from: string;
  customerName: string | null;
  messageId: string;
  timestamp: string;
  content: string | null;
  contentType: string;
}) {
  const db = createSupabaseServiceClient();
  const { data: conversation, error: conversationError } = await db
    .from("ai_automation_conversations")
    .upsert({
      channel: "whatsapp",
      external_conversation_id: args.from,
      external_customer_id: args.from,
      customer_name: args.customerName,
      customer_phone: args.from,
      last_message_at: args.timestamp,
      updated_at: new Date().toISOString(),
    }, { onConflict: "channel,external_conversation_id" })
    .select("id")
    .single();
  if (conversationError || !conversation) throw conversationError || new Error("Could not save WhatsApp conversation.");

  const { error: messageError } = await db.from("ai_automation_messages").insert({
    conversation_id: conversation.id,
    provider_message_id: args.messageId,
    direction: "inbound",
    sender_type: "customer",
    content: args.content,
    content_type: args.contentType,
    delivery_status: "received",
    language: "unknown",
    provider_timestamp: args.timestamp,
  });
  if (messageError && messageError.code !== "23505") throw messageError;
}

export async function POST(request: Request) {
  if (process.env.AI_AUTOMATION_WHATSAPP_ENABLED !== "true") {
    return NextResponse.json({ received: true, ignored: true });
  }
  const secret = process.env.META_APP_SECRET;
  if (!secret || !process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json({ error: "WhatsApp integration is not configured." }, { status: 503 });
  }

  const rawBody = await request.text();
  if (!verifySignature(rawBody, request.headers.get("x-hub-signature-256"), secret)) {
    return NextResponse.json({ error: "Invalid webhook signature." }, { status: 401 });
  }

  let payload: any;
  try { payload = JSON.parse(rawBody); }
  catch { return NextResponse.json({ error: "Invalid JSON." }, { status: 400 }); }
  if (payload.object !== "whatsapp_business_account" || !Array.isArray(payload.entry)) {
    return NextResponse.json({ received: true });
  }

  let retryNeeded = false;
  for (const entry of payload.entry) {
    for (const change of Array.isArray(entry.changes) ? entry.changes : []) {
      if (change.field !== "messages") continue;
      const value = change.value || {};
      const contacts = Array.isArray(value.contacts) ? value.contacts : [];
      const nameByWaId = new Map<string, string>();
      for (const contact of contacts) {
        if (contact.wa_id && contact.profile?.name) nameByWaId.set(String(contact.wa_id), String(contact.profile.name).slice(0, 120));
      }

      for (const message of Array.isArray(value.messages) ? value.messages : []) {
        const from = String(message.from || "").trim();
        const messageId = String(message.id || "").trim();
        if (!from || !messageId) continue;
        const timestampValue = Number(message.timestamp);
        const timestamp = Number.isFinite(timestampValue) && timestampValue > 0
          ? new Date(timestampValue * 1000).toISOString()
          : new Date().toISOString();
        const normalized = messageContent(message);
        let claimedId: string | null = null;
        try {
          const stored = await ingestAutomationEvent({
            provider: "whatsapp",
            eventId: messageId,
            eventType: "message.received",
            signatureVerified: true,
            payload: {
              from: from.slice(0, 64),
              message_id: messageId.slice(0, 512),
              message_type: String(message.type || "other").slice(0, 32),
              text: normalized.content,
              timestamp,
            },
          });
          if (stored.duplicate && !["received", "retry"].includes(stored.event.processing_status)) continue;
          const claimed = await claimAutomationEvent(stored.event.id);
          if (!claimed) continue;
          claimedId = claimed.id;

          await persistInboundMessage({
            from,
            customerName: nameByWaId.get(from) || null,
            messageId,
            timestamp,
            content: normalized.content,
            contentType: normalized.contentType,
          });

          const optOutText = typeof normalized.content === "string" ? normalized.content.trim().toLocaleLowerCase() : "";
          const isOptOut = isCallOptOutKeyword(optOutText);
          if (isOptOut) {
            for (const purpose of ["order_verification_call", "call_recording", "call_transcription", "marketing"] as const) {
              await recordCustomerConsent({
                phone: normalizePhoneForConsent(from),
                channel: "whatsapp",
                purpose,
                status: "withdrawn",
                source: "whatsapp_stop_keyword",
                evidence: { provider_message_id: messageId, keyword: optOutText },
              });
            }
            const db = createSupabaseServiceClient();
            const { error: pauseError } = await db.from("ai_automation_conversations")
              .update({ ai_enabled: false, updated_at: new Date().toISOString() })
              .eq("channel", "whatsapp")
              .eq("external_conversation_id", from);
            if (pauseError) throw pauseError;
            await completeAutomationEvent(claimedId, "ignored");
            continue;
          }

          await queueAutomationEventForWorker(claimedId);
        } catch (error) {
          console.error("WhatsApp inbound message processing failed:", error);
          if (claimedId) {
            try { await failAutomationEvent(claimedId, error instanceof Error ? error.message : "WhatsApp event failed.", { retryable: true }); }
            catch (statusError) { console.error("Could not mark WhatsApp event retryable:", statusError); }
          }
          retryNeeded = true;
        }
      }

      for (const delivery of Array.isArray(value.statuses) ? value.statuses : []) {
        const messageId = String(delivery.id || "").trim();
        const status = String(delivery.status || "").trim();
        if (!messageId || !["sent", "delivered", "read", "failed"].includes(status)) continue;
        const eventId = `${messageId}:${status}`;
        let claimedId: string | null = null;
        try {
          const stored = await ingestAutomationEvent({
            provider: "whatsapp",
            eventId,
            eventType: `message.${status}`,
            signatureVerified: true,
            payload: { message_id: messageId, status, timestamp: String(delivery.timestamp || "") },
          });
          if (stored.duplicate && !["received", "retry"].includes(stored.event.processing_status)) continue;
          const claimed = await claimAutomationEvent(stored.event.id);
          if (!claimed) continue;
          claimedId = claimed.id;

          const db = createSupabaseServiceClient();
          const { error } = await db.from("ai_automation_messages")
            .update({ delivery_status: status })
            .eq("provider_message_id", messageId);
          if (error) throw error;
          await completeAutomationEvent(claimedId, "processed");
        } catch (error) {
          console.error("WhatsApp delivery status processing failed:", error);
          if (claimedId) {
            try { await failAutomationEvent(claimedId, error instanceof Error ? error.message : "WhatsApp status event failed.", { retryable: true }); }
            catch (statusError) { console.error("Could not mark WhatsApp status retryable:", statusError); }
          }
          retryNeeded = true;
        }
      }
    }
  }

  return retryNeeded
    ? NextResponse.json({ received: true, retry: true }, { status: 503 })
    : NextResponse.json({ received: true });
}
