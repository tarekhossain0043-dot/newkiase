import { NextResponse } from "next/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { verifyTwilioWebhookSignature } from "@/lib/ai-automation/voice/twilio-signature";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const statusMap: Record<string, string> = {
  queued: "queued", initiated: "initiated", ringing: "ringing",
  "in-progress": "answered", completed: "completed", busy: "busy",
  "no-answer": "no_answer", failed: "failed", canceled: "cancelled",
};

export async function POST(request: Request) {
  const form = await request.formData();
  const params = Object.fromEntries([...form.entries()].map(([key, value]) => [key, String(value)]));
  if (!verifyTwilioWebhookSignature(request, params)) return NextResponse.json({ error: "Invalid Twilio signature." }, { status: 401 });

  const callLogId = new URL(request.url).searchParams.get("callLogId") || "";
  const callSid = params.CallSid || "";
  const mapped = statusMap[params.CallStatus || ""];
  if (!callLogId || !callSid || !mapped) return NextResponse.json({ received: true });

  const db = createSupabaseServiceClient();
  const { data: call, error: readError } = await db.from("ai_automation_call_logs")
    .select("id,provider_call_id,call_status,outcome")
    .eq("id", callLogId).eq("provider", "twilio").maybeSingle();
  if (readError || !call || (call.provider_call_id && call.provider_call_id !== callSid)) {
    return NextResponse.json({ error: "Call record not found." }, { status: 404 });
  }

  const update: Record<string, unknown> = { call_status: mapped };
  if (!call.provider_call_id) update.provider_call_id = callSid;
  if (mapped === "answered") update.ai_disclosure_played_at = new Date().toISOString();
  if (["completed", "busy", "no_answer", "failed", "cancelled"].includes(mapped)) {
    update.ended_at = new Date().toISOString();
    if (!call.outcome && mapped !== "completed") update.outcome = "unreachable";
  }
  const { error } = await db.from("ai_automation_call_logs").update(update).eq("id", callLogId);
  if (error) return NextResponse.json({ error: "Could not update call status." }, { status: 500 });
  return NextResponse.json({ received: true });
}
