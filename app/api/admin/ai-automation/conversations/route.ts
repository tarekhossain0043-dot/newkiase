import { NextResponse } from "next/server";
import { getAdminApiUser } from "@/lib/supabase/admin-api";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const dynamic = "force-dynamic";

const allowedChannels = [
  "website", "facebook_messenger", "facebook_comments", "instagram_dm",
  "instagram_comments", "whatsapp", "linkedin_messages", "linkedin_comments", "phone",
];

export async function GET(request: Request) {
  try {
    const admin = await getAdminApiUser();
    if (!admin) return NextResponse.json({ error: "Admin authentication required." }, { status: 401 });
    const url = new URL(request.url);
    const channel = url.searchParams.get("channel");
    const status = url.searchParams.get("status");
    const page = Math.max(1, Number.parseInt(url.searchParams.get("page") || "1", 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(url.searchParams.get("limit") || "30", 10) || 30));

    if (channel && !allowedChannels.includes(channel)) {
      return NextResponse.json({ error: "Invalid channel filter." }, { status: 400 });
    }
    if (status && !["open", "pending", "closed"].includes(status)) {
      return NextResponse.json({ error: "Invalid status filter." }, { status: 400 });
    }

    const db = createSupabaseServiceClient();
    let query = db.from("ai_automation_conversations")
      .select("id,channel,external_conversation_id,external_customer_id,customer_name,customer_phone,language,status,ai_enabled,assigned_admin_id,last_message_at,created_at,updated_at", { count: "exact" })
      .order("updated_at", { ascending: false })
      .range((page - 1) * limit, page * limit - 1);
    if (channel) query = query.eq("channel", channel);
    if (status) query = query.eq("status", status);

    const { data, error, count } = await query;
    if (error) throw error;
    return NextResponse.json(
      { conversations: data || [], page, limit, total: count || 0 },
      { headers: { "Cache-Control": "private, no-store, max-age=0" } },
    );
  } catch (error) {
    console.error("AI automation conversations fetch failed:", error);
    return NextResponse.json({ error: "Could not load automation conversations." }, { status: 500 });
  }
}
