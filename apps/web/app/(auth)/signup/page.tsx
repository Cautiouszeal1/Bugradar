import type { Metadata } from "next";
import Link from "next/link";

import { SignupForm } from "@/components/forms/auth-forms";

export const metadata: Metadata = { title: "Create an account" };

export default function SignupPage() {
  return (
    <>
      <h1 className="text-2xl font-bold text-text">Create your account</h1>
      <p className="mt-1 mb-6 text-sm text-muted">Free during the private beta.</p>
      <SignupForm />
      <p className="mt-6 text-sm text-muted">
        Already have an account?{" "}
        <Link href="/login" className="text-signal hover:underline">
          Log in
        </Link>
      </p>
    </>
  );
}
