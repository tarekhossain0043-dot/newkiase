import { NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "node:crypto";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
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
  const token = process.env.META_VERIFY_TOKEN;
  const valid = url.searchParams.get("hub.mode") === "subscribe" && Boolean(token)
    && url.searchParams.get("hub.verify_token") === token && Boolean(url.searchParams.get("hub.challenge"));
  return valid
    ? new Response(url.searchParams.get("hub.challenge"), { status: 200, headers: { "Content-Type": "text/plain" } })
    : NextResponse.json({ error: "Instagram webhook verification failed." }, { status: 403 });
}

export async function POST(request: Request) {
  if (process.env.AI_AUTOMATION_INSTAGRAM_DM_ENABLED !== "true") {
    return NextResponse.json({ received: true, ignored: true });
  }
  const secret = process.env.META_APP_SECRET;
  if (!secret || !process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json({ error: "Instagram messaging integration is not configured." }, { status: 503 });
  }

  const rawBody = await request.text();
  if (!verifySignature(rawBody, request.headers.get("x-hub-signature-256"), secret)) {
    return NextResponse.json({ error: "Invalid webhook signature." }, { status: 401 });
  }

  let payload: any;
  try { payload = JSON.parse(rawBody); }
  catch { return NextResponse.json({ error: "Invalid JSON." }, { status: 400 }); }
  if (payload.object !== "instagram" || !Array.isArray(payload.entry)) {
    return NextResponse.json({ received: true });
  }

  let retryNeeded = false;
  for (const entry of payload.entry) {
    for (const event of Array.isArray(entry.messaging) ? entry.messaging : []) {
      if (event.message?.is_echo === true) continue;
      const senderId = String(event.sender?.id || "").trim();
      const messageId = String(event.message?.mid || "").trim();
      if (!senderId || !messageId) continue;

      const message = event.message || {};
      const type = typeof message.text === "string" ? "text" : "other";
      const content = type === "text" ? message.text.slice(0, 4000) : null;
      const timestampValue = Number(event.timestamp);
      const timestamp = Number.isFinite(timestampValue) && timestampValue > 0
        ? new Date(timestampValue).toISOString()
        : new Date().toISOString();

      let claimedId: string | null = null;
      try {
        const stored = await ingestAutomationEvent({
          provider: "meta_instagram",
          eventId: messageId,
          eventType: "direct_message.received",
          signatureVerified: true,
          payload: {
            sender_id: senderId.slice(0, 128),
            recipient_id: String(event.recipient?.id || "").slice(0, 128),
            message_id: messageId.slice(0, 512),
            text: content,
            message_type: type,
            timestamp,
          },
        });
        if (stored.duplicate && !["received", "retry"].includes(stored.event.processing_status)) continue;
        const claimed = await claimAutomationEvent(stored.event.id);
        if (!claimed) continue;
        claimedId = claimed.id;

        const db = createSupabaseServiceClient();
        const { data: conversation, error: conversationError } = await db
          .from("ai_automation_conversations")
          .upsert({
            channel: "instagram_dm",
            external_conversation_id: senderId,
            external_customer_id: senderId,
            last_message_at: timestamp,
            updated_at: new Date().toISOString(),
          }, { onConflict: "channel,external_conversation_id" })
          .select("id")
          .single();
        if (conversationError || !conversation) throw conversationError || new Error("Could not save Instagram conversation.");

        const { error: messageError } = await db.from("ai_automation_messages").insert({
          conversation_id: conversation.id,
          provider_message_id: messageId,
          direction: "inbound",
          sender_type: "customer",
          content,
          content_type: type,
          delivery_status: "received",
          language: "unknown",
          provider_timestamp: timestamp,
        });
        if (messageError && messageError.code !== "23505") throw messageError;
        await queueAutomationEventForWorker(claimedId);
      } catch (error) {
        console.error("Instagram direct message processing failed:", error);
        if (claimedId) {
          try { await failAutomationEvent(claimedId, error instanceof Error ? error.message : "Instagram event failed.", { retryable: true }); }
          catch (statusError) { console.error("Could not mark Instagram event retryable:", statusError); }
        }
        retryNeeded = true;
      }
    }
  }

  return retryNeeded
    ? NextResponse.json({ received: true, retry: true }, { status: 503 })
    : NextResponse.json({ received: true });
}
