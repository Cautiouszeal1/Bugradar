// Shared shapes and helpers for server actions.

export interface ActionState {
  ok: boolean;
  message?: string;
  fieldErrors?: Record<string, string>;
  data?: Record<string, unknown>;
}

export const initialActionState: ActionState = { ok: false };

const DEFAULT_MESSAGES: Record<string, string> = {
  BR_UNAUTHENTICATED: "Sign in to continue.",
  BR_NOT_FOUND: "That item no longer exists.",
  BR_FORBIDDEN: "You can't do that.",
  BR_NOT_VERIFIED: "Verify that you control this domain first.",
  BR_PLAN_LIMIT: "You've reached a limit of your plan.",
  BR_RATE_LIMITED: "Too many attempts. Try again later.",
  BR_SCAN_ACTIVE: "A scan of this website is already running.",
  BR_TOO_SOON: "Wait a little before scanning this website again.",
  BR_INVALID_STATE: "That isn't possible right now.",
  BR_INVALID_INPUT: "Some of the input isn't valid.",
};

/** Turn a Supabase/PostgREST error into a message safe to show users. */
export function dbErrorMessage(
  error: { message?: string; details?: string | null; code?: string } | null | undefined,
): string {
  if (!error) return "Something went wrong. Try again.";
  if (error.message?.startsWith("BR_"))
    return error.details || DEFAULT_MESSAGES[error.message] || "The request was refused.";
  if (error.code === "42501") return "You don't have permission to do that.";
  if (error.code === "23505") return "That already exists.";
  return "Something went wrong. Try again.";
}

export function fieldErrorsFrom(
  issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of issues) {
    const key = String(issue.path[0] ?? "form");
    if (!out[key]) out[key] = issue.message;
  }
  return out;
}

export function formString(formData: FormData, key: string): string | undefined {
  const value = formData.get(key);
  return typeof value === "string" ? value : undefined;
}
