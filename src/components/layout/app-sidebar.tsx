import Link from "next/link";
import { Logo } from "@/components/brand/logo";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SidebarNav } from "./sidebar-nav";

export function SidebarContent({ agencySlug, agencyName }: { agencySlug: string; agencyName: string }) {
  return (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex h-16 items-center border-b border-sidebar-border px-5">
        <Link href={`/${agencySlug}/dashboard`} className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring">
          <Logo inverted />
        </Link>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <div className="px-3 py-5">
          <SidebarNav agencySlug={agencySlug} />
        </div>
      </ScrollArea>
      <div className="border-t border-sidebar-border px-5 py-4">
        <p className="truncate text-xs text-sidebar-muted">Workspace</p>
        <p className="truncate text-sm font-semibold">{agencyName}</p>
      </div>
    </div>
  );
}

export function AppSidebar(props: { agencySlug: string; agencyName: string }) {
  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 lg:block">
      <SidebarContent {...props} />
    </aside>
  );
}
