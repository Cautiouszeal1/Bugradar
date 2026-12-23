import "server-only";

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

import { getSupabaseConfig } from "@/lib/env";

/**
 * Supabase client acting as the signed-in user (publishable key + session
 * cookie). Row Level Security applies to everything it does.
 */
export async function createSupabaseServerClient() {
  const config = getSupabaseConfig();
  if (!config)
    throw new Error(
      "Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.",
    );
  const cookieStore = await cookies();
  return createServerClient(config.url, config.publishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet)
            cookieStore.set(name, value, options);
        } catch {
          // Called from a Server Component, which can't set cookies. proxy.ts
          // refreshes the session on every request, so this is safe to ignore.
        }
      },
    },
  });
}
