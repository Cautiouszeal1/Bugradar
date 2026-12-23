"use server";

import { revalidatePath } from "next/cache";

import { commentSchema, findingStatusUpdateSchema, uuidSchema } from "@bugradar/shared";

import { type ActionState, dbErrorMessage, fieldErrorsFrom, formString } from "@/lib/actions";
import { requireUser } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function setFindingStatus(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireUser();
  const parsed = findingStatusUpdateSchema.safeParse({
    findingId: formString(formData, "findingId"),
    status: formString(formData, "status"),
    note: formString(formData, "note") || undefined,
  });
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error.issues) };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("set_finding_status", {
    p_finding_id: parsed.data.findingId,
    p_status: parsed.data.status,
    p_note: parsed.data.note ?? null,
  });
  if (error) return { ok: false, message: dbErrorMessage(error) };
  revalidatePath(`/app/issues/${parsed.data.findingId}`);
  revalidatePath("/app/issues");
  return { ok: true, message: "Status updated." };
}

export async function addComment(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await requireUser();
  const parsed = commentSchema.safeParse({
    findingId: formString(formData, "findingId"),
    body: formString(formData, "body") ?? "",
  });
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error.issues) };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("issue_comments")
    .insert({ user_id: user.id, finding_id: parsed.data.findingId, body: parsed.data.body });
  if (error) return { ok: false, message: dbErrorMessage(error) };
  revalidatePath(`/app/issues/${parsed.data.findingId}`);
  return { ok: true };
}

export async function deleteComment(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireUser();
  const commentId = uuidSchema.safeParse(formString(formData, "commentId"));
  const findingId = uuidSchema.safeParse(formString(formData, "findingId"));
  if (!commentId.success || !findingId.success) return { ok: false, message: "Comment not found." };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.from("issue_comments").delete().eq("id", commentId.data);
  if (error) return { ok: false, message: dbErrorMessage(error) };
  revalidatePath(`/app/issues/${findingId.data}`);
  return { ok: true };
}
