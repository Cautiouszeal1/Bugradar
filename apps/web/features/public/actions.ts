"use server";

import { createHash } from "node:crypto";

import { headers } from "next/headers";

import { abuseReportSchema } from "@bugradar/shared";

import { type ActionState, fieldErrorsFrom, formString } from "@/lib/actions";
import { getSupabaseSecretKey } from "@/lib/env";
import { createSupabaseAdminClient, hasAdminClient } from "@/lib/supabase/admin";

/** Public abuse report. Stored for review; rate-limited per hashed IP. */
export async function submitAbuseReport(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = abuseReportSchema.safeParse({
    email: formString(formData, "email")?.trim() ?? "",
    targetUrl: formString(formData, "targetUrl"),
    description: formString(formData, "description") ?? "",
  });
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error.issues) };
  if (!hasAdminClient()) {
    return {
      ok: false,
      message:
        "Abuse reports can't be received on this deployment yet. Please contact the operator directly.",
    };
  }

  const headerList = await headers();
  const ip = (headerList.get("x-forwarded-for") ?? headerList.get("x-real-ip") ?? "unknown")
    .split(",")[0]!
    .trim();
  const ipHash = createHash("sha256").update(`${ip}:${getSupabaseSecretKey()}`).digest("hex");

  const admin = createSupabaseAdminClient();
  const { data: allowed } = await admin.rpc("consume_rate_limit", {
    p_bucket: "abuse_report",
    p_subject: ipHash,
    p_window_seconds: 3600,
    p_max: 5,
  });
  if (allowed !== true)
    return { ok: false, message: "Too many reports from your network. Try again in an hour." };

  const { error } = await admin.from("abuse_reports").insert({
    reporter_email: parsed.data.email || null,
    target_url: parsed.data.targetUrl || null,
    description: parsed.data.description,
    ip_hash: ipHash,
  });
  if (error) return { ok: false, message: "Your report couldn't be saved. Try again." };
  return { ok: true, message: "Thanks. Your report was received and will be reviewed." };
}
