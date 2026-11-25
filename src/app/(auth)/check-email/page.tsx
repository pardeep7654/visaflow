import type { Metadata } from "next";
import Link from "next/link";
import { MailCheck } from "lucide-react";
import { AuthHeading } from "@/components/shared/auth-heading";
import { EmailRequestForm } from "@/features/auth/components/email-request-form";

export const metadata: Metadata = { title: "Check your email" };

export default function CheckEmailPage() {
  return (
    <>
      <span className="mb-5 flex size-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
        <MailCheck className="size-6" aria-hidden="true" />
      </span>
      <AuthHeading
        title="Check your email"
        description="We've sent a verification link to the address you registered with. It expires in 24 hours."
      />
      <div className="rounded-xl border bg-card p-5">
        <p className="mb-4 text-sm text-muted-foreground">Didn&apos;t get it? Check spam, or request a new link.</p>
        <EmailRequestForm variant="resend-verification" />
      </div>
      <p className="mt-6 text-center text-sm text-muted-foreground">
        Already verified?{" "}
        <Link href="/login" className="font-semibold text-primary hover:underline">
          Sign in
        </Link>
      </p>
    </>
  );
}
