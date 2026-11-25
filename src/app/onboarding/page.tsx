import type { Metadata } from "next";
import Link from "next/link";
import { Building2 } from "lucide-react";
import { Logo } from "@/components/brand/logo";
import { env } from "@/lib/env";
import { OnboardingForm } from "@/features/agencies/components/onboarding-form";
import { requireUser } from "@/server/auth/session";
import { listUserWorkspaces } from "@/server/services/agency.service";

export const metadata: Metadata = { title: "Set up your agency" };

export default async function OnboardingPage() {
  const user = await requireUser("/onboarding");
  const workspaces = await listUserWorkspaces(user.id);

  return (
    <div className="min-h-dvh">
      <header className="border-b bg-card">
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between px-5">
          <Logo />
          {workspaces.length > 0 ? (
            <Link href="/workspaces" className="text-sm font-medium text-primary hover:underline">
              Back to my agencies
            </Link>
          ) : null}
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-5 py-10">
        <div className="mb-8 flex items-start gap-4">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Building2 className="size-5" aria-hidden="true" />
          </span>
          <div>
            <p className="text-xs font-semibold tracking-wider text-primary uppercase">
              {workspaces.length > 0 ? "New agency" : "Step 2 of 2"}
            </p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight">Set up your agency workspace</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              You&apos;ll be the owner. We&apos;ll create your Head Office branch and start a 14-day Starter trial —
              no card needed.
            </p>
          </div>
        </div>
        <div className="rounded-2xl border bg-card p-5 shadow-xs sm:p-8">
          <OnboardingForm defaultEmail={user.email} urlPrefix={`${new URL(env().APP_URL).host}/`} />
        </div>
      </main>
    </div>
  );
}
