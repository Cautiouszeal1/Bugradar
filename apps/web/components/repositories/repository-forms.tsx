"use client";

import { useActionState } from "react";
import { LuGitBranch, LuPlay, LuRefreshCw, LuTrash2 } from "react-icons/lu";

import { ConfirmSubmitButton, SubmitButton } from "@/components/ui/client";
import { FieldError, Hint, Input, Label, Notice } from "@/components/ui/primitives";
import {
  addRepository,
  checkRepositoryOwnership,
  removeRepository,
  startCodeCheck,
} from "@/features/repositories/actions";
import { initialActionState } from "@/lib/actions";

export function AddRepositoryForm({ websiteId }: { websiteId: string }) {
  const [state, action] = useActionState(addRepository, initialActionState);
  return (
    <form action={action} className="space-y-3">
      {state.message ? (
        <Notice tone={state.ok ? "success" : "error"}>{state.message}</Notice>
      ) : null}
      <input type="hidden" name="websiteId" value={websiteId} />
      <div>
        <Label htmlFor={`repo-${websiteId}`}>Public GitHub repository</Label>
        <div className="mt-1.5 flex flex-wrap gap-2">
          <Input
            id={`repo-${websiteId}`}
            name="repository"
            placeholder="owner/name or https://github.com/owner/name"
            required
            autoComplete="off"
            spellCheck={false}
            className="min-w-0 flex-1 basis-64 font-mono"
            aria-invalid={Boolean(state.fieldErrors?.repository)}
            aria-describedby={`repo-${websiteId}-hint repo-${websiteId}-error`}
          />
          <SubmitButton variant="secondary" pendingLabel="Connecting…">
            <LuGitBranch aria-hidden /> Connect
          </SubmitButton>
        </div>
        <Hint id={`repo-${websiteId}-hint`}>
          You&apos;ll prove you can push to it by committing one small file. No GitHub password or
          token is needed.
        </Hint>
        <FieldError id={`repo-${websiteId}-error`} message={state.fieldErrors?.repository} />
      </div>
    </form>
  );
}

export function CheckOwnershipForm({ repositoryId }: { repositoryId: string }) {
  const [state, action] = useActionState(checkRepositoryOwnership, initialActionState);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="repositoryId" value={repositoryId} />
      <SubmitButton size="sm" pendingLabel="Checking…">
        <LuRefreshCw aria-hidden /> Check ownership
      </SubmitButton>
      {state.message ? (
        <Notice tone={state.ok ? "success" : "error"}>{state.message}</Notice>
      ) : null}
    </form>
  );
}

export function StartCodeCheckForm({
  repositoryId,
  disabled,
}: {
  repositoryId: string;
  disabled?: boolean;
}) {
  const [state, action] = useActionState(startCodeCheck, initialActionState);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="repositoryId" value={repositoryId} />
      <SubmitButton size="sm" disabled={disabled} pendingLabel="Queuing…">
        <LuPlay aria-hidden /> Run code check
      </SubmitButton>
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
    </form>
  );
}

export function RemoveRepositoryForm({
  repositoryId,
  websiteId,
  name,
}: {
  repositoryId: string;
  websiteId: string;
  name: string;
}) {
  const [state, action] = useActionState(removeRepository, initialActionState);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="repositoryId" value={repositoryId} />
      <input type="hidden" name="websiteId" value={websiteId} />
      <ConfirmSubmitButton
        variant="ghost"
        size="sm"
        message={`Remove ${name}? Its code-check findings are deleted too.`}
        aria-label={`Remove ${name}`}
      >
        <LuTrash2 aria-hidden /> Remove
      </ConfirmSubmitButton>
      {state.message && !state.ok ? <Notice tone="error">{state.message}</Notice> : null}
    </form>
  );
}
