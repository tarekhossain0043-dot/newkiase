import { NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "node:crypto";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { claimAutomationEvent, completeAutomationEvent, failAutomationEvent, ingestAutomationEvent } from "@/lib/ai-automation/events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function verifySignature(rawBody: string, signature: string | null, secret: string) {
  if (!signature?.startsWith("sha256=")) return false;
  const expected = "sha256=" + createHmac("sha256", secret).update(rawBody).digest("hex");
  const actualBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  return actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer);
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const valid = url.searchParams.get("hub.mode") === "subscribe"
    && url.searchParams.get("hub.verify_token") === process.env.META_VERIFY_TOKEN
    && Boolean(process.env.META_VERIFY_TOKEN)
    && Boolean(url.searchParams.get("hub.challenge"));
  return valid
    ? new Response(url.searchParams.get("hub.challenge"), { status: 200, headers: { "Content-Type": "text/plain" } })
    : NextResponse.json({ error: "Webhook verification failed." }, { status: 403 });
}

async function persistComment(args: {
  channel: "facebook_comments" | "instagram_comments";
  commentId: string;
  customerId: string;
  text: string;
  timestamp: string;
}) {
  const db = createSupabaseServiceClient();
  const { data: conversation, error: conversationError } = await db
    .from("ai_automation_conversations")
    .upsert({
      channel: args.channel,
      external_conversation_id: args.commentId,
      external_customer_id: args.customerId,
      last_message_at: args.timestamp,
      updated_at: new Date().toISOString(),
    }, { onConflict: "channel,external_conversation_id" })
    .select("id")
    .single();
  if (conversationError || !conversation) throw conversationError || new Error("Could not save comment conversation.");

  const { error: messageError } = await db.from("ai_automation_messages").insert({
    conversation_id: conversation.id,
    direction: "inbound",
    sender_type: "customer",
    content: args.text.slice(0, 2000),
    content_type: "text",
    delivery_status: "received",
    language: "unknown",
    provider_timestamp: args.timestamp,
    metadata: { source: "meta_comment" },
  });
  if (messageError) throw messageError;
}

export async function POST(request: Request) {
  if (process.env.AI_AUTOMATION_META_COMMENTS_ENABLED !== "true") {
    return NextResponse.json({ received: true, ignored: true });
  }
  const secret = process.env.META_APP_SECRET;
  if (!secret || !process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json({ error: "Meta comments integration is not configured." }, { status: 503 });
  }

  const rawBody = await request.text();
  if (!verifySignature(rawBody, request.headers.get("x-hub-signature-256"), secret)) {
    return NextResponse.json({ error: "Invalid webhook signature." }, { status: 401 });
  }

  let payload: any;
  try { payload = JSON.parse(rawBody); }
  catch { return NextResponse.json({ error: "Invalid JSON." }, { status: 400 }); }

  const isInstagram = payload.object === "instagram";
  if (!isInstagram && payload.object !== "page") return NextResponse.json({ received: true });
  if (!Array.isArray(payload.entry)) return NextResponse.json({ error: "Invalid webhook entries." }, { status: 400 });

  let retryNeeded = false;
  for (const entry of payload.entry) {
    if (!Array.isArray(entry.changes)) continue;
    for (const change of entry.changes) {
      const value = change.value || {};
      const isComment = isInstagram
        ? change.field === "comments"
        : change.field === "feed" && value.item === "comment";
      if (!isComment || (value.verb && value.verb !== "add")) continue;

      const commentId = String(value.comment_id || value.id || "").trim();
      const customerId = String(value.from?.id || value.from_id || "").trim();
      const commentText = String(value.text || value.message || "").trim();
      if (!commentId || !customerId || !commentText) continue;

      const provider = isInstagram ? "meta_instagram" : "meta_facebook";
      const channel = isInstagram ? "instagram_comments" : "facebook_comments";
      const timestampValue = Number(value.created_time || entry.time || 0);
      const timestamp = timestampValue > 0
        ? new Date(timestampValue < 1e12 ? timestampValue * 1000 : timestampValue).toISOString()
        : new Date().toISOString();

      let claimedId: string | null = null;
      try {
        const stored = await ingestAutomationEvent({
          provider,
          eventId: `comment:${commentId}`.slice(0, 512),
          eventType: "comment.created",
          signatureVerified: true,
          payload: {
            comment_id: commentId,
            customer_id: customerId,
            text: commentText.slice(0, 2000),
            media_id: String(value.media?.id || value.media_id || "").slice(0, 128),
            parent_id: String(value.parent_id || "").slice(0, 128),
            timestamp,
          },
        });
        if (stored.duplicate && !["received", "retry"].includes(stored.event.processing_status)) continue;
        const claimed = await claimAutomationEvent(stored.event.id);
        if (!claimed) continue;
        claimedId = claimed.id;

        await persistComment({ channel, commentId, customerId, text: commentText, timestamp });
        await completeAutomationEvent(claimedId, "processed");
      } catch (error) {
        console.error("Meta comment event processing failed:", error);
        if (claimedId) {
          try {
            await failAutomationEvent(claimedId, error instanceof Error ? error.message : "Comment processing failed.", { retryable: true });
          } catch (statusError) {
            console.error("Could not mark Meta comment event retryable:", statusError);
          }
        }
        retryNeeded = true;
      }
    }
  }

  return retryNeeded
    ? NextResponse.json({ received: true, retry: true }, { status: 503 })
    : NextResponse.json({ received: true });
}
