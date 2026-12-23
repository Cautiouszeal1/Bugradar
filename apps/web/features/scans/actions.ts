"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { uuidSchema } from "@bugradar/shared";

import { type ActionState, dbErrorMessage, formString } from "@/lib/actions";
import { requireUser } from "@/lib/auth";
import { getFinding } from "@/lib/data";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function startScan(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireUser();
  const websiteId = uuidSchema.safeParse(formString(formData, "websiteId"));
  if (!websiteId.success) return { ok: false, message: "Choose a website to scan." };
  const supabase = await createSupabaseServerClient();
  // enqueue_scan checks ownership, verification, quotas and spacing in the database.
  const { data, error } = await supabase.rpc("enqueue_scan", {
    p_website_id: websiteId.data,
    p_kind: "full",
  });
  if (error || !data) return { ok: false, message: dbErrorMessage(error) };
  revalidatePath("/app");
  redirect(`/app/websites/${websiteId.data}/scans/${data as string}`);
}

export async function cancelScan(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireUser();
  const scanId = uuidSchema.safeParse(formString(formData, "scanId"));
  if (!scanId.success) return { ok: false, message: "Scan not found." };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("cancel_scan", { p_scan_id: scanId.data });
  if (error) return { ok: false, message: dbErrorMessage(error) };
  revalidatePath("/app/scans");
  return {
    ok: true,
    message:
      data === "cancelled"
        ? "Scan cancelled."
        : "Stopping the scan. It finishes the current page first.",
  };
}

export async function verifyFix(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireUser();
  const findingId = uuidSchema.safeParse(formString(formData, "findingId"));
  const websiteId = uuidSchema.safeParse(formString(formData, "websiteId"));
  if (!findingId.success || !websiteId.success) return { ok: false, message: "Finding not found." };
  const supabase = await createSupabaseServerClient();
  // Code findings are re-checked by a new code check of their repository.
  const finding = await getFinding(findingId.data);
  if (finding?.category === "repository") {
    const repositoryId = uuidSchema.safeParse(finding.metadata?.repositoryId);
    if (!repositoryId.success)
      return { ok: false, message: "This finding's repository is no longer connected." };
    const { data, error } = await supabase.rpc("enqueue_repository_scan", {
      p_repository_id: repositoryId.data,
      p_target_finding_id: findingId.data,
    });
    if (error || !data) return { ok: false, message: dbErrorMessage(error) };
    revalidatePath(`/app/issues/${findingId.data}`);
    return {
      ok: true,
      message: "Code check queued. This page updates when it finishes.",
      data: { scanId: data as string },
    };
  }
  const { data, error } = await supabase.rpc("enqueue_scan", {
    p_website_id: websiteId.data,
    p_kind: "verification",
    p_target_finding_id: findingId.data,
  });
  if (error || !data) return { ok: false, message: dbErrorMessage(error) };
  revalidatePath(`/app/issues/${findingId.data}`);
  return {
    ok: true,
    message: "Verification scan queued. This page updates when it finishes.",
    data: { scanId: data as string },
  };
}
