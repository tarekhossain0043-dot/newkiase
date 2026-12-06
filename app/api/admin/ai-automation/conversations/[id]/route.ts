import { NextResponse } from "next/server";
import { getAdminApiUser } from "@/lib/supabase/admin-api";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const user = await getAdminApiUser();
    if (!user) return NextResponse.json({ error: "Admin authentication required." }, { status: 401 });
    const { id } = await context.params;
    if (!UUID_PATTERN.test(id)) return NextResponse.json({ error: "Invalid conversation ID." }, { status: 400 });

    const body = await request.json();
    const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (typeof body.ai_enabled === "boolean") updates.ai_enabled = body.ai_enabled;
    if (typeof body.status === "string") {
      if (!["open", "pending", "closed"].includes(body.status)) {
        return NextResponse.json({ error: "Invalid conversation status." }, { status: 400 });
      }
      updates.status = body.status;
    }
    if (body.assigned_to_me === true) updates.assigned_admin_id = user.id;
    if (body.assigned_to_me === false) updates.assigned_admin_id = null;
    if (Object.keys(updates).length === 1) {
      return NextResponse.json({ error: "No supported conversation update supplied." }, { status: 400 });
    }

    const db = createSupabaseServiceClient();
    const { data: before, error: readError } = await db.from("ai_automation_conversations")
      .select("id,channel,status,ai_enabled,assigned_admin_id")
      .eq("id", id).maybeSingle();
    if (readError) throw readError;
    if (!before) return NextResponse.json({ error: "Conversation not found." }, { status: 404 });

    const { data, error } = await db.from("ai_automation_conversations")
      .update(updates)
      .eq("id", id)
      .select("id,channel,external_conversation_id,customer_name,status,ai_enabled,assigned_admin_id,updated_at")
      .single();
    if (error) throw error;

    const { error: auditError } = await db.from("ai_automation_audit_logs").insert({
      actor_type: "admin",
      actor_id: user.id,
      action: "conversation.updated",
      entity_type: "conversation",
      entity_id: id,
      before_state: before,
      after_state: {
        status: data.status,
        ai_enabled: data.ai_enabled,
        assigned_admin_id: data.assigned_admin_id,
      },
    });
    if (auditError) console.error("Conversation updated but audit insert failed:", auditError);

    return NextResponse.json({ conversation: data }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("AI automation conversation update failed:", error);
    return NextResponse.json({ error: "Could not update conversation." }, { status: 500 });
  }
}
