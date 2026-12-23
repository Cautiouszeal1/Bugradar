"use client";

import { useActionState } from "react";
import { LuTrash2 } from "react-icons/lu";

import { ConfirmSubmitButton, SubmitButton } from "@/components/ui/client";
import { FieldError, Hint, Input, Label, Notice } from "@/components/ui/primitives";
import {
  deleteAccount,
  markNotificationRead,
  updateNotificationPrefs,
  updateProfile,
} from "@/features/account/actions";
import { initialActionState } from "@/lib/actions";

const PREFS = [
  {
    key: "scan_completed",
    label: "Scan finished",
    body: "A full scan completed or partly completed.",
  },
  { key: "scan_failed", label: "Scan failed", body: "A scan stopped with an error." },
  {
    key: "verification_result",
    label: "Fix verification results",
    body: "A verification scan confirmed a fix, or found the issue again.",
  },
] as const;

export function NotificationPrefsForm({ prefs }: { prefs: Record<string, boolean> }) {
  const [state, action] = useActionState(updateNotificationPrefs, initialActionState);
  return (
    <form action={action} className="space-y-4">
      {PREFS.map((p) => (
        <label key={p.key} className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            name={p.key}
            defaultChecked={prefs[p.key] ?? true}
            className="mt-1 size-4 accent-[var(--color-signal-strong)]"
          />
          <span>
            <span className="font-semibold text-text">{p.label}</span>
            <span className="block text-muted">{p.body}</span>
          </span>
        </label>
      ))}
      <Hint>These are in-app notifications. Email notifications are coming later.</Hint>
      <SubmitButton variant="secondary" size="sm" pendingLabel="Saving…">
        Save preferences
      </SubmitButton>
      {state.message ? (
        <Notice tone={state.ok ? "success" : "error"}>{state.message}</Notice>
      ) : null}
    </form>
  );
}

export function MarkReadForm({
  notificationId,
  label = "Mark as read",
}: {
  notificationId: string;
  label?: string;
}) {
  const [, action] = useActionState(markNotificationRead, initialActionState);
  return (
    <form action={action}>
      <input type="hidden" name="notificationId" value={notificationId} />
      <SubmitButton variant="ghost" size="sm">
        {label}
      </SubmitButton>
    </form>
  );
}

export function ProfileForm({ displayName }: { displayName: string }) {
  const [state, action] = useActionState(updateProfile, initialActionState);
  return (
    <form action={action} className="space-y-4">
      <div>
        <Label htmlFor="displayName">Display name</Label>
        <Input
          id="displayName"
          name="displayName"
          defaultValue={displayName}
          maxLength={80}
          autoComplete="name"
          className="mt-1.5"
          aria-describedby="displayName-hint displayName-error"
        />
        <Hint id="displayName-hint">
          Used to sign report drafts. Leave empty to sign them yourself.
        </Hint>
        <FieldError id="displayName-error" message={state.fieldErrors?.displayName} />
      </div>
      <SubmitButton variant="secondary" size="sm" pendingLabel="Saving…">
        Save profile
      </SubmitButton>
      {state.message ? (
        <Notice tone={state.ok ? "success" : "error"}>{state.message}</Notice>
      ) : null}
    </form>
  );
}

export function DeleteAccountForm() {
  const [state, action] = useActionState(deleteAccount, initialActionState);
  return (
    <form action={action} className="space-y-4">
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
      <div>
        <Label htmlFor="confirmEmail">Type your account email to confirm</Label>
        <Input
          id="confirmEmail"
          name="confirmEmail"
          type="email"
          autoComplete="off"
          required
          className="mt-1.5"
          aria-describedby="confirmEmail-error"
        />
        <FieldError id="confirmEmail-error" message={state.fieldErrors?.confirmEmail} />
      </div>
      <ConfirmSubmitButton
        variant="danger"
        message="Delete your account and everything in it? This can't be undone."
      >
        <LuTrash2 aria-hidden /> Delete account
      </ConfirmSubmitButton>
    </form>
  );
}
