"use server";

import { revalidatePath } from "next/cache";

import { uuidSchema } from "@bugradar/shared";

import { type ActionState, dbErrorMessage, formString } from "@/lib/actions";
import { requireUser } from "@/lib/auth";
import { getWebsite, listRepositories } from "@/lib/data";
import { createSupabaseAdminClient, hasAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { discoverAllContacts } from "./discover";

export interface DiscoveryState extends ActionState {
  notes?: string[];
}

export async function discoverContactsAction(
  _prev: DiscoveryState,
  formData: FormData,
): Promise<DiscoveryState> {
  const user = await requireUser();
  const websiteId = uuidSchema.safeParse(formString(formData, "websiteId"));
  if (!websiteId.success) return { ok: false, message: "Choose a website." };
  if (!hasAdminClient())
    return {
      ok: false,
      message: "SUPABASE_SECRET_KEY must be set on the server to save discovered contacts.",
    };

  // RLS read: only succeeds for the website's owner.
  const website = await getWebsite(websiteId.data);
  if (!website) return { ok: false, message: "Website not found." };

  const admin = createSupabaseAdminClient();
  const [{ data: userOk }, { data: siteOk }] = await Promise.all([
    admin.rpc("consume_rate_limit", {
      p_bucket: "contact_discovery",
      p_subject: user.id,
      p_window_seconds: 3600,
      p_max: 10,
    }),
    admin.rpc("consume_rate_limit", {
      p_bucket: "contact_discovery_site",
      p_subject: website.hostname,
      p_window_seconds: 3600,
      p_max: 5,
    }),
  ]);
  if (userOk !== true || siteOk !== true)
    return {
      ok: false,
      message: "Contact discovery is limited to a few runs an hour. Try again later.",
    };

  const repositories = (await listRepositories(website.id)).filter(
    (r) => r.verification_status === "verified",
  );
  const result = await discoverAllContacts(website, repositories);
  if (result.contacts.length > 0) {
    const rows = result.contacts.map((c) => ({
      user_id: user.id,
      website_id: website.id,
      contact_type: c.contactType,
      value: c.value.slice(0, 2048),
      value_kind: c.valueKind,
      source_url: c.sourceUrl.slice(0, 2048),
      verification_state: c.verificationState,
      intended_for_security: c.intendedForSecurity,
      details: c.details,
      discovered_at: new Date().toISOString(),
    }));
    const { error } = await admin
      .from("developer_contacts")
      .upsert(rows, { onConflict: "website_id,contact_type,value" });
    if (error) return { ok: false, message: dbErrorMessage(error), notes: result.notes };
  }
  await admin.rpc("write_audit_log", {
    p_user_id: user.id,
    p_action: "contacts.discover",
    p_target_type: "website",
    p_target_id: website.id,
    p_metadata: { found: result.contacts.length },
  });
  revalidatePath("/app/contacts");
  return {
    ok: true,
    message:
      result.contacts.length > 0
        ? `Found ${result.contacts.length} published contact${result.contacts.length === 1 ? "" : "s"}.`
        : "No published contacts were found.",
    notes: result.notes,
  };
}

export async function deleteContact(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireUser();
  const contactId = uuidSchema.safeParse(formString(formData, "contactId"));
  if (!contactId.success) return { ok: false, message: "Contact not found." };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.from("developer_contacts").delete().eq("id", contactId.data);
  if (error) return { ok: false, message: dbErrorMessage(error) };
  revalidatePath("/app/contacts");
  return { ok: true };
}
