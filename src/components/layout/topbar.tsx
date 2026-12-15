import { AgencySwitcher, type SwitcherWorkspace } from "./agency-switcher";
import { MobileNav } from "./mobile-nav";
import { UserMenu } from "./user-menu";
import { NotificationBell } from "@/features/notifications/components/notification-bell";

/**
 * Top bar. Notifications arrived in Phase 6; global search and quick-create
 * are scheduled as a separate follow-up — no dead buttons.
 */
export function Topbar(props: {
  agencySlug: string;
  agencyName: string;
  workspaces: SwitcherWorkspace[];
  user: { name: string; email: string };
  roleLabel: string;
  permissions: readonly string[];
}) {
  return (
    <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b bg-background/85 px-4 backdrop-blur supports-[backdrop-filter]:bg-background/70 sm:px-6">
      <MobileNav agencySlug={props.agencySlug} agencyName={props.agencyName} permissions={props.permissions} />
      <AgencySwitcher current={props.agencySlug} workspaces={props.workspaces} />
      <div className="ml-auto flex items-center gap-2">
        <NotificationBell agencySlug={props.agencySlug} />
        <UserMenu user={props.user} roleLabel={props.roleLabel} />
      </div>
    </header>
  );
}
