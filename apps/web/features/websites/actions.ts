"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import {
  checkPublicHostname,
  isLoopbackHostname,
  parseWebsiteInput,
  uuidSchema,
  websiteCreateSchema,
  websiteSettingsSchema,
} from "@bugradar/shared";

import { type ActionState, dbErrorMessage, fieldErrorsFrom, formString } from "@/lib/actions";
import { requireUser } from "@/lib/auth";
import { devLoopbackAllowed } from "@/lib/env";
import { removeEvidenceUnder } from "@/lib/storage-cleanup";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function createWebsite(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await requireUser();
  const parsed = websiteCreateSchema.safeParse({
    url: formString(formData, "url") ?? "",
    name: formString(formData, "name") || undefined,
  });
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error.issues) };

  const site = parseWebsiteInput(parsed.data.url);
  if (!site.ok) return { ok: false, fieldErrors: { url: site.message } };
  const loopback = isLoopbackHostname(site.hostname);
  if (loopback) {
    if (!devLoopbackAllowed())
      return {
        ok: false,
        fieldErrors: { url: "Local addresses can't be scanned. Enter a public domain." },
      };
  } else {
    const hostCheck = checkPublicHostname(site.hostname);
    if (!hostCheck.ok) return { ok: false, fieldErrors: { url: hostCheck.message } };
    if (site.port !== null)
      return {
        ok: false,
        fieldErrors: { url: "Only websites on the standard ports (80 and 443) can be scanned." },
      };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("websites")
    .insert({
      user_id: user.id,
      name: parsed.data.name || site.hostname,
      origin: site.origin,
      hostname: site.hostname,
    })
    .select("id")
    .single();
  if (error || !data) {
    return {
      ok: false,
      message:
        error?.code === "23505" ? "You've already added this website." : dbErrorMessage(error),
    };
  }
  revalidatePath("/app/websites");
  redirect(`/app/websites/${data.id as string}`);
}

export async function updateWebsiteSettings(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireUser();
  const parsed = websiteSettingsSchema.safeParse({
    websiteId: formString(formData, "websiteId"),
    name: formString(formData, "name") ?? "",
    respectRobots: formString(formData, "respectRobots") === "on",
    maxPages: formString(formData, "maxPages") ?? "25",
  });
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error.issues) };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("websites")
    .update({
      name: parsed.data.name,
      respect_robots: parsed.data.respectRobots,
      max_pages: parsed.data.maxPages,
    })
    .eq("id", parsed.data.websiteId);
  if (error) return { ok: false, message: dbErrorMessage(error) };
  revalidatePath(`/app/websites/${parsed.data.websiteId}`);
  return { ok: true, message: "Settings saved. They apply to the next scan." };
}

export async function deleteWebsite(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await requireUser();
  const id = uuidSchema.safeParse(formString(formData, "websiteId"));
  if (!id.success) return { ok: false, message: "Website not found." };
  const supabase = await createSupabaseServerClient();
  const { data: site } = await supabase
    .from("websites")
    .select("id")
    .eq("id", id.data)
    .maybeSingle();
  if (!site) return { ok: false, message: "Website not found." };
  await removeEvidenceUnder(`${user.id}/${id.data}`).catch(() => undefined);
  const { error } = await supabase.from("websites").delete().eq("id", id.data);
  if (error) return { ok: false, message: dbErrorMessage(error) };
  revalidatePath("/app/websites");
  redirect("/app/websites");
}
