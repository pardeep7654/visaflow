import { cn } from "@/lib/utils";

/** Agency logo, or initials on the brand navy when there is no logo. */
export function AgencyAvatar({ name, logoUrl, className }: { name: string; logoUrl: string | null; className?: string }) {
  if (logoUrl) {
    return (
      // Served by our own authenticated route; next/image adds nothing for tiny logos.
      // eslint-disable-next-line @next/next/no-img-element
      <img src={logoUrl} alt={`${name} logo`} className={cn("size-8 shrink-0 rounded-md bg-white object-contain p-0.5", className)} />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={cn("flex size-8 shrink-0 items-center justify-center rounded-md bg-brand-navy text-[0.68rem] font-bold text-white ring-1 ring-white/10", className)}
    >
      {name.slice(0, 2).toUpperCase()}
    </span>
  );
}
