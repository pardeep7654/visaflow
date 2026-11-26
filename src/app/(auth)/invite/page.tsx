import type { Metadata } from "next";
import Link from "next/link";
import { Building2, MailX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AuthHeading } from "@/components/shared/auth-heading";
import { FormAlert } from "@/components/shared/form-alert";
import { AcceptInvitationButton, AcceptWithNewAccountForm } from "@/features/invitations/components/accept-forms";
import { SignOutButton } from "@/features/invitations/components/sign-out-button";
import { invitationTokenSchema } from "@/lib/validations/team";
import { getCurrentUser } from "@/server/auth/session";
import { getInvitationPreview } from "@/server/services/invitation.service";

export const metadata: Metadata = { title: "Join your team", robots: { index: false } };

const CLOSED: Record<string, string> = {
  invalid: "This invitation link is invalid or has been replaced by a newer one.",
  expired: "This invitation has expired.",
  accepted: "This invitation has already been accepted.",
  revoked: "This invitation was cancelled.",
};

export default async function InvitePage({ searchParams }: PageProps<"/invite">) {
  const { token: raw } = await searchParams;
  const parsed = invitationTokenSchema.safeParse(raw);
  const preview = parsed.success ? await getInvitationPreview(parsed.data) : ({ status: "invalid" } as const);

  if (preview.status !== "open" || !parsed.success) {
    return (
      <>
        <span className="mb-5 flex size-12 items-center justify-center rounded-xl bg-destructive/10 text-destructive">
          <MailX className="size-6" aria-hidden="true" />
        </span>
        <AuthHeading title="Invitation unavailable" />
        <FormAlert className="mb-5">
          {CLOSED[preview.status]}{" "}
          {preview.status !== "accepted" ? "Ask your agency admin to send a new invitation." : null}
        </FormAlert>
        <Button asChild size="lg" className="h-10 w-full">
          <Link href="/login">Go to sign in</Link>
        </Button>
      </>
    );
  }

  const token = parsed.data;
  const user = await getCurrentUser();
  const selfPath = `/invite?token=${encodeURIComponent(token)}`;

  return (
    <>
      <span className="mb-5 flex size-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
        <Building2 className="size-6" aria-hidden="true" />
      </span>
      <AuthHeading
        title={`Join ${preview.agencyName}`}
        description={
          <>
            {preview.inviterName} invited <span className="font-medium text-foreground">{preview.email}</span> to join as{" "}
            <span className="font-medium text-foreground">{preview.roleLabel}</span>
            {preview.branchName ? ` at the ${preview.branchName} branch` : ""}.
          </>
        }
      />

      {user ? (
        user.email === preview.email ? (
          <AcceptInvitationButton token={token} />
        ) : (
          <div className="grid gap-4">
            <FormAlert>
              You&apos;re signed in as <strong>{user.email}</strong>, but this invitation is for <strong>{preview.email}</strong>. Sign out,
              then open the invitation link again.
            </FormAlert>
            <SignOutButton />
          </div>
        )
      ) : preview.accountExists ? (
        <div className="grid gap-4">
          <p className="text-sm text-muted-foreground">You already have a VisaFlow account. Sign in to accept.</p>
          <Button asChild size="lg" className="h-10 w-full">
            <Link href={`/login?callbackUrl=${encodeURIComponent(selfPath)}`}>Sign in to accept</Link>
          </Button>
        </div>
      ) : (
        <AcceptWithNewAccountForm token={token} email={preview.email} />
      )}
    </>
  );
}
