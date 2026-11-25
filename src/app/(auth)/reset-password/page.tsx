import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { AuthHeading } from "@/components/shared/auth-heading";
import { FormAlert } from "@/components/shared/form-alert";
import { ResetPasswordForm } from "@/features/auth/components/reset-password-form";

export const metadata: Metadata = { title: "Choose a new password" };

export default async function ResetPasswordPage({ searchParams }: PageProps<"/reset-password">) {
  const params = await searchParams;
  const token = typeof params.token === "string" ? params.token : null;

  return (
    <>
      <AuthHeading
        title="Choose a new password"
        description="After resetting, you'll be signed out on all devices."
      />
      {token ? (
        <ResetPasswordForm token={token} />
      ) : (
        <>
          <FormAlert className="mb-5">This reset link is incomplete or invalid.</FormAlert>
          <Button asChild size="lg" className="h-10 w-full">
            <Link href="/forgot-password">Request a new link</Link>
          </Button>
        </>
      )}
    </>
  );
}
