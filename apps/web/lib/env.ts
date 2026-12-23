import "server-only";

export interface SupabaseConfig {
  url: string;
  publishableKey: string;
}

/** Public Supabase settings, or null when the project isn't configured yet. */
export function getSupabaseConfig(): SupabaseConfig | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  // New "publishable" key first; the legacy anon key still works as a fallback.
  const publishableKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !publishableKey) return null;
  return { url, publishableKey };
}

export function isSupabaseConfigured(): boolean {
  return getSupabaseConfig() !== null;
}

/** Server-only secret key (sb_secret_…, or the legacy service_role key). */
export function getSupabaseSecretKey(): string | null {
  return process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? null;
}

export function appUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
}

/** Development only: allows verifying http://localhost fixture sites. */
export function devLoopbackAllowed(): boolean {
  return (
    process.env.NODE_ENV !== "production" && process.env.VERIFICATION_DEV_ALLOW_LOOPBACK === "true"
  );
}

export function securityContactEmail(): string | null {
  const value = process.env.SECURITY_CONTACT_EMAIL?.trim();
  return value && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? value : null;
}

export function publicContactEmail(): string | null {
  const value = process.env.NEXT_PUBLIC_CONTACT_EMAIL?.trim();
  return value && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? value : null;
}
