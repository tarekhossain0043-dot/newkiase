import { NextResponse } from "next/server";
import { getAdminApiUser } from "@/lib/supabase/admin-api";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(request: Request, context: RouteContext) {
  try {
    const admin = await getAdminApiUser();
    if (!admin) return NextResponse.json({ error: "Admin authentication required." }, { status: 401 });
    const { id } = await context.params;
    if (!UUID_PATTERN.test(id)) return NextResponse.json({ error: "Invalid conversation ID." }, { status: 400 });

    const url = new URL(request.url);
    const page = Math.max(1, Number.parseInt(url.searchParams.get("page") || "1", 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(url.searchParams.get("limit") || "50", 10) || 50));
    const db = createSupabaseServiceClient();

    const { data: conversation, error: conversationError } = await db
      .from("ai_automation_conversations").select("id").eq("id", id).maybeSingle();
    if (conversationError) throw conversationError;
    if (!conversation) return NextResponse.json({ error: "Conversation not found." }, { status: 404 });

    const { data, error, count } = await db.from("ai_automation_messages")
      .select("id,provider_message_id,direction,sender_type,content,content_type,delivery_status,language,provider_timestamp,created_at", { count: "exact" })
      .eq("conversation_id", id)
      .order("created_at", { ascending: true })
      .range((page - 1) * limit, page * limit - 1);
    if (error) throw error;

    return NextResponse.json(
      { messages: data || [], page, limit, total: count || 0 },
      { headers: { "Cache-Control": "private, no-store, max-age=0" } },
    );
  } catch (error) {
    console.error("AI automation messages fetch failed:", error);
    return NextResponse.json({ error: "Could not load conversation messages." }, { status: 500 });
  }
}
