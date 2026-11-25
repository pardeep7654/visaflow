import type { Metadata } from "next";
import Link from "next/link";
import { AuthHeading } from "@/components/shared/auth-heading";
import { EmailRequestForm } from "@/features/auth/components/email-request-form";

export const metadata: Metadata = { title: "Forgot password" };

export default function ForgotPasswordPage() {
  return (
    <>
      <AuthHeading
        title="Reset your password"
        description="Enter the email you sign in with and we'll send you a reset link."
      />
      <EmailRequestForm variant="forgot-password" />
      <p className="mt-6 text-center text-sm text-muted-foreground">
        Remembered it?{" "}
        <Link href="/login" className="font-semibold text-primary hover:underline">
          Back to sign in
        </Link>
      </p>
    </>
  );
}
