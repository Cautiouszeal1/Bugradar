"use client";

import { useActionState } from "react";
import { LuPlay, LuRefreshCw, LuSquare, LuTrash2 } from "react-icons/lu";

import { ConfirmSubmitButton, SubmitButton } from "@/components/ui/client";
import { FieldError, Hint, Input, Label, Notice } from "@/components/ui/primitives";
import { cancelScan, startScan } from "@/features/scans/actions";
import { checkVerification, startVerification } from "@/features/verification/actions";
import { createWebsite, deleteWebsite, updateWebsiteSettings } from "@/features/websites/actions";
import { initialActionState } from "@/lib/actions";

export function AddWebsiteForm() {
  const [state, action] = useActionState(createWebsite, initialActionState);
  return (
    <form action={action} className="space-y-5">
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
      <div>
        <Label htmlFor="url">Website address</Label>
        <Input
          id="url"
          name="url"
          placeholder="example.com"
          autoComplete="url"
          required
          className="mt-1.5"
          aria-invalid={Boolean(state.fieldErrors?.url)}
          aria-describedby="url-hint url-error"
        />
        <Hint id="url-hint">
          Just the domain. https:// is added if you leave it out, and paths are ignored.
        </Hint>
        <FieldError id="url-error" message={state.fieldErrors?.url} />
      </div>
      <div>
        <Label htmlFor="name">Name (optional)</Label>
        <Input
          id="name"
          name="name"
          maxLength={80}
          placeholder="Marketing site"
          className="mt-1.5"
          aria-describedby="name-error"
        />
        <FieldError id="name-error" message={state.fieldErrors?.name} />
      </div>
      <SubmitButton pendingLabel="Adding…">Add website</SubmitButton>
    </form>
  );
}

const METHODS = [
  {
    value: "dns_txt",
    label: "DNS TXT record",
    body: "Best if you manage DNS. Covers the whole domain.",
  },
  { value: "html_file", label: "HTML file", body: "Upload one small file to your site's root." },
  { value: "meta_tag", label: "Meta tag", body: "Paste a tag into your homepage's <head>." },
] as const;

export function StartVerificationForm({
  websiteId,
  current,
}: {
  websiteId: string;
  current?: string;
}) {
  const [state, action] = useActionState(startVerification, initialActionState);
  return (
    <form action={action} className="space-y-4">
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
      <input type="hidden" name="websiteId" value={websiteId} />
      <fieldset className="min-w-0">
        <legend className="text-sm font-semibold text-text">Verification method</legend>
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          {METHODS.map((method) => (
            <label
              key={method.value}
              className="flex cursor-pointer gap-3 rounded-[var(--radius-control)] border border-line bg-ink-950 p-3 has-[:checked]:border-signal has-[:checked]:bg-ink-850"
            >
              <input
                type="radio"
                name="method"
                value={method.value}
                defaultChecked={(current ?? "html_file") === method.value}
                className="mt-1 accent-[var(--color-signal-strong)]"
              />
              <span>
                <span className="block text-sm font-semibold text-text">{method.label}</span>
                <span className="block text-xs text-muted">{method.body}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <SubmitButton variant={current ? "secondary" : "primary"} pendingLabel="Creating token…">
        {current ? "Get a new token" : "Get verification token"}
      </SubmitButton>
      {current ? (
        <Hint>A new token, for whichever method is selected, replaces the current one.</Hint>
      ) : null}
    </form>
  );
}

export function CheckVerificationForm({ websiteId }: { websiteId: string }) {
  const [state, action] = useActionState(checkVerification, initialActionState);
  return (
    <form action={action} className="space-y-3">
      {state.message ? (
        <Notice tone={state.ok ? "success" : "error"}>{state.message}</Notice>
      ) : null}
      <input type="hidden" name="websiteId" value={websiteId} />
      <SubmitButton pendingLabel="Checking…">
        <LuRefreshCw aria-hidden /> Check now
      </SubmitButton>
    </form>
  );
}

export function StartScanForm({
  websiteId,
  label = "Start scan",
  disabled,
}: {
  websiteId: string;
  label?: string;
  disabled?: boolean;
}) {
  const [state, action] = useActionState(startScan, initialActionState);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="websiteId" value={websiteId} />
      <SubmitButton disabled={disabled} pendingLabel="Queuing…">
        <LuPlay aria-hidden /> {label}
      </SubmitButton>
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
    </form>
  );
}

export function CancelScanForm({ scanId }: { scanId: string }) {
  const [state, action] = useActionState(cancelScan, initialActionState);
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="scanId" value={scanId} />
      <ConfirmSubmitButton
        variant="secondary"
        size="sm"
        message="Cancel this scan? Findings already collected won't be saved."
      >
        <LuSquare aria-hidden /> Cancel scan
      </ConfirmSubmitButton>
      {state.message ? <span className="text-sm text-muted">{state.message}</span> : null}
    </form>
  );
}

export function WebsiteSettingsForm({
  website,
}: {
  website: { id: string; name: string; respect_robots: boolean; max_pages: number };
}) {
  const [state, action] = useActionState(updateWebsiteSettings, initialActionState);
  return (
    <form action={action} className="space-y-5">
      {state.message ? (
        <Notice tone={state.ok ? "success" : "error"}>{state.message}</Notice>
      ) : null}
      <input type="hidden" name="websiteId" value={website.id} />
      <div>
        <Label htmlFor="settings-name">Name</Label>
        <Input
          id="settings-name"
          name="name"
          defaultValue={website.name}
          maxLength={80}
          required
          className="mt-1.5"
          aria-describedby="settings-name-error"
        />
        <FieldError id="settings-name-error" message={state.fieldErrors?.name} />
      </div>
      <div>
        <Label htmlFor="settings-pages">Pages per scan</Label>
        <Input
          id="settings-pages"
          name="maxPages"
          type="number"
          min={1}
          max={100}
          defaultValue={website.max_pages}
          className="mt-1.5 w-32"
          aria-describedby="settings-pages-hint"
        />
        <Hint id="settings-pages-hint">
          Your plan&apos;s limit still applies (25 on the free plan).
        </Hint>
      </div>
      <label className="flex items-start gap-3 text-sm">
        <input
          type="checkbox"
          name="respectRobots"
          defaultChecked={website.respect_robots}
          className="mt-1 size-4 accent-[var(--color-signal-strong)]"
        />
        <span>
          <span className="font-semibold text-text">Respect robots.txt</span>
          <span className="block text-muted">
            Turn off only for a site you own, to scan pages robots.txt asks crawlers to skip.
          </span>
        </span>
      </label>
      <SubmitButton variant="secondary" pendingLabel="Saving…">
        Save settings
      </SubmitButton>
    </form>
  );
}

export function DeleteWebsiteForm({ websiteId, name }: { websiteId: string; name: string }) {
  const [state, action] = useActionState(deleteWebsite, initialActionState);
  return (
    <form action={action} className="space-y-3">
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
      <input type="hidden" name="websiteId" value={websiteId} />
      <ConfirmSubmitButton
        variant="danger"
        message={`Delete ${name}? All scans, findings, evidence and reports for it are removed permanently. This can't be undone.`}
      >
        <LuTrash2 aria-hidden /> Delete website
      </ConfirmSubmitButton>
    </form>
  );
}
