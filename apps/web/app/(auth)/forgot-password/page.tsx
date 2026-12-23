import type { Metadata } from "next";
import Link from "next/link";

import { ForgotPasswordForm } from "@/components/forms/auth-forms";

export const metadata: Metadata = { title: "Reset your password" };

export default function ForgotPasswordPage() {
  return (
    <>
      <h1 className="text-2xl font-bold text-text">Reset your password</h1>
      <p className="mt-1 mb-6 text-sm text-muted">
        We&apos;ll email you a link to choose a new one.
      </p>
      <ForgotPasswordForm />
      <p className="mt-6 text-sm text-muted">
        <Link href="/login" className="text-signal hover:underline">
          Back to log in
        </Link>
      </p>
    </>
  );
}
