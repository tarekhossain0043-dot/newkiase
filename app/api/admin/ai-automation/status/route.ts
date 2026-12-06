import { NextResponse } from "next/server";
import { getAdminApiUser } from "@/lib/supabase/admin-api";
import { getAiAutomationEnvironmentStatus } from "@/lib/ai-automation/config";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const admin = await getAdminApiUser();
    if (!admin) return NextResponse.json({ error: "Admin authentication required." }, { status: 401 });
    const status = getAiAutomationEnvironmentStatus();
    return NextResponse.json(
      { status },
      { headers: { "Cache-Control": "private, no-store, max-age=0" } },
    );
  } catch {
    return NextResponse.json({ error: "Unable to read AI automation status." }, { status: 500 });
  }
}
