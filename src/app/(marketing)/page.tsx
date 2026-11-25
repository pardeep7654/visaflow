import Link from "next/link";
import { ArrowRight, Building2, KeyRound, ShieldCheck } from "lucide-react";
import { Logo } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";

const AVAILABLE = [
  {
    icon: Building2,
    title: "Multi-branch agency workspaces",
    body: "Each agency gets an isolated workspace with its own URL, Head Office branch and owner account.",
  },
  {
    icon: ShieldCheck,
    title: "Security first",
    body: "Argon2id passwords, revocable sessions, rate limiting, account lockout and a full audit trail.",
  },
  {
    icon: KeyRound,
    title: "Role-based access",
    body: "Owners, admins, branch managers, counsellors, accountants and document executives — each sees what they need.",
  },
];

const ROADMAP = [
  "Lead capture, assignment & pipeline",
  "Student profiles & visa applications",
  "Secure document vault with expiry alerts",
  "Follow-ups, tasks, invoices & receipts",
  "WhatsApp Business inbox & templates",
  "AI summaries with human review",
];

export default function HomePage() {
  return (
    <div className="min-h-dvh">
      <header className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5">
        <Logo />
        <nav className="flex items-center gap-2">
          <Button asChild variant="ghost">
            <Link href="/login">Sign in</Link>
          </Button>
          <Button asChild>
            <Link href="/register">Start free trial</Link>
          </Button>
        </nav>
      </header>

      <section className="bg-route-grid relative overflow-hidden bg-brand-navy text-white">
        <div className="mx-auto max-w-6xl px-5 py-20 sm:py-28">
          <p className="text-xs font-semibold tracking-[0.18em] text-brand-gold uppercase">
            Early access · Punjab · Haryana · Chandigarh
          </p>
          <h1 className="mt-4 max-w-3xl text-4xl leading-[1.1] font-bold sm:text-5xl">
            The operating system for immigration &amp; study-abroad consultants.
          </h1>
          <p className="mt-5 max-w-2xl text-lg text-white/70">
            One secure workspace for your enquiries, students, visa files, documents and payments — built for how
            agencies across North India actually work.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button asChild size="lg" className="h-11 bg-white px-5 text-brand-navy hover:bg-white/90">
              <Link href="/register">
                Create your agency <ArrowRight />
              </Link>
            </Button>
            <Button asChild size="lg" variant="ghost" className="h-11 px-5 text-white hover:bg-white/10 hover:text-white">
              <Link href="/login">I already have an account</Link>
            </Button>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-5 py-16">
        <h2 className="text-sm font-semibold tracking-wider text-primary uppercase">Available today</h2>
        <div className="mt-6 grid gap-4 md:grid-cols-3">
          {AVAILABLE.map(({ icon: Icon, title, body }) => (
            <div key={title} className="rounded-xl border bg-card p-6 shadow-xs">
              <span className="flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Icon className="size-5" aria-hidden="true" />
              </span>
              <h3 className="mt-4 font-semibold">{title}</h3>
              <p className="mt-1.5 text-sm text-muted-foreground">{body}</p>
            </div>
          ))}
        </div>

        <h2 className="mt-14 text-sm font-semibold tracking-wider text-primary uppercase">Rolling out next</h2>
        <ul className="mt-5 grid gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          {ROADMAP.map((item) => (
            <li key={item} className="flex items-center gap-2.5 text-sm text-muted-foreground">
              <span className="size-1.5 rounded-full bg-brand-gold" aria-hidden="true" />
              {item}
            </li>
          ))}
        </ul>
      </section>

      <footer className="border-t">
        <div className="mx-auto max-w-6xl px-5 py-6 text-xs text-muted-foreground">
          © {new Date().getFullYear()} VisaFlow CRM
        </div>
      </footer>
    </div>
  );
}
