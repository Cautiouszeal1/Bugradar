"use client";

import { useActionState } from "react";

import { SubmitButton } from "@/components/ui/client";
import { FieldError, Input, Label, Notice, Textarea } from "@/components/ui/primitives";
import { submitAbuseReport } from "@/features/public/actions";
import { initialActionState } from "@/lib/actions";

export function AbuseForm() {
  const [state, action] = useActionState(submitAbuseReport, initialActionState);
  if (state.ok)
    return (
      <Notice tone="success" title="Report received">
        {state.message}
      </Notice>
    );
  return (
    <form action={action} className="space-y-5">
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
      <div>
        <Label htmlFor="targetUrl">Affected website (optional)</Label>
        <Input
          id="targetUrl"
          name="targetUrl"
          type="url"
          placeholder="https://your-site.example"
          className="mt-1.5"
        />
      </div>
      <div>
        <Label htmlFor="description">What happened?</Label>
        <Textarea
          id="description"
          name="description"
          rows={5}
          required
          minLength={20}
          className="mt-1.5"
          aria-invalid={Boolean(state.fieldErrors?.description)}
          aria-describedby="description-error"
          placeholder="When you noticed the requests, which URLs were hit and anything else that helps."
        />
        <FieldError id="description-error" message={state.fieldErrors?.description} />
      </div>
      <div>
        <Label htmlFor="email">Your email (optional, if you&apos;d like a reply)</Label>
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          className="mt-1.5"
          aria-describedby="email-error"
        />
        <FieldError id="email-error" message={state.fieldErrors?.email} />
      </div>
      <SubmitButton pendingLabel="Sending…">Send report</SubmitButton>
    </form>
  );
}
