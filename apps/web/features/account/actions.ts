"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod/v4";

import { uuidSchema } from "@bugradar/shared";

import { type ActionState, dbErrorMessage, fieldErrorsFrom, formString } from "@/lib/actions";
import { requireUser } from "@/lib/auth";
import { removeEvidenceUnder } from "@/lib/storage-cleanup";
import { createSupabaseAdminClient, hasAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const PREF_KEYS = ["scan_completed", "scan_failed", "verification_result"] as const;

export async function updateNotificationPrefs(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireUser();
  const prefs = Object.fromEntries(PREF_KEYS.map((key) => [key, formData.get(key) === "on"]));
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("profiles")
    .update({ notification_prefs: prefs })
    .eq("user_id", user.id);
  if (error) return { ok: false, message: dbErrorMessage(error) };
  revalidatePath("/app/notifications");
  return { ok: true, message: "Preferences saved." };
}

export async function markNotificationRead(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireUser();
  const supabase = await createSupabaseServerClient();
  const id = formString(formData, "notificationId");
  let query = supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .is("read_at", null);
  if (id !== "all") {
    const parsed = uuidSchema.safeParse(id);
    if (!parsed.success) return { ok: false, message: "Notification not found." };
    query = query.eq("id", parsed.data);
  }
  const { error } = await query;
  if (error) return { ok: false, message: dbErrorMessage(error) };
  revalidatePath("/app", "layout");
  return { ok: true };
}

const profileSchema = z.object({
  displayName: z.string().trim().max(80, "Use 80 characters or fewer."),
});

export async function updateProfile(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await requireUser();
  const parsed = profileSchema.safeParse({
    displayName: formString(formData, "displayName") ?? "",
  });
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error.issues) };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("profiles")
    .update({ display_name: parsed.data.displayName || null })
    .eq("user_id", user.id);
  if (error) return { ok: false, message: dbErrorMessage(error) };
  revalidatePath("/app/settings");
  return { ok: true, message: "Profile saved." };
}

export async function deleteAccount(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await requireUser();
  if (
    (formString(formData, "confirmEmail") ?? "").trim().toLowerCase() !==
    (user.email ?? "").toLowerCase()
  ) {
    return {
      ok: false,
      fieldErrors: { confirmEmail: "Type your account email exactly to confirm." },
    };
  }
  if (!hasAdminClient())
    return { ok: false, message: "Account deletion needs SUPABASE_SECRET_KEY on the server." };
  const admin = createSupabaseAdminClient();
  // Storage objects first (they don't cascade), then the auth user; every
  // table row is removed by ON DELETE CASCADE.
  await removeEvidenceUnder(user.id).catch(() => undefined);
  const { error } = await admin.auth.admin.deleteUser(user.id);
  if (error)
    return { ok: false, message: "The account couldn't be deleted. Try again or contact support." };
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut().catch(() => undefined);
  redirect("/?account=deleted");
}
