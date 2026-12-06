import { NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "node:crypto";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { recordCustomerConsent } from "@/lib/ai-automation/consent";
import { claimAutomationEvent, completeAutomationEvent, failAutomationEvent, ingestAutomationEvent } from "@/lib/ai-automation/events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function verifySignature(rawBody: string, signature: string | null, secret: string) {
  if (!signature?.startsWith("sha256=")) return false;
  const expected = "sha256=" + createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = process.env.META_VERIFY_TOKEN;
  if (url.searchParams.get("hub.mode") === "subscribe" && token && url.searchParams.get("hub.verify_token") === token && url.searchParams.get("hub.challenge")) {
    return new Response(url.searchParams.get("hub.challenge"), { status: 200, headers: { "Content-Type": "text/plain" } });
  }
  return NextResponse.json({ error: "Meta call webhook verification failed." }, { status: 403 });
}

export async function POST(request: Request) {
  if (process.env.AI_AUTOMATION_MESSENGER_CALLING_ENABLED !== "true") {
    return NextResponse.json({ received: true, ignored: true });
  }
  const secret = process.env.META_APP_SECRET;
  if (!secret) return NextResponse.json({ error: "Meta app secret is not configured." }, { status: 503 });
  const rawBody = await request.text();
  if (!verifySignature(rawBody, request.headers.get("x-hub-signature-256"), secret)) {
    return NextResponse.json({ error: "Invalid webhook signature." }, { status: 401 });
  }

  let payload: any;
  try { payload = JSON.parse(rawBody); }
  catch { return NextResponse.json({ error: "Invalid JSON." }, { status: 400 }); }
  if (payload.object !== "page" || !Array.isArray(payload.entry)) return NextResponse.json({ received: true });

  let retryNeeded = false;
  for (const entry of payload.entry) {
    for (const change of Array.isArray(entry.changes) ? entry.changes : []) {
      if (change.field !== "call_permission_reply") continue;
      const value = change.value || {};
      const reply = value.call_permission_reply || {};
      const psid = String(value.sender?.id || reply.sender?.id || "").trim();
      const response = String(reply.response || value.response || "").toUpperCase();
      if (!psid || !["ACCEPTED", "REJECTED", "DECLINED"].includes(response)) continue;
      const expiry = Number(reply.expiration_timestamp || value.expiration_timestamp || 0);
      const timestamp = Number(value.timestamp || entry.time || 0);
      const eventId = `messenger-call-permission:${psid}:${response}:${expiry || timestamp}`;
      let claimedId: string | null = null;
      try {
        const stored = await ingestAutomationEvent({
          provider: "meta_facebook",
          eventId,
          eventType: "call_permission.reply",
          signatureVerified: true,
          payload: { psid, response, expiration_timestamp: expiry || null },
        });
        if (stored.duplicate && !["received", "retry"].includes(stored.event.processing_status)) continue;
        const claimed = await claimAutomationEvent(stored.event.id);
        if (!claimed) continue;
        claimedId = claimed.id;

        await recordCustomerConsent({
          phone: psid,
          externalCustomerId: psid,
          channel: "facebook_messenger",
          purpose: "messenger_call_permission",
          status: response === "ACCEPTED" ? "granted" : "denied",
          source: "messenger_call_permission_webhook",
          evidence: { response, expiration_timestamp: expiry || null },
        });
        await completeAutomationEvent(claimedId, "processed");
      } catch (error) {
        console.error("Messenger call permission webhook failed:", error);
        if (claimedId) {
          try { await failAutomationEvent(claimedId, error instanceof Error ? error.message : "Messenger call permission update failed.", { retryable: true }); }
          catch (statusError) { console.error("Could not mark call permission event retryable:", statusError); }
        }
        retryNeeded = true;
      }
    }
  }

  return retryNeeded
    ? NextResponse.json({ received: true, retry: true }, { status: 503 })
    : NextResponse.json({ received: true });
}
