import "server-only";

import { createSupabaseServerClient } from "@/lib/supabase/server";

/** API-safe admin guard. Unlike requireAdmin(), this returns null instead of redirecting. */
export async function getAdminApiUser() {
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return null;

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();
  if (profileError || profile?.role !== "admin") return null;
  return user;
}
