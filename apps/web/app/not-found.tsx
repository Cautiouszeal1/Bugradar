import Link from "next/link";

import { Logo } from "@/components/brand/logo";
import { buttonVariants } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main id="main" className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center px-6 py-16">
      <Logo />
      <h1 className="mt-10 text-3xl font-bold text-text">Page not found</h1>
      <p className="mt-3 text-muted">
        The address may be mistyped, or the page was moved or deleted.
      </p>
      <div className="mt-8 flex flex-wrap gap-3">
        <Link href="/" className={buttonVariants()}>
          Go to the homepage
        </Link>
        <Link href="/app" className={buttonVariants({ variant: "secondary" })}>
          Open the dashboard
        </Link>
      </div>
    </main>
  );
}
