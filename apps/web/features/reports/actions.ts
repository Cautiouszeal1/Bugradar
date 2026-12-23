"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import {
  canApproveDisclosure,
  DELIVERY_STATUSES,
  disclosureDraft,
  disclosureDraftSchema,
  disclosureUpdateSchema,
  exportReportSchema,
  uuidSchema,
} from "@bugradar/shared";

import { type ActionState, dbErrorMessage, fieldErrorsFrom, formString } from "@/lib/actions";
import { requireUser } from "@/lib/auth";
import { getProfile, getReport, getWebsite } from "@/lib/data";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { loadReportFindings, selectFindingsForExport } from "./report-data";

export async function createExportReport(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireUser();
  const parsed = exportReportSchema.safeParse({
    websiteId: formString(formData, "websiteId"),
    scanId: formString(formData, "scanId") || undefined,
    title: formString(formData, "title") ?? "",
    includeResolved: formData.get("includeResolved") === "on",
  });
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error.issues) };
  const website = await getWebsite(parsed.data.websiteId);
  if (!website) return { ok: false, fieldErrors: { websiteId: "Choose one of your websites." } };

  const supabase = await createSupabaseServerClient();
  if (parsed.data.scanId) {
    const { data: scan } = await supabase
      .from("scans")
      .select("website_id")
      .eq("id", parsed.data.scanId)
      .maybeSingle();
    if (!scan || scan.website_id !== website.id)
      return { ok: false, fieldErrors: { scanId: "That scan belongs to a different website." } };
  }
  const { ids, truncated } = await selectFindingsForExport(parsed.data);
  const { data, error } = await supabase
    .from("reports")
    .insert({
      user_id: user.id,
      website_id: website.id,
      scan_id: parsed.data.scanId ?? null,
      kind: "export",
      title: parsed.data.title,
      finding_ids: ids,
      include_resolved: parsed.data.includeResolved,
    })
    .select("id")
    .single();
  if (error || !data) return { ok: false, message: dbErrorMessage(error) };
  revalidatePath("/app/reports");
  redirect(`/app/reports/${data.id}${truncated ? "?truncated=1" : ""}`);
}

export async function createDisclosureDraft(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireUser();
  const findingIds = formData
    .getAll("findingIds")
    .filter((v): v is string => typeof v === "string");
  const parsed = disclosureDraftSchema.safeParse({
    websiteId: formString(formData, "websiteId"),
    contactId: formString(formData, "contactId"),
    findingIds,
    title: formString(formData, "title")?.trim() || "draft",
  });
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error.issues) };

  const supabase = await createSupabaseServerClient();
  const [website, contactResult, profile] = await Promise.all([
    getWebsite(parsed.data.websiteId),
    supabase
      .from("developer_contacts")
      .select("id, website_id, intended_for_security, value_kind")
      .eq("id", parsed.data.contactId)
      .maybeSingle(),
    getProfile(),
  ]);
  if (!website) return { ok: false, message: "Website not found." };
  const contact = contactResult.data as {
    id: string;
    website_id: string;
    intended_for_security: boolean;
    value_kind: "email" | "url" | "phone";
  } | null;
  if (!contact || contact.website_id !== website.id)
    return { ok: false, fieldErrors: { contactId: "Choose a contact found for this website." } };

  const findings = await loadReportFindings(website.id, parsed.data.findingIds);
  if (findings.length === 0)
    return { ok: false, fieldErrors: { findingIds: "Select at least one finding." } };
  const draft = disclosureDraft({ website, findings, senderName: profile?.display_name });
  const policy = canApproveDisclosure({
    contact: { intendedForSecurity: contact.intended_for_security, valueKind: contact.value_kind },
    findingCategories: findings.map((f) => f.category),
    body: draft.body,
  });
  if (!policy.allowed && policy.code === "CONTACT_NOT_FOR_SECURITY")
    return { ok: false, fieldErrors: { contactId: policy.message } };

  const title = formString(formData, "title")?.trim() || draft.title;
  const { data, error } = await supabase
    .from("reports")
    .insert({
      user_id: user.id,
      website_id: website.id,
      kind: "disclosure",
      title: title.slice(0, 120),
      finding_ids: findings.map((f) => f.id),
      contact_id: contact.id,
      body_markdown: draft.body.slice(0, 20_000),
      delivery_status: "draft",
    })
    .select("id")
    .single();
  if (error || !data) return { ok: false, message: dbErrorMessage(error) };
  revalidatePath("/app/reports");
  redirect(`/app/reports/${data.id}`);
}

export async function updateDisclosureDraft(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireUser();
  const parsed = disclosureUpdateSchema.safeParse({
    reportId: formString(formData, "reportId"),
    title: formString(formData, "title") ?? "",
    body: formString(formData, "body") ?? "",
  });
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error.issues) };
  const supabase = await createSupabaseServerClient();
  // RLS only allows edits while the report is a draft.
  const { data, error } = await supabase
    .from("reports")
    .update({ title: parsed.data.title, body_markdown: parsed.data.body })
    .eq("id", parsed.data.reportId)
    .eq("kind", "disclosure")
    .select("id");
  if (error) return { ok: false, message: dbErrorMessage(error) };
  if (!data || data.length === 0)
    return { ok: false, message: "Only drafts can be edited. Move it back to draft first." };
  revalidatePath(`/app/reports/${parsed.data.reportId}`);
  return { ok: true, message: "Draft saved." };
}

const SETTABLE = new Set<string>(DELIVERY_STATUSES);

export async function setDeliveryStatus(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireUser();
  const reportId = uuidSchema.safeParse(formString(formData, "reportId"));
  const status = formString(formData, "status") ?? "";
  if (!reportId.success || !SETTABLE.has(status))
    return { ok: false, message: "That change isn't possible." };
  const note = formString(formData, "note")?.trim().slice(0, 500) || null;

  if (status === "approved") {
    const report = await getReport(reportId.data);
    if (!report) return { ok: false, message: "Report not found." };
    const supabase = await createSupabaseServerClient();
    const [{ data: contact }, findings] = await Promise.all([
      report.contact_id
        ? supabase
            .from("developer_contacts")
            .select("intended_for_security, value_kind")
            .eq("id", report.contact_id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      loadReportFindings(report.website_id, report.finding_ids),
    ]);
    const c = contact as {
      intended_for_security: boolean;
      value_kind: "email" | "url" | "phone";
    } | null;
    const decision = canApproveDisclosure({
      contact: c ? { intendedForSecurity: c.intended_for_security, valueKind: c.value_kind } : null,
      findingCategories: findings.map((f) => f.category),
      body: report.body_markdown ?? "",
    });
    if (!decision.allowed) return { ok: false, message: decision.message };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("set_report_delivery_status", {
    p_report_id: reportId.data,
    p_status: status,
    p_note: note,
  });
  if (error) return { ok: false, message: dbErrorMessage(error) };
  revalidatePath(`/app/reports/${reportId.data}`);
  revalidatePath("/app/reports");
  return { ok: true };
}

export async function deleteReport(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireUser();
  const reportId = uuidSchema.safeParse(formString(formData, "reportId"));
  if (!reportId.success) return { ok: false, message: "Report not found." };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.from("reports").delete().eq("id", reportId.data);
  if (error) return { ok: false, message: dbErrorMessage(error) };
  revalidatePath("/app/reports");
  redirect("/app/reports");
}
