"use server";

import { revalidatePath } from "next/cache";

import { uuidSchema, verificationMethodSchema } from "@bugradar/shared";

import { type ActionState, dbErrorMessage, formString } from "@/lib/actions";
import { requireUser } from "@/lib/auth";
import { getLatestVerification, getWebsite } from "@/lib/data";
import { createSupabaseAdminClient, hasAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { runVerificationCheck } from "./checks";

export async function startVerification(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireUser();
  const websiteId = uuidSchema.safeParse(formString(formData, "websiteId"));
  const method = verificationMethodSchema.safeParse(formString(formData, "method"));
  if (!websiteId.success || !method.success)
    return { ok: false, message: "Choose a verification method." };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("create_domain_verification", {
    p_website_id: websiteId.data,
    p_method: method.data,
  });
  if (error) return { ok: false, message: dbErrorMessage(error) };
  revalidatePath(`/app/websites/${websiteId.data}`);
  return { ok: true };
}

export async function checkVerification(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireUser();
  const websiteId = uuidSchema.safeParse(formString(formData, "websiteId"));
  if (!websiteId.success) return { ok: false, message: "Website not found." };
  if (!hasAdminClient()) {
    return {
      ok: false,
      message: "SUPABASE_SECRET_KEY must be set on the server to record verification results.",
    };
  }

  const admin = createSupabaseAdminClient();
  const { data: allowed, error: limitError } = await admin.rpc("consume_rate_limit", {
    p_bucket: "verification_check",
    p_subject: user.id,
    p_window_seconds: 600,
    p_max: 60,
  });
  if (limitError)
    return {
      ok: false,
      message: `The server couldn't use SUPABASE_SECRET_KEY (${limitError.message}). In Vercel, check that it is the sb_secret_ key from Supabase (Project Settings, API Keys) with no extra spaces, then redeploy.`,
    };
  if (allowed !== true)
    return {
      ok: false,
      message: "Too many checks in a short time. Wait a few minutes and try again.",
    };

  // Both reads go through RLS, so they only succeed for the signed-in owner.
  const website = await getWebsite(websiteId.data);
  const verification = await getLatestVerification(websiteId.data);
  if (!website) return { ok: false, message: "Website not found." };
  if (!verification || verification.status !== "pending")
    return { ok: false, message: "Start a verification first." };

  const result = await runVerificationCheck(website, verification.method, verification.token);
  const { data: outcome, error } = await admin.rpc("record_verification_result", {
    p_verification_id: verification.id,
    p_success: result.ok,
    p_error: result.ok ? null : result.error,
  });
  revalidatePath(`/app/websites/${website.id}`);
  if (error) return { ok: false, message: dbErrorMessage(error) };
  if (outcome === "verified")
    return { ok: true, message: "Domain verified. You can start a scan now." };
  if (outcome === "expired")
    return { ok: false, message: "This verification token expired. Start a new verification." };
  return { ok: false, message: result.ok ? "Verification is still pending." : result.error };
}
