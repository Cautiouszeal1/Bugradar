"use client";

import Link from "next/link";
import { useActionState } from "react";

import { SubmitButton } from "@/components/ui/client";
import { FieldError, Hint, Input, Label, Notice } from "@/components/ui/primitives";
import { requestPasswordReset, signIn, signUp, updatePassword } from "@/features/auth/actions";
import { initialActionState } from "@/lib/actions";

function EmailField({ error }: { error?: string }) {
  return (
    <div>
      <Label htmlFor="email">Email</Label>
      <Input
        id="email"
        name="email"
        type="email"
        autoComplete="email"
        required
        className="mt-1.5"
        aria-invalid={Boolean(error)}
        aria-describedby="email-error"
      />
      <FieldError id="email-error" message={error} />
    </div>
  );
}

export function LoginForm({ next }: { next?: string }) {
  const [state, action] = useActionState(signIn, initialActionState);
  return (
    <form action={action} className="space-y-5">
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
      <input type="hidden" name="next" value={next ?? "/app"} />
      <EmailField error={state.fieldErrors?.email} />
      <div>
        <div className="flex items-baseline justify-between">
          <Label htmlFor="password">Password</Label>
          <Link href="/forgot-password" className="text-sm text-signal hover:underline">
            Forgot password?
          </Link>
        </div>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          className="mt-1.5"
          aria-invalid={Boolean(state.fieldErrors?.password)}
          aria-describedby="password-error"
        />
        <FieldError id="password-error" message={state.fieldErrors?.password} />
      </div>
      <SubmitButton className="w-full" pendingLabel="Logging in…">
        Log in
      </SubmitButton>
    </form>
  );
}

export function SignupForm() {
  const [state, action] = useActionState(signUp, initialActionState);
  if (state.ok)
    return (
      <Notice tone="success" title="Almost there">
        {state.message}
      </Notice>
    );
  return (
    <form action={action} className="space-y-5">
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
      <EmailField error={state.fieldErrors?.email} />
      <div>
        <Label htmlFor="password">Password</Label>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={10}
          required
          className="mt-1.5"
          aria-invalid={Boolean(state.fieldErrors?.password)}
          aria-describedby="password-hint password-error"
        />
        <Hint id="password-hint">At least 10 characters.</Hint>
        <FieldError id="password-error" message={state.fieldErrors?.password} />
      </div>
      <div>
        <label className="flex items-start gap-3 text-sm text-muted">
          <input
            type="checkbox"
            name="authorized"
            required
            className="mt-1 size-4 accent-[var(--color-signal-strong)]"
            aria-describedby="authorized-error"
          />
          <span>I&apos;ll only scan websites I own or am authorized to test.</span>
        </label>
        <FieldError id="authorized-error" message={state.fieldErrors?.authorized} />
      </div>
      <SubmitButton className="w-full" pendingLabel="Creating account…">
        Create account
      </SubmitButton>
    </form>
  );
}

export function ForgotPasswordForm() {
  const [state, action] = useActionState(requestPasswordReset, initialActionState);
  if (state.ok) return <Notice tone="success">{state.message}</Notice>;
  return (
    <form action={action} className="space-y-5">
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
      <EmailField error={state.fieldErrors?.email} />
      <SubmitButton className="w-full" pendingLabel="Sending…">
        Send reset link
      </SubmitButton>
    </form>
  );
}

export function NewPasswordForm({ from }: { from?: "settings" }) {
  const [state, action] = useActionState(updatePassword, initialActionState);
  return (
    <form action={action} className="space-y-5">
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
      {from ? <input type="hidden" name="from" value={from} /> : null}
      <div>
        <Label htmlFor="password">New password</Label>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={10}
          required
          className="mt-1.5"
          aria-describedby="new-password-error"
        />
        <FieldError id="new-password-error" message={state.fieldErrors?.password} />
      </div>
      <div>
        <Label htmlFor="confirm">Repeat new password</Label>
        <Input
          id="confirm"
          name="confirm"
          type="password"
          autoComplete="new-password"
          required
          className="mt-1.5"
          aria-describedby="confirm-error"
        />
        <FieldError id="confirm-error" message={state.fieldErrors?.confirm} />
      </div>
      <SubmitButton pendingLabel="Saving…">Change password</SubmitButton>
    </form>
  );
}
