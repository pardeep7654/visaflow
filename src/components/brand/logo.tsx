import { cn } from "@/lib/utils";

/**
 * VisaFlow mark: a "V" drawn as a flight path rising out of a rounded stamp,
 * with a gold waypoint — the journey from enquiry to approved visa.
 */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={cn("size-8 shrink-0", className)}>
      <rect width="32" height="32" rx="9" fill="oklch(0.49 0.2 264)" />
      <path
        d="M8 10.5 L15 22 L24.5 8.5"
        fill="none"
        stroke="white"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="24.5" cy="8.5" r="2.6" fill="oklch(0.78 0.14 72)" />
    </svg>
  );
}

export function Logo({ className, inverted = false }: { className?: string; inverted?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoMark />
      <span
        className={cn(
          "text-[1.05rem] font-bold tracking-tight",
          inverted ? "text-white" : "text-foreground",
        )}
      >
        Visa<span className={inverted ? "text-sidebar-primary" : "text-primary"}>Flow</span>
      </span>
    </span>
  );
}
