import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";

export default function AppNotFound() {
  return (
    <div className="max-w-xl py-10">
      <h1 className="text-2xl font-bold text-text">Not found</h1>
      <p className="mt-2 text-muted">
        This item doesn&apos;t exist, or it belongs to another account.
      </p>
      <Link href="/app" className={`${buttonVariants({ variant: "secondary" })} mt-6`}>
        Back to overview
      </Link>
    </div>
  );
}
