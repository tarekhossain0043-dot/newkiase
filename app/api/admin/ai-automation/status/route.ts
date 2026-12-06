import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/supabase/admin";
import { getAiAutomationEnvironmentStatus } from "@/lib/ai-automation/config";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAdmin();
    const status = getAiAutomationEnvironmentStatus();
    return NextResponse.json(
      { status },
      { headers: { "Cache-Control": "private, no-store, max-age=0" } },
    );
  } catch {
    return NextResponse.json({ error: "Unable to read AI automation status." }, { status: 500 });
  }
}
