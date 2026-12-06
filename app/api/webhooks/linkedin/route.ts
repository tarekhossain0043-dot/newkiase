import { NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "node:crypto";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { claimAutomationEvent, completeAutomationEvent, failAutomationEvent, ingestAutomationEvent } from "@/lib/ai-automation/events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function challengeResponse(challengeCode: string, clientSecret: string) {
  return createHmac("sha256", clientSecret).update(challengeCode).digest("hex");
}

function verifySignature(rawBody: string, signature: string | null, clientSecret: string) {
  if (!signature || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", clientSecret).update("hmacsha256=" + rawBody).digest("hex");
  const actual = Buffer.from(signature.toLowerCase());
  const digest = Buffer.from(expected);
  return actual.length === digest.length && timingSafeEqual(actual, digest);
}

export async function GET(request: Request) {
  const challengeCode = new URL(request.url).searchParams.get("challengeCode");
  const clientSecret = process.env.LINKEDIN_CLIENT_SECRET;
  if (!challengeCode || !clientSecret) {
    return NextResponse.json({ error: "LinkedIn webhook challenge is not configured." }, { status: 403 });
  }
  return NextResponse.json({
    challengeCode,
    challengeResponse: challengeResponse(challengeCode, clientSecret),
  });
}

export async function POST(request: Request) {
  if (process.env.AI_AUTOMATION_LINKEDIN_ENABLED !== "true") {
    return NextResponse.json({ received: true, ignored: true });
  }
  const clientSecret = process.env.LINKEDIN_CLIENT_SECRET;
  if (!clientSecret || !process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json({ error: "LinkedIn webhook integration is not configured." }, { status: 503 });
  }

  const rawBody = await request.text();
  if (!verifySignature(rawBody, request.headers.get("x-li-signature"), clientSecret)) {
    return NextResponse.json({ error: "Invalid LinkedIn webhook signature." }, { status: 401 });
  }

  let payload: any;
  try { payload = JSON.parse(rawBody); }
  catch { return NextResponse.json({ error: "Invalid JSON." }, { status: 400 }); }
  if (payload.type !== "ORGANIZATION_SOCIAL_ACTION_NOTIFICATIONS" || !Array.isArray(payload.notifications)) {
    return NextResponse.json({ received: true });
  }

  let retryNeeded = false;
  for (const notification of payload.notifications) {
    const action = String(notification.action || "");
    if (action !== "COMMENT") continue;
    const notificationId = String(notification.notificationId || "").trim();
    if (!notificationId) continue;

    const comment = notification.decoratedGeneratedActivity?.comment || {};
    const commentUrn = String(comment.entity || notification.generatedActivity || notificationId);
    const actorUrn = String(comment.owner || notification.subscriber || "unknown");
    const text = typeof comment.text === "string" ? comment.text.slice(0, 4000) : "New LinkedIn organization comment (comment details not included in webhook).";
    const modifiedAt = Number(notification.lastModifiedAt);
    const timestamp = Number.isFinite(modifiedAt) && modifiedAt > 0
      ? new Date(modifiedAt).toISOString()
      : new Date().toISOString();
    const eventId = `${notificationId}:${String(notification.subscriber || "organization")}`;

    let claimedId: string | null = null;
    try {
      const stored = await ingestAutomationEvent({
        provider: "linkedin",
        eventId,
        eventType: "organization.comment",
        signatureVerified: true,
        payload: {
          notification_id: notificationId,
          action,
          organization_urn: String(notification.organizationalEntity || "").slice(0, 256),
          comment_urn: commentUrn.slice(0, 512),
          actor_urn: actorUrn.slice(0, 256),
          source_post_urn: String(notification.sourcePost || "").slice(0, 512),
          text,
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
          channel: "linkedin_comments",
          external_conversation_id: commentUrn,
          external_customer_id: actorUrn,
          last_message_at: timestamp,
          updated_at: new Date().toISOString(),
          metadata: { organization_urn: String(notification.organizationalEntity || ""), source_post_urn: String(notification.sourcePost || "") },
        }, { onConflict: "channel,external_conversation_id" })
        .select("id")
        .single();
      if (conversationError || !conversation) throw conversationError || new Error("Could not save LinkedIn comment conversation.");

      const { error: messageError } = await db.from("ai_automation_messages").insert({
        conversation_id: conversation.id,
        provider_message_id: null,
        direction: "inbound",
        sender_type: "customer",
        content: text,
        content_type: "text",
        delivery_status: "received",
        language: "unknown",
        provider_timestamp: timestamp,
        metadata: { notification_id: notificationId, comment_urn: commentUrn, action },
      });
      if (messageError) throw messageError;
      await completeAutomationEvent(claimedId, "processed");
    } catch (error) {
      console.error("LinkedIn organization comment notification failed:", error);
      if (claimedId) {
        try { await failAutomationEvent(claimedId, error instanceof Error ? error.message : "LinkedIn notification failed.", { retryable: true }); }
        catch (statusError) { console.error("Could not mark LinkedIn notification retryable:", statusError); }
      }
      retryNeeded = true;
    }
  }

  return retryNeeded
    ? NextResponse.json({ received: true, retry: true }, { status: 503 })
    : NextResponse.json({ received: true });
}
