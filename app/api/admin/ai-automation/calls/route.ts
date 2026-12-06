import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/supabase/admin";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requireAdmin();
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
