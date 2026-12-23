"use client";

import { useEffect } from "react";

import { Button } from "@/components/ui/button";

// Shows a generic message only: no stack traces or internal details reach users.
export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error.digest ?? "dashboard error");
  }, [error]);
  return (
    <div className="max-w-xl py-10" role="alert">
      <h1 className="text-2xl font-bold text-text">This page couldn&apos;t load</h1>
      <p className="mt-2 text-muted">
        Something went wrong on our side. Try again, and if it keeps happening, contact support
        {error.digest ? ` with reference ${error.digest}` : ""}.
      </p>
      <Button className="mt-6" variant="secondary" onClick={reset}>
        Try again
      </Button>
    </div>
  );
}
