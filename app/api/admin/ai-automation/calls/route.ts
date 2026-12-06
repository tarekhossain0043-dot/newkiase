import { NextResponse } from "next/server";
import { getAdminApiUser } from "@/lib/supabase/admin-api";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const admin = await getAdminApiUser();
    if (!admin) return NextResponse.json({ error: "Admin authentication required." }, { status: 401 });
    const url = new URL(request.url);
    const limit = Math.min(100, Math.max(1, Number.parseInt(url.searchParams.get("limit") || "30", 10) || 30));
    const db = createSupabaseServiceClient();
    const { data, error } = await db.from("ai_automation_call_logs")
      .select("id,order_id,customer_phone,channel,provider,call_status,outcome,language,attempt_number,started_at,ended_at,created_at,consent_id,ai_disclosure_played_at")
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) throw error;
    return NextResponse.json({ calls: data || [] }, { headers: { "Cache-Control": "private, no-store, max-age=0" } });
  } catch (error) {
    console.error("AI automation call logs fetch failed:", error);
    return NextResponse.json({ error: "Could not load call logs." }, { status: 500 });
  }
}


export async function PATCH(request: Request) {
  try {
    const user = await getAdminApiUser();
    if (!user) return NextResponse.json({ error: "Admin authentication required." }, { status: 401 });
    const body = await request.json();
    const callId = typeof body.call_id === "string" ? body.call_id : "";
    if (!/^[0-9a-f-]{36}$/i.test(callId) || body.action !== "cancel") {
      return NextResponse.json({ error: "A valid call_id and cancel action are required." }, { status: 400 });
    }

    const db = createSupabaseServiceClient();
    const { data: call, error: readError } = await db.from("ai_automation_call_logs")
      .select("id,call_status,provider,order_id,customer_phone")
      .eq("id", callId).maybeSingle();
    if (readError) throw readError;
    if (!call) return NextResponse.json({ error: "Call task not found." }, { status: 404 });
    if (call.call_status !== "queued") {
      return NextResponse.json({ error: "Only queued calls can be cancelled. Active calls require provider-side hangup controls." }, { status: 409 });
    }

    const { data, error } = await db.from("ai_automation_call_logs")
      .update({
        call_status: "cancelled",
        outcome: "needs_human",
        ended_at: new Date().toISOString(),
        metadata: { cancelled_by_admin: user.id, cancellation_reason: "Admin cancelled before initiation." },
      })
      .eq("id", callId).eq("call_status", "queued")
      .select("id,call_status,outcome,ended_at")
      .maybeSingle();
    if (error) throw error;
    if (!data) return NextResponse.json({ error: "Call task changed before it could be cancelled." }, { status: 409 });

    const { error: auditError } = await db.from("ai_automation_audit_logs").insert({
      actor_type: "admin",
      actor_id: user.id,
      action: "verification_call.cancelled",
      entity_type: "call",
      entity_id: callId,
      reason: "Admin cancelled queued verification call.",
      before_state: { call_status: call.call_status },
      after_state: { call_status: data.call_status, outcome: data.outcome },
    });
    if (auditError) console.error("Call cancelled but audit insert failed:", auditError);

    return NextResponse.json({ call: data });
  } catch (error) {
    console.error("AI verification call cancellation failed:", error);
    return NextResponse.json({ error: "Could not cancel queued call." }, { status: 500 });
  }
}
