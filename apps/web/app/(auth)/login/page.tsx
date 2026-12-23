import type { Metadata } from "next";
import Link from "next/link";

import { LoginForm } from "@/components/forms/auth-forms";
import { Notice } from "@/components/ui/primitives";
import { safeNextPath } from "@/lib/auth";

export const metadata: Metadata = { title: "Log in" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const next = safeNextPath(typeof params.next === "string" ? params.next : undefined);
  return (
    <>
      <h1 className="text-2xl font-bold text-text">Log in</h1>
      <p className="mt-1 mb-6 text-sm text-muted">Welcome back.</p>
      {params.error === "link" ? (
        <Notice tone="error" className="mb-5">
          That link is invalid or has expired. Log in, or request a new link.
        </Notice>
      ) : null}
      <LoginForm next={next} />
      <p className="mt-6 text-sm text-muted">
        New to BugRadar?{" "}
        <Link href="/signup" className="text-signal hover:underline">
          Create an account
        </Link>
      </p>
    </>
  );
}
