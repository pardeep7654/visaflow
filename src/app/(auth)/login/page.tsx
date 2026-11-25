import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthHeading } from "@/components/shared/auth-heading";
import { FormAlert } from "@/components/shared/form-alert";
import { LoginForm } from "@/features/auth/components/login-form";
import { safeRedirectPath } from "@/lib/security/redirect";
import { getCurrentUser } from "@/server/auth/session";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const params = await searchParams;
  const callbackUrl = typeof params.callbackUrl === "string" ? safeRedirectPath(params.callbackUrl) : undefined;

  if (await getCurrentUser()) redirect(callbackUrl ?? "/workspaces");

  return (
    <>
      <AuthHeading title="Welcome back" description="Sign in to your VisaFlow workspace." />
      {params.verified === "1" ? (
        <FormAlert tone="success" className="mb-5">
          Email verified. You can now sign in.
        </FormAlert>
      ) : null}
      {params.reset === "1" ? (
        <FormAlert tone="success" className="mb-5">
          Password updated and all other sessions signed out. Sign in with your new password.
        </FormAlert>
      ) : null}
      <LoginForm callbackUrl={callbackUrl} />
      <p className="mt-6 text-center text-sm text-muted-foreground">
        New to VisaFlow?{" "}
        <Link href="/register" className="font-semibold text-primary hover:underline">
          Create an account
        </Link>
      </p>
    </>
  );
}
