"use client";

import { useActionState, useEffect, useRef } from "react";
import { LuRefreshCw, LuTrash2 } from "react-icons/lu";

import { MANUAL_FINDING_STATUSES, STATUS_LABEL, type FindingStatus } from "@bugradar/shared";

import { SubmitButton } from "@/components/ui/client";
import { FieldError, Label, Notice, Select, Textarea } from "@/components/ui/primitives";
import { addComment, deleteComment, setFindingStatus } from "@/features/findings/actions";
import { verifyFix } from "@/features/scans/actions";
import { initialActionState } from "@/lib/actions";

export function StatusForm({ findingId, status }: { findingId: string; status: FindingStatus }) {
  const [state, action] = useActionState(setFindingStatus, initialActionState);
  const locked = status === "fixed_pending_verification";
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="findingId" value={findingId} />
      <div>
        <Label htmlFor="status">Change status to</Label>
        <Select
          id="status"
          name="status"
          defaultValue={MANUAL_FINDING_STATUSES.includes(status as never) ? status : "open"}
          disabled={locked}
          className="mt-1.5"
        >
          {MANUAL_FINDING_STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor="status-note">Note (optional)</Label>
        <Textarea
          id="status-note"
          name="note"
          rows={2}
          maxLength={1000}
          disabled={locked}
          className="mt-1.5"
          placeholder="Why the status changed"
        />
      </div>
      {locked ? (
        <p className="text-sm text-muted">
          A verification scan is deciding this finding&apos;s status.
        </p>
      ) : (
        <SubmitButton variant="secondary" size="sm" pendingLabel="Saving…">
          Update status
        </SubmitButton>
      )}
      {state.message ? (
        <Notice tone={state.ok ? "success" : "error"}>{state.message}</Notice>
      ) : null}
    </form>
  );
}

export function VerifyFixForm({
  findingId,
  websiteId,
  disabled,
}: {
  findingId: string;
  websiteId: string;
  disabled?: boolean;
}) {
  const [state, action] = useActionState(verifyFix, initialActionState);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="findingId" value={findingId} />
      <input type="hidden" name="websiteId" value={websiteId} />
      <SubmitButton disabled={disabled} pendingLabel="Queuing…">
        <LuRefreshCw aria-hidden /> Verify fix
      </SubmitButton>
      {state.message ? (
        <Notice tone={state.ok ? "success" : "error"}>{state.message}</Notice>
      ) : null}
    </form>
  );
}

export function CommentForm({ findingId }: { findingId: string }) {
  const [state, action] = useActionState(addComment, initialActionState);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.ok) ref.current?.reset();
  }, [state]);
  return (
    <form ref={ref} action={action} className="space-y-3">
      <input type="hidden" name="findingId" value={findingId} />
      <Label htmlFor="comment" className="sr-only">
        Add an internal note
      </Label>
      <Textarea
        id="comment"
        name="body"
        rows={3}
        maxLength={4000}
        required
        placeholder="Add an internal note. Only people with access to this account can see it."
        aria-describedby="comment-error"
      />
      <FieldError
        id="comment-error"
        message={state.fieldErrors?.body ?? (state.ok ? undefined : state.message)}
      />
      <SubmitButton variant="secondary" size="sm" pendingLabel="Adding…">
        Add note
      </SubmitButton>
    </form>
  );
}

export function DeleteCommentForm({
  commentId,
  findingId,
}: {
  commentId: string;
  findingId: string;
}) {
  const [, action] = useActionState(deleteComment, initialActionState);
  return (
    <form action={action}>
      <input type="hidden" name="commentId" value={commentId} />
      <input type="hidden" name="findingId" value={findingId} />
      <button type="submit" className="text-faint hover:text-critical" aria-label="Delete note">
        <LuTrash2 aria-hidden className="size-4" />
      </button>
    </form>
  );
}
