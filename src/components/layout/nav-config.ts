import {
  BarChart3,
  Bot,
  Building,
  CalendarClock,
  FileStack,
  FolderKanban,
  GraduationCap,
  LayoutDashboard,
  ListChecks,
  MessageCircle,
  Settings,
  UserRoundPlus,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import type { Permission } from "@/lib/permissions";

export type NavItem = {
  label: string;
  /** Path segment under /[agencySlug]/ */
  segment: string;
  icon: LucideIcon;
  /** Roadmap phase in which the module ships. Items are only links once built. */
  phase: number;
  /** Hidden for members without this permission (UX only — pages and actions re-check). */
  permission?: Permission;
};

export type NavGroup = { label: string; items: NavItem[] };

/** Modules that are implemented and routable. Update as phases ship. */
export const AVAILABLE_PHASE = 5;

export const NAV_GROUPS: NavGroup[] = [
  {
    label: "Overview",
    items: [{ label: "Dashboard", segment: "dashboard", icon: LayoutDashboard, phase: 1 }],
  },
  {
    label: "Clients",
    items: [
      { label: "Leads", segment: "leads", icon: UserRoundPlus, phase: 3, permission: "leads:read" },
      { label: "Students", segment: "students", icon: GraduationCap, phase: 3, permission: "students:read" },
      { label: "Applications", segment: "applications", icon: FolderKanban, phase: 4, permission: "applications:read" },
      { label: "Documents", segment: "documents", icon: FileStack, phase: 4, permission: "documents:read" },
    ],
  },
  {
    label: "Work",
    items: [
      { label: "Follow-ups", segment: "follow-ups", icon: CalendarClock, phase: 3, permission: "tasks:manage" },
      { label: "Tasks", segment: "tasks", icon: ListChecks, phase: 5, permission: "tasks:manage" },
      { label: "WhatsApp Inbox", segment: "communication", icon: MessageCircle, phase: 6 },
      { label: "AI Assistant", segment: "ai", icon: Bot, phase: 7 },
    ],
  },
  {
    label: "Business",
    items: [
      { label: "Finance", segment: "finance", icon: Wallet, phase: 5, permission: "payments:read" },
      { label: "Reports", segment: "reports", icon: BarChart3, phase: 5, permission: "reports:view" },
    ],
  },
  {
    label: "Agency",
    items: [
      { label: "Team", segment: "team", icon: Users, phase: 2, permission: "team:read" },
      { label: "Branches", segment: "branches", icon: Building, phase: 2, permission: "branches:read" },
      { label: "Settings", segment: "settings", icon: Settings, phase: 2, permission: "agency:settings" },
    ],
  },
];
