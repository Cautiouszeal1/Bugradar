import "server-only";

import { createClient } from "@supabase/supabase-js";

import { getSupabaseConfig, getSupabaseSecretKey } from "@/lib/env";

/**
 * Privileged client (secret key, bypasses RLS). Only for the few actions that
 * must not be possible for users directly: recording a server-side domain
 * verification result, rate limiting, audit logs, abuse reports and account
 * deletion. Never import this from a client component ("server-only" guards it).
 */
export function createSupabaseAdminClient() {
  const config = getSupabaseConfig();
  const secretKey = getSupabaseSecretKey();
  if (!config || !secretKey) {
    throw new Error(
      "SUPABASE_SECRET_KEY is not set. It is required on the server for this action.",
    );
  }
  return createClient(config.url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export function hasAdminClient(): boolean {
  return getSupabaseConfig() !== null && getSupabaseSecretKey() !== null;
}
