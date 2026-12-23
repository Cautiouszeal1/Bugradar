"use server";

import { redirect } from "next/navigation";

import {
  newPasswordSchema,
  passwordResetRequestSchema,
  signInSchema,
  signUpSchema,
} from "@bugradar/shared";

import { type ActionState, fieldErrorsFrom, formString } from "@/lib/actions";
import { getUser, safeNextPath } from "@/lib/auth";
import { appUrl, isSupabaseConfigured } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const NOT_CONFIGURED: ActionState = {
  ok: false,
  message:
    "Supabase isn't connected yet. Follow the setup steps in the README, then reload this page.",
};

export async function signIn(_prev: ActionState, formData: FormData): Promise<ActionState> {
  if (!isSupabaseConfigured()) return NOT_CONFIGURED;
  const parsed = signInSchema.safeParse({
    email: formString(formData, "email"),
    password: formString(formData, "password"),
  });
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error.issues) };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) {
    return {
      ok: false,
      message:
        error.code === "email_not_confirmed"
          ? "Confirm your email address first: check your inbox for the link."
          : "The email or password is incorrect.",
    };
  }
  redirect(safeNextPath(formString(formData, "next")));
}

export async function signUp(_prev: ActionState, formData: FormData): Promise<ActionState> {
  if (!isSupabaseConfigured()) return NOT_CONFIGURED;
  const parsed = signUpSchema.safeParse({
    email: formString(formData, "email"),
    password: formString(formData, "password"),
  });
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error.issues) };
  if (formString(formData, "authorized") !== "on") {
    return {
      ok: false,
      fieldErrors: {
        authorized: "Confirm that you'll only scan websites you're authorized to test.",
      },
    };
  }
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: { emailRedirectTo: `${appUrl()}/auth/callback?next=/app` },
  });
  if (error) {
    if (error.code === "weak_password")
      return { ok: false, fieldErrors: { password: "Choose a stronger password." } };
    if (error.code === "over_email_send_rate_limit")
      return {
        ok: false,
        message: "Too many sign-up emails were sent. Try again in a few minutes.",
      };
    return {
      ok: false,
      message: "The account couldn't be created. Check your details and try again.",
    };
  }
  if (data.session) redirect("/app");
  return {
    ok: true,
    message: "Check your email for a confirmation link to finish creating your account.",
  };
}

export async function requestPasswordReset(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  if (!isSupabaseConfigured()) return NOT_CONFIGURED;
  const parsed = passwordResetRequestSchema.safeParse({ email: formString(formData, "email") });
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error.issues) };
  const supabase = await createSupabaseServerClient();
  await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: `${appUrl()}/auth/callback?next=/reset-password`,
  });
  // Same answer whether or not the account exists.
  return { ok: true, message: "If an account exists for that email, a reset link is on its way." };
}

export async function updatePassword(_prev: ActionState, formData: FormData): Promise<ActionState> {
  if (!isSupabaseConfigured()) return NOT_CONFIGURED;
  const user = await getUser();
  if (!user) return { ok: false, message: "This reset link has expired. Request a new one." };
  const parsed = newPasswordSchema.safeParse({
    password: formString(formData, "password"),
    confirm: formString(formData, "confirm"),
  });
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error.issues) };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    return {
      ok: false,
      message:
        error.code === "same_password"
          ? "Choose a password you haven't used before."
          : "The password couldn't be changed. Try again.",
    };
  }
  redirect(formString(formData, "from") === "settings" ? "/app/settings?saved=password" : "/app");
}
