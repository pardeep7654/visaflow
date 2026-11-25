import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, Building2, Plus } from "lucide-react";
import { Logo } from "@/components/brand/logo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/shared/form-alert";
import { UserMenu } from "@/components/layout/user-menu";
import { ROLE_LABELS } from "@/lib/permissions";
import { requireUser } from "@/server/auth/session";
import { listUserWorkspaces } from "@/server/services/agency.service";

export const metadata: Metadata = { title: "Your agencies" };

/**
 * Post-login landing. No agency → onboarding; exactly one → straight in;
 * several → let the user choose.
 */
export default async function WorkspacesPage({ searchParams }: PageProps<"/workspaces">) {
  const user = await requireUser("/workspaces");
  const { notice } = await searchParams;
  const workspaces = await listUserWorkspaces(user.id);
  const active = workspaces.filter((w) => w.status === "ACTIVE");

  if (workspaces.length === 0) redirect("/onboarding");
  if (active.length === 1 && workspaces.length === 1 && !notice) redirect(`/${active[0]!.slug}/dashboard`);

  return (
    <div className="min-h-dvh">
      <header className="border-b bg-card">
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between px-5">
          <Logo />
          <UserMenu user={user} />
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-5 py-10">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Your agencies</h1>
            <p className="mt-1 text-sm text-muted-foreground">Choose a workspace to continue.</p>
          </div>
          <Button asChild variant="outline">
            <Link href="/onboarding">
              <Plus /> New agency
            </Link>
          </Button>
        </div>

        {notice === "agency_unavailable" ? (
          <FormAlert className="mb-5">
            That agency is currently suspended or deactivated. Contact the agency owner or VisaFlow support.
          </FormAlert>
        ) : null}

        <ul className="grid gap-3">
          {workspaces.map((w) => {
            const disabled = w.status !== "ACTIVE";
            const content = (
              <>
                <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-brand-navy text-sm font-bold text-white">
                  {w.name.slice(0, 2).toUpperCase()}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{w.name}</span>
                  <span className="block truncate text-sm text-muted-foreground">
                    {w.city}, {w.state}
                  </span>
                </span>
                <Badge variant="secondary">{ROLE_LABELS[w.role]}</Badge>
                {disabled ? (
                  <Badge variant="destructive">{w.status.toLowerCase()}</Badge>
                ) : (
                  <ArrowRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                )}
              </>
            );
            return (
              <li key={w.id}>
                {disabled ? (
                  <div className="flex items-center gap-4 rounded-xl border bg-card p-4 opacity-60">{content}</div>
                ) : (
                  <Link
                    href={`/${w.slug}/dashboard`}
                    className="group flex items-center gap-4 rounded-xl border bg-card p-4 transition-colors hover:border-primary/40 hover:bg-accent/40"
                  >
                    {content}
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
        {active.length === 0 ? (
          <p className="mt-6 flex items-center gap-2 text-sm text-muted-foreground">
            <Building2 className="size-4" /> None of your agencies are active right now.
          </p>
        ) : null}
      </main>
    </div>
  );
}
