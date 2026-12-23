"use client";

import { useActionState } from "react";
import { LuFileText, LuSend, LuTrash2 } from "react-icons/lu";

import type { DeliveryStatus } from "@bugradar/shared";

import { ConfirmSubmitButton, SubmitButton } from "@/components/ui/client";
import {
  FieldError,
  Hint,
  Input,
  Label,
  Notice,
  Select,
  Textarea,
} from "@/components/ui/primitives";
import {
  createDisclosureDraft,
  createExportReport,
  deleteReport,
  setDeliveryStatus,
  updateDisclosureDraft,
} from "@/features/reports/actions";
import { initialActionState } from "@/lib/actions";

interface SiteOption {
  id: string;
  name: string;
  scans: Array<{ id: string; label: string }>;
}

export function ExportReportForm({
  websites,
  defaultWebsiteId,
}: {
  websites: SiteOption[];
  defaultWebsiteId?: string;
}) {
  const [state, action] = useActionState(createExportReport, initialActionState);
  return (
    <form action={action} className="space-y-4">
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <Label htmlFor="export-website">Website</Label>
          <Select
            id="export-website"
            name="websiteId"
            defaultValue={defaultWebsiteId ?? websites[0]?.id}
            className="mt-1.5"
            aria-describedby="export-website-error"
          >
            {websites.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </Select>
          <FieldError id="export-website-error" message={state.fieldErrors?.websiteId} />
        </div>
        <div>
          <Label htmlFor="export-scan">Findings from</Label>
          <Select
            id="export-scan"
            name="scanId"
            defaultValue=""
            className="mt-1.5"
            aria-describedby="export-scan-error"
          >
            <option value="">All current findings</option>
            {websites
              .filter((w) => w.scans.length > 0)
              .map((w) => (
                <optgroup key={w.id} label={w.name}>
                  {w.scans.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </optgroup>
              ))}
          </Select>
          <FieldError id="export-scan-error" message={state.fieldErrors?.scanId} />
        </div>
      </div>
      <div>
        <Label htmlFor="export-title">Title</Label>
        <Input
          id="export-title"
          name="title"
          defaultValue="Website quality report"
          maxLength={120}
          required
          className="mt-1.5"
          aria-describedby="export-title-error"
        />
        <FieldError id="export-title-error" message={state.fieldErrors?.title} />
      </div>
      <label className="flex items-center gap-3 text-sm text-text">
        <input
          type="checkbox"
          name="includeResolved"
          className="size-4 accent-[var(--color-signal-strong)]"
        />
        Include resolved findings
      </label>
      <SubmitButton pendingLabel="Creating…">
        <LuFileText aria-hidden /> Create report
      </SubmitButton>
    </form>
  );
}

interface DraftContact {
  id: string;
  value: string;
  typeLabel: string;
  intendedForSecurity: boolean;
}

interface DraftFinding {
  id: string;
  title: string;
  severityLabel: string;
  security: boolean;
}

export function DisclosureDraftForm({
  websiteId,
  contacts,
  findings,
  preselected,
}: {
  websiteId: string;
  contacts: DraftContact[];
  findings: DraftFinding[];
  preselected: string[];
}) {
  const [state, action] = useActionState(createDisclosureDraft, initialActionState);
  return (
    <form action={action} className="space-y-5">
      <input type="hidden" name="websiteId" value={websiteId} />
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
      <fieldset className="min-w-0" aria-describedby="draft-contact-error">
        <legend className="text-sm font-semibold text-text">Send to</legend>
        <div className="mt-2 space-y-2">
          {contacts.map((c, i) => (
            <label
              key={c.id}
              className="flex cursor-pointer items-start gap-3 rounded-[var(--radius-control)] border border-line bg-ink-950 p-3 has-[:checked]:border-signal"
            >
              <input
                type="radio"
                name="contactId"
                value={c.id}
                defaultChecked={i === 0}
                className="mt-1 accent-[var(--color-signal-strong)]"
              />
              <span className="min-w-0">
                <span className="block truncate font-mono text-xs text-text">{c.value}</span>
                <span className="block text-xs text-muted">
                  {c.typeLabel}.{" "}
                  {c.intendedForSecurity
                    ? "Published for security reports."
                    : "General contact: don't include security details."}
                </span>
              </span>
            </label>
          ))}
        </div>
        <FieldError id="draft-contact-error" message={state.fieldErrors?.contactId} />
      </fieldset>
      <fieldset className="min-w-0" aria-describedby="draft-findings-error">
        <legend className="text-sm font-semibold text-text">Findings to include</legend>
        <div className="mt-2 max-h-72 space-y-1 overflow-y-auto rounded-[var(--radius-control)] border border-line p-2">
          {findings.map((f) => (
            <label
              key={f.id}
              className="flex cursor-pointer items-start gap-3 rounded px-2 py-1.5 text-sm hover:bg-ink-850"
            >
              <input
                type="checkbox"
                name="findingIds"
                value={f.id}
                defaultChecked={preselected.includes(f.id)}
                className="mt-1 size-4 accent-[var(--color-signal-strong)]"
              />
              <span>
                <span className="text-text">{f.title}</span>
                <span className="block text-xs text-faint">
                  {f.severityLabel}
                  {f.security ? ". Security finding: only for a security contact." : ""}
                </span>
              </span>
            </label>
          ))}
        </div>
        <FieldError id="draft-findings-error" message={state.fieldErrors?.findingIds} />
      </fieldset>
      <div>
        <Label htmlFor="draft-title">Subject (optional)</Label>
        <Input
          id="draft-title"
          name="title"
          maxLength={120}
          placeholder="Generated from the findings if left empty"
          className="mt-1.5"
        />
      </div>
      <SubmitButton pendingLabel="Drafting…">Create draft</SubmitButton>
      <Hint>Nothing is sent. You&apos;ll review and edit the draft, then send it yourself.</Hint>
    </form>
  );
}

export function EditDraftForm({
  reportId,
  title,
  body,
}: {
  reportId: string;
  title: string;
  body: string;
}) {
  const [state, action] = useActionState(updateDisclosureDraft, initialActionState);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="reportId" value={reportId} />
      <div>
        <Label htmlFor="edit-title">Subject</Label>
        <Input
          id="edit-title"
          name="title"
          defaultValue={title}
          maxLength={120}
          required
          className="mt-1.5"
          aria-describedby="edit-title-error"
        />
        <FieldError id="edit-title-error" message={state.fieldErrors?.title} />
      </div>
      <div>
        <Label htmlFor="edit-body">Message</Label>
        <Textarea
          id="edit-body"
          name="body"
          defaultValue={body}
          rows={22}
          maxLength={20_000}
          required
          className="mt-1.5 font-mono text-[0.8rem] leading-6"
          aria-describedby="edit-body-error"
        />
        <FieldError id="edit-body-error" message={state.fieldErrors?.body} />
      </div>
      <SubmitButton variant="secondary" pendingLabel="Saving…">
        Save draft
      </SubmitButton>
      {state.message ? (
        <Notice tone={state.ok ? "success" : "error"}>{state.message}</Notice>
      ) : null}
    </form>
  );
}

export function DeliveryStatusForm({
  reportId,
  status,
  label,
  variant = "secondary",
  confirm,
  withNote = false,
}: {
  reportId: string;
  status: DeliveryStatus;
  label: string;
  variant?: "primary" | "secondary" | "danger";
  confirm?: string;
  withNote?: boolean;
}) {
  const [state, action] = useActionState(setDeliveryStatus, initialActionState);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="reportId" value={reportId} />
      <input type="hidden" name="status" value={status} />
      {withNote ? (
        <div>
          <Label htmlFor={`note-${status}`} className="sr-only">
            What happened?
          </Label>
          <Input
            id={`note-${status}`}
            name="note"
            maxLength={500}
            placeholder="What happened? (optional)"
          />
        </div>
      ) : null}
      {confirm ? (
        <ConfirmSubmitButton variant={variant} size="sm" message={confirm}>
          {status === "approved" ? <LuSend aria-hidden /> : null}
          {label}
        </ConfirmSubmitButton>
      ) : (
        <SubmitButton variant={variant} size="sm" pendingLabel="Saving…">
          {label}
        </SubmitButton>
      )}
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
    </form>
  );
}

export function DeleteReportForm({ reportId }: { reportId: string }) {
  const [state, action] = useActionState(deleteReport, initialActionState);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="reportId" value={reportId} />
      <ConfirmSubmitButton
        variant="ghost"
        size="sm"
        message="Delete this report? This can't be undone."
      >
        <LuTrash2 aria-hidden /> Delete report
      </ConfirmSubmitButton>
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
    </form>
  );
}
