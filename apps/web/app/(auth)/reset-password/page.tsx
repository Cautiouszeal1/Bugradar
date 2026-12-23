import type { Metadata } from "next";
import Link from "next/link";

import { NewPasswordForm } from "@/components/forms/auth-forms";
import { Notice } from "@/components/ui/primitives";
import { getUser } from "@/lib/auth";

export const metadata: Metadata = { title: "Choose a new password" };

export default async function ResetPasswordPage() {
  const user = await getUser();
  return (
    <>
      <h1 className="text-2xl font-bold text-text">Choose a new password</h1>
      {user ? (
        <div className="mt-6">
          <NewPasswordForm />
        </div>
      ) : (
        <Notice tone="error" className="mt-6">
          This reset link is invalid or has expired.{" "}
          <Link href="/forgot-password" className="text-signal underline">
            Request a new link
          </Link>
          .
        </Notice>
      )}
    </>
  );
}
