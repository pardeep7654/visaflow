import Link from "next/link";
import { FileCheck2, ShieldCheck, Users } from "lucide-react";
import { Logo } from "@/components/brand/logo";

const POINTS = [
  { icon: Users, title: "Every enquiry, owned", body: "Leads from walk-ins, calls and campaigns land with the right counsellor." },
  { icon: FileCheck2, title: "Files that move", body: "Track each application from documents pending to visa approved." },
  { icon: ShieldCheck, title: "Client data, protected", body: "Agency-isolated data, private document storage and full audit trails." },
];

export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <aside className="bg-route-grid relative hidden overflow-hidden bg-brand-navy p-10 text-white lg:flex lg:flex-col">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -bottom-24 size-[28rem] rounded-full bg-[radial-gradient(closest-side,oklch(0.49_0.2_264/0.45),transparent)]"
        />
        <Link href="/" className="relative w-fit">
          <Logo inverted />
        </Link>
        <div className="relative mt-auto max-w-md">
          <p className="mb-3 text-xs font-semibold tracking-[0.18em] text-brand-gold uppercase">
            For immigration &amp; study-abroad agencies
          </p>
          <h2 className="text-3xl leading-tight font-bold">
            Run your consultancy from enquiry to visa stamp.
          </h2>
          <ul className="mt-8 grid gap-5">
            {POINTS.map(({ icon: Icon, title, body }) => (
              <li key={title} className="flex gap-3.5">
                <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-white/8 ring-1 ring-white/10">
                  <Icon className="size-4.5 text-sidebar-primary" aria-hidden="true" />
                </span>
                <span>
                  <span className="block text-sm font-semibold">{title}</span>
                  <span className="block text-sm text-white/65">{body}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative mt-12 text-xs text-white/45">
          Built for consultants across Punjab, Haryana &amp; Chandigarh.
        </p>
      </aside>

      <main className="flex flex-col px-5 py-8 sm:px-10">
        <Link href="/" className="mb-10 w-fit lg:hidden">
          <Logo />
        </Link>
        <div className="mx-auto flex w-full max-w-[26rem] flex-1 flex-col justify-center">{children}</div>
      </main>
    </div>
  );
}
