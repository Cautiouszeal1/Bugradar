import Link from "next/link";

import { Logo } from "@/components/brand/logo";
import { Notice } from "@/components/ui/primitives";
import { isSupabaseConfigured } from "@/lib/env";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col items-center px-5 py-10">
      <Link href="/" aria-label="BugRadar home">
        <Logo />
      </Link>
      <main className="mt-10 w-full max-w-sm">
        {!isSupabaseConfigured() ? (
          <Notice tone="warning" title="Supabase isn't connected" className="mb-6">
            {process.env.NODE_ENV === "production"
              ? "Add NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and SUPABASE_SECRET_KEY to this deployment's environment variables (on Vercel: Settings, Environment Variables), then redeploy."
              : "Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY in apps/web/.env.local, then restart the dev server."}
          </Notice>
        ) : null}
        {children}
      </main>
    </div>
  );
}
