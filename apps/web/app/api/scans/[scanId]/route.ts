import { NextResponse } from "next/server";

import { uuidSchema } from "@bugradar/shared";

import { getUser } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

/** Scan status for live progress polling. RLS limits it to the owner. */
export async function GET(_request: Request, { params }: { params: Promise<{ scanId: string }> }) {
  const user = await getUser();
  if (!user)
    return json({ error: { code: "UNAUTHENTICATED", message: "Sign in to continue." } }, 401);
  const { scanId } = await params;
  if (!uuidSchema.safeParse(scanId).success)
    return json({ error: { code: "VALIDATION_ERROR", message: "Invalid scan ID." } }, 400);
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("scans")
    .select("status, kind, progress, config")
    .eq("id", scanId)
    .maybeSingle();
  if (!data) return json({ error: { code: "NOT_FOUND", message: "Scan not found." } }, 404);
  const config = (data.config ?? {}) as { maxPages?: number };
  return json({
    status: data.status,
    kind: data.kind,
    progress: data.progress ?? {},
    maxPages: config.maxPages ?? 25,
  });
}
