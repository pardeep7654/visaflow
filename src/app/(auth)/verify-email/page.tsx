import type { Metadata } from "next";
import Link from "next/link";
import { BadgeCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AuthHeading } from "@/components/shared/auth-heading";
import { FormAlert } from "@/components/shared/form-alert";
import { verifyEmailFormAction } from "@/features/auth/actions";

export const metadata: Metadata = { title: "Verify email" };

const STATUS_MESSAGES: Record<string, string> = {
  invalid: "This verification link is invalid or has already been used.",
  expired: "This verification link has expired.",
};

export default async function VerifyEmailPage({ searchParams }: PageProps<"/verify-email">) {
  const params = await searchParams;
  const token = typeof params.token === "string" ? params.token : null;
  const status = typeof params.status === "string" ? STATUS_MESSAGES[params.status] : undefined;

  if (!token || status) {
    return (
      <>
        <AuthHeading title="Verify your email" />
        <FormAlert className="mb-5">{status ?? "This verification link is incomplete."}</FormAlert>
        <Button asChild size="lg" className="h-10 w-full">
          <Link href="/check-email">Request a new link</Link>
        </Button>
      </>
    );
  }

  return (
    <>
      <span className="mb-5 flex size-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
        <BadgeCheck className="size-6" aria-hidden="true" />
      </span>
      <AuthHeading title="Confirm your email" description="One click and your account is active." />
      <form action={verifyEmailFormAction}>
        <input type="hidden" name="token" value={token} />
        <Button type="submit" size="lg" className="h-10 w-full">
          Verify my email
        </Button>
      </form>
    </>
  );
}
