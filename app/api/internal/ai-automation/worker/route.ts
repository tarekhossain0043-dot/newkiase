import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { claimAutomationEvent, completeAutomationEvent, failAutomationEvent } from "@/lib/ai-automation/events";
import { sendInstagramCustomerReply, sendWhatsAppCustomerReply } from "@/lib/ai-automation/outbound";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorized(request: Request) {
  const secret = process.env.AI_AUTOMATION_WORKER_SECRET;
  const supplied = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || "";
  if (!secret || !supplied) return false;
  const a = Buffer.from(secret);
  const b = Buffer.from(supplied);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function runWorker(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!process.env.OPENAI_API_KEY) return NextResponse.json({ error: "AI provider is not configured." }, { status: 503 });

  let limit = 10;
  if (request.method === "POST") {
    try {
      const body = await request.json();
      if (body.limit !== undefined) limit = Math.min(20, Math.max(1, Number.parseInt(String(body.limit), 10) || 10));
    } catch {
      return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
    }
  }

  const db = createSupabaseServiceClient();
  const { data: pending, error } = await db.from("ai_automation_events")
    .select("id,provider,event_id,event_type,payload,processing_status")
    .in("processing_status", ["received", "retry"])
    .in("event_type", ["message.received", "direct_message.received"])
    .order("received_at", { ascending: true })
    .limit(limit);
  if (error) {
    console.error("AI automation worker queue query failed:", error);
    return NextResponse.json({ error: "Could not read automation queue." }, { status: 500 });
  }

  let processed = 0;
  let skipped = 0;
  let failed = 0;

  for (const candidate of pending || []) {
    const channelEnabled = candidate.provider === "whatsapp"
      ? process.env.AI_AUTOMATION_WHATSAPP_ENABLED === "true"
      : candidate.provider === "meta_instagram"
        ? process.env.AI_AUTOMATION_INSTAGRAM_DM_ENABLED === "true"
        : false;
    // Leave queued events untouched while a channel is disabled. This prevents
    // stale queue items from becoming customer-visible after a flag is turned off.
    if (!channelEnabled) { skipped += 1; continue; }

    let claimedId: string | null = null;
    let providerSendSucceeded = false;
    try {
      const claimed = await claimAutomationEvent(candidate.id);
      if (!claimed) { skipped += 1; continue; }
      claimedId = claimed.id;

      const channel = candidate.provider === "whatsapp"
        ? "whatsapp"
        : candidate.provider === "meta_instagram"
          ? "instagram_dm"
          : null;
      if (!channel) {
        await completeAutomationEvent(claimedId, "ignored");
        skipped += 1;
        continue;
      }

      const payload = candidate.payload as Record<string, unknown>;
      // Media-only events are stored for the inbox but are not sent to the text
      // model until a dedicated media/transcription pipeline is configured.
      if (typeof payload.text !== "string" || !payload.text.trim()) {
        await completeAutomationEvent(claimedId, "ignored");
        skipped += 1;
        continue;
      }
      const externalCustomerId = channel === "whatsapp"
        ? String(payload.from || "")
        : String(payload.sender_id || "");
      if (!externalCustomerId) {
        await completeAutomationEvent(claimedId, "ignored");
        skipped += 1;
        continue;
      }

      const { data: conversation, error: conversationError } = await db
        .from("ai_automation_conversations")
        .select("id,channel,status,ai_enabled,last_message_at")
        .eq("channel", channel)
        .eq("external_conversation_id", externalCustomerId)
        .maybeSingle();
      if (conversationError) throw conversationError;
      if (!conversation || !conversation.ai_enabled || conversation.status === "closed") {
        await completeAutomationEvent(claimedId, "ignored");
        skipped += 1;
        continue;
      }

      const { data: history, error: historyError } = await db
        .from("ai_automation_messages")
        .select("direction,content,content_type")
        .eq("conversation_id", conversation.id)
        .order("created_at", { ascending: false })
        .limit(8);
      if (historyError) throw historyError;
      const messages = (history || [])
        .slice()
        .reverse()
        .filter((message) => typeof message.content === "string" && message.content_type === "text")
        .map((message) => ({
          role: message.direction === "inbound" ? "user" : "assistant",
          content: String(message.content).slice(0, 1000),
        }))
        .filter((message) => message.role === "user" || message.role === "assistant");
      if (!messages.length || messages[messages.length - 1].role !== "user") {
        await completeAutomationEvent(claimedId, "ignored");
        skipped += 1;
        continue;
      }

      const origin = process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin;
      const aiResponse = await fetch(new URL("/api/customer-support/chat", origin), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages }),
        cache: "no-store",
        signal: AbortSignal.timeout(47000),
      });
      const aiResult = await aiResponse.json();
      if (!aiResponse.ok || typeof aiResult.reply !== "string" || !aiResult.reply.trim()) {
        throw new Error(`AI response failed with status ${aiResponse.status}.`);
      }

      if (channel === "whatsapp") {
        await sendWhatsAppCustomerReply(conversation.id, aiResult.reply);
      } else {
        await sendInstagramCustomerReply(conversation.id, aiResult.reply);
      }
      providerSendSucceeded = true;
      await completeAutomationEvent(claimedId, "processed");
      processed += 1;
    } catch (error) {
      console.error("AI automation worker event failed:", candidate.id, error);
      if (claimedId && !providerSendSucceeded) {
        try {
          await failAutomationEvent(
            claimedId,
            error instanceof Error ? error.message : "Unknown worker error.",
            { retryable: true },
          );
        } catch (statusError) {
          console.error("Could not mark worker event retryable:", statusError);
        }
        failed += 1;
      } else if (providerSendSucceeded) {
        // The provider accepted the reply. Do not retry and risk sending twice.
        console.error("Provider accepted AI reply; event completion failed and needs reconciliation:", candidate.id);
        failed += 1;
      }
    }
  }

  return NextResponse.json(
    { processed, skipped, failed, checked: (pending || []).length },
    { headers: { "Cache-Control": "private, no-store, max-age=0" } },
  );
}

export async function POST(request: Request) {
  return runWorker(request);
}

export async function GET(request: Request) {
  return runWorker(request);
}
