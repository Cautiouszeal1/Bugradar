"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { parseRepositoryInput, REPOSITORY_VERIFICATION, uuidSchema } from "@bugradar/shared";

import { type ActionState, dbErrorMessage, formString } from "@/lib/actions";
import { requireUser } from "@/lib/auth";
import { getRepository } from "@/lib/data";
import { createSupabaseAdminClient, hasAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { checkRepositoryFile } from "./checks";

export async function addRepository(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireUser();
  const websiteId = uuidSchema.safeParse(formString(formData, "websiteId"));
  if (!websiteId.success) return { ok: false, message: "Website not found." };
  const parsed = parseRepositoryInput(formString(formData, "repository") ?? "");
  if (!parsed)
    return {
      ok: false,
      fieldErrors: { repository: "Enter a GitHub repository as owner/name or paste its URL." },
    };
  const supabase = await createSupabaseServerClient();
  // add_repository checks ownership of the website, plan limits and rate limits.
  const { error } = await supabase.rpc("add_repository", {
    p_website_id: websiteId.data,
    p_owner: parsed.owner,
    p_name: parsed.name,
  });
  if (error) return { ok: false, message: dbErrorMessage(error) };
  revalidatePath(`/app/websites/${websiteId.data}`);
  return {
    ok: true,
    message: `Connected ${parsed.owner}/${parsed.name}. Add the ownership file next.`,
  };
}

export async function checkRepositoryOwnership(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireUser();
  const repositoryId = uuidSchema.safeParse(formString(formData, "repositoryId"));
  if (!repositoryId.success) return { ok: false, message: "Repository not found." };
  if (!hasAdminClient())
    return {
      ok: false,
      message: "SUPABASE_SECRET_KEY must be set on the server to record the result.",
    };

  const admin = createSupabaseAdminClient();
  const { data: allowed, error: limitError } = await admin.rpc("consume_rate_limit", {
    p_bucket: "repository_check",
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

  // RLS read: only the repository's owner gets a row (and its token).
  const repo = await getRepository(repositoryId.data);
  if (!repo) return { ok: false, message: "Repository not found." };

  const result = await checkRepositoryFile(repo.owner, repo.name, repo.verification_token);
  const { data: status, error } = await admin.rpc("record_repository_verification", {
    p_repository_id: repo.id,
    p_verified: result.ok,
    p_error: result.ok ? null : result.error,
  });
  revalidatePath(`/app/websites/${repo.website_id}`);
  if (error) return { ok: false, message: dbErrorMessage(error) };
  if (result.ok && status === "verified")
    return {
      ok: true,
      message: `Ownership confirmed. You can delete ${REPOSITORY_VERIFICATION.fileName} now or keep it; run a code check whenever you like.`,
    };
  return { ok: false, message: result.ok ? "The check didn't complete. Try again." : result.error };
}

export async function startCodeCheck(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireUser();
  const repositoryId = uuidSchema.safeParse(formString(formData, "repositoryId"));
  if (!repositoryId.success) return { ok: false, message: "Repository not found." };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("enqueue_repository_scan", {
    p_repository_id: repositoryId.data,
  });
  if (error || !data) return { ok: false, message: dbErrorMessage(error) };
  const repo = await getRepository(repositoryId.data);
  revalidatePath("/app/scans");
  redirect(repo ? `/app/websites/${repo.website_id}/scans/${data as string}` : "/app/scans");
}

export async function removeRepository(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireUser();
  const repositoryId = uuidSchema.safeParse(formString(formData, "repositoryId"));
  const websiteId = uuidSchema.safeParse(formString(formData, "websiteId"));
  if (!repositoryId.success || !websiteId.success)
    return { ok: false, message: "Repository not found." };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("remove_repository", { p_repository_id: repositoryId.data });
  if (error) return { ok: false, message: dbErrorMessage(error) };
  revalidatePath(`/app/websites/${websiteId.data}`);
  revalidatePath("/app/issues");
  return { ok: true, message: "Repository removed with its code findings." };
}
