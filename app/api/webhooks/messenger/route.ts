import { NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "node:crypto";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import {
  claimAutomationEvent,
  completeAutomationEvent,
  failAutomationEvent,
  ingestAutomationEvent,
} from "@/lib/ai-automation/events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function verifySignature(rawBody: string, signature: string | null, appSecret: string) {
  if (!signature?.startsWith("sha256=")) return false;
  const expected = "sha256=" + createHmac("sha256", appSecret).update(rawBody).digest("hex");
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function setHumanTakeover(psid: string) {
  const db = createSupabaseServiceClient();
  const { error } = await db.from("messenger_conversations").upsert({
    psid, ai_enabled: false, handoff_at: new Date().toISOString(), updated_at: new Date().toISOString()
  }, { onConflict: "psid" });
  if (error) throw error;
}

async function getOrCreateConversation(psid: string) {
  const db = createSupabaseServiceClient();
  const { data, error } = await db.from("messenger_conversations").select("ai_enabled")
    .eq("psid", psid).maybeSingle();
  if (error) throw error;
  if (data) {
    await db.from("messenger_conversations").update({
      last_customer_message_at: new Date().toISOString(), updated_at: new Date().toISOString()
    }).eq("psid", psid);
    return data.ai_enabled !== false;
  }
  const { error: insertError } = await db.from("messenger_conversations").insert({
    psid, ai_enabled: true, last_customer_message_at: new Date().toISOString()
  });
  if (insertError && insertError.code !== "23505") throw insertError;
  const { data: current, error: reloadError } = await db.from("messenger_conversations")
    .select("ai_enabled").eq("psid", psid).single();
  if (reloadError) throw reloadError;
  return current.ai_enabled !== false;
}

function safeEventPayload(event: any) {
  return {
    sender_id: String(event.sender?.id || "").slice(0, 128),
    recipient_id: String(event.recipient?.id || "").slice(0, 128),
    timestamp: Number.isFinite(Number(event.timestamp)) ? Number(event.timestamp) : null,
    message_id: String(event.message?.mid || "").slice(0, 512),
    message_text: typeof event.message?.text === "string" ? event.message.text.slice(0, 1200) : null,
    is_echo: event.message?.is_echo === true,
    has_attachments: Array.isArray(event.message?.attachments) && event.message.attachments.length > 0,
  };
}

function providerTimestamp(event: any): string {
  const value = Number(event.timestamp);
  return Number.isFinite(value) && value > 0 ? new Date(value).toISOString() : new Date().toISOString();
}

async function persistNormalizedMessengerMessage(args: {
  conversationExternalId: string;
  providerMessageId: string | null;
  direction: "inbound" | "outbound";
  senderType: "customer" | "admin" | "ai";
  content: string | null;
  contentType: "text" | "other";
  deliveryStatus: "received" | "sent";
  timestamp: string;
}) {
  const db = createSupabaseServiceClient();
  const { data: conversation, error: conversationError } = await db
    .from("ai_automation_conversations")
    .upsert({
      channel: "facebook_messenger",
      external_conversation_id: args.conversationExternalId,
      external_customer_id: args.conversationExternalId,
      last_message_at: args.timestamp,
      updated_at: new Date().toISOString(),
    }, { onConflict: "channel,external_conversation_id" })
    .select("id")
    .single();
  if (conversationError || !conversation) throw conversationError || new Error("Could not save Messenger conversation.");

  const { error: messageError } = await db.from("ai_automation_messages").insert({
    conversation_id: conversation.id,
    provider_message_id: args.providerMessageId,
    direction: args.direction,
    sender_type: args.senderType,
    content: args.content,
    content_type: args.contentType,
    delivery_status: args.deliveryStatus,
    language: "unknown",
    provider_timestamp: args.timestamp,
  });
  // A duplicate provider message ID is already safely represented in history.
  if (messageError && messageError.code !== "23505") throw messageError;
  return conversation.id as string;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  const verifyToken = process.env.META_VERIFY_TOKEN;
  if (mode === "subscribe" && verifyToken && token === verifyToken && challenge) {
    return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
  }
  return NextResponse.json({ error: "Webhook verification failed" }, { status: 403 });
}

export async function POST(request: Request) {
  const appSecret = process.env.META_APP_SECRET;
  const pageToken = process.env.META_PAGE_ACCESS_TOKEN;
  const messengerEnabled = process.env.AI_AUTOMATION_MESSENGER_ENABLED === "true";
  const eventPipelineEnabled = process.env.AI_AUTOMATION_EVENT_PIPELINE_ENABLED === "true";
  if (!appSecret || !pageToken || !process.env.OPENAI_API_KEY ||
      !process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json({ error: "Messenger integration is not configured." }, { status: 503 });
  }

  const rawBody = await request.text();
  if (!verifySignature(rawBody, request.headers.get("x-hub-signature-256"), appSecret)) {
    return NextResponse.json({ error: "Invalid webhook signature." }, { status: 401 });
  }

  let payload: any;
  try { payload = JSON.parse(rawBody); } catch { return NextResponse.json({ error: "Invalid JSON." }, { status: 400 }); }
  if (payload.object !== "page" || !Array.isArray(payload.entry)) {
    return NextResponse.json({ received: true });
  }

  let retryNeeded = false;
  for (const entry of payload.entry) {
    if (!Array.isArray(entry.messaging)) continue;
    for (const event of entry.messaging) {
      const senderId = event.sender?.id;
      const messageId = event.message?.mid;
      const isEcho = event.message?.is_echo === true;
      const messageText = event.message?.text;

      // Human replies from Meta Business Suite must always pause AI, even if
      // the normalized event pipeline is temporarily disabled.
      if (isEcho) {
        const humanPsid = event.recipient?.id;
        if (humanPsid) {
          try {
            await setHumanTakeover(humanPsid);
          } catch (error) {
            console.error("Could not activate Messenger human takeover:", error);
            retryNeeded = true;
            continue;
          }
        }
      }

      if (!senderId || (!isEcho && typeof messageText !== "string")) continue;
      // Keep signed webhook verification and human takeover active, but never
      // generate or send AI replies unless the Messenger channel is explicitly enabled.
      if (!isEcho && !messengerEnabled) continue;

      let claimedEventId: string | null = null;
      if (eventPipelineEnabled) {
        // Meta message IDs are the stable idempotency key. Do not synthesize
        // one from timestamps: missing IDs must fail closed rather than risk
        // duplicate customer-visible replies.
        if (typeof messageId !== "string" || !messageId.trim()) {
          console.error("Messenger event has no stable message ID; skipped.");
          retryNeeded = true;
          continue;
        }

        try {
          const stored = await ingestAutomationEvent({
            provider: "meta_messenger",
            eventId: messageId,
            eventType: isEcho ? "message.echo" : "message.received",
            signatureVerified: true,
            payload: safeEventPayload(event),
          });
          if (
            stored.duplicate &&
            !["received", "retry"].includes(stored.event.processing_status)
          ) continue;

          const claimed = await claimAutomationEvent(stored.event.id);
          if (!claimed) continue;
          claimedEventId = claimed.id;
        } catch (error) {
          console.error("Could not persist/claim Messenger automation event:", error);
          retryNeeded = true;
          continue;
        }
      }

      if (isEcho) {
        if (eventPipelineEnabled && claimedEventId) {
          try {
            const customerId = event.recipient?.id;
            if (customerId && typeof messageText === "string") {
              await persistNormalizedMessengerMessage({
                conversationExternalId: String(customerId),
                providerMessageId: String(messageId),
                direction: "outbound",
                senderType: "admin",
                content: messageText.slice(0, 1200),
                contentType: "text",
                deliveryStatus: "sent",
                timestamp: providerTimestamp(event),
              });
            }
            await completeAutomationEvent(claimedEventId, "ignored");
          } catch (error) {
            console.error("Could not persist Messenger human reply:", error);
            try { await failAutomationEvent(claimedEventId, error instanceof Error ? error.message : "Human reply persistence failed.", { retryable: true }); }
            catch (statusError) { console.error("Could not mark human reply event retryable:", statusError); }
            retryNeeded = true;
          }
        }
        continue;
      }

      let outboundSent = false;
      try {
        if (eventPipelineEnabled) {
          await persistNormalizedMessengerMessage({
            conversationExternalId: String(senderId),
            providerMessageId: String(messageId),
            direction: "inbound",
            senderType: "customer",
            content: String(messageText).slice(0, 1200),
            contentType: "text",
            deliveryStatus: "received",
            timestamp: providerTimestamp(event),
          });
        }

        const aiEnabled = await getOrCreateConversation(senderId);
        if (!aiEnabled) {
          if (claimedEventId) await completeAutomationEvent(claimedEventId, "ignored");
          continue;
        }

        const origin = process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin;
        const ai = await fetch(new URL("/api/customer-support/chat", origin), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messages: [{ role: "user", content: String(messageText).slice(0, 1200) }] }),
          cache: "no-store",
          signal: AbortSignal.timeout(50000)
        });
        const answer = await ai.json();
        if (!ai.ok || typeof answer.reply !== "string") {
          throw new Error(`NEXORA AI reply generation failed with status ${ai.status}.`);
        }

        const sent = await fetch("https://graph.facebook.com/v21.0/me/messages", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${pageToken}` },
          body: JSON.stringify({
            recipient: { id: senderId },
            messaging_type: "RESPONSE",
            message: { text: answer.reply.slice(0, 1900) }
          }),
          cache: "no-store"
        });
        if (!sent.ok) {
          const providerError = await sent.text();
          throw new Error(`Messenger Send API failed with status ${sent.status}: ${providerError.slice(0, 500)}`);
        }

        outboundSent = true;
        if (claimedEventId) await completeAutomationEvent(claimedEventId, "processed");

        if (eventPipelineEnabled) {
          let providerMessageId: string | null = null;
          try {
            const sendResult = await sent.clone().json();
            providerMessageId = typeof sendResult.message_id === "string" ? sendResult.message_id : null;
          } catch {
            // Some provider responses may omit a parseable message identifier.
          }
          await persistNormalizedMessengerMessage({
            conversationExternalId: String(senderId),
            providerMessageId,
            direction: "outbound",
            senderType: "ai",
            content: String(answer.reply).slice(0, 1900),
            contentType: "text",
            deliveryStatus: "sent",
            timestamp: new Date().toISOString(),
          });
        }

        console.info("NEXORA AI Messenger reply sent.");
      } catch (error) {
        console.error("Messenger event processing failed:", error);
        if (claimedEventId && !outboundSent) {
          try {
            await failAutomationEvent(
              claimedEventId,
              error instanceof Error ? error.message : "Unknown Messenger processing error.",
              { retryable: true },
            );
          } catch (statusError) {
            console.error("Could not mark Messenger event retryable:", statusError);
          }
          retryNeeded = true;
        } else if (claimedEventId && outboundSent) {
          // Never retry a provider send that has already succeeded: Meta's
          // Send API does not give this handler a reliable idempotency token.
          console.error("AI reply was sent; subsequent event bookkeeping failed and requires review.");
        }
      }
    }
  }

  if (retryNeeded && eventPipelineEnabled) {
    return NextResponse.json({ received: true, retry: true }, { status: 503 });
  }
  return NextResponse.json({ received: true });
}
