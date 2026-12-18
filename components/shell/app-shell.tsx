"use client";

import { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useSearchParams } from "next/navigation";
import { signOut } from "next-auth/react";
import { motion } from "motion/react";
import {
  LayoutDashboard, Users, CalendarCheck, Plane, ShieldCheck, FileCheck2,
  ScrollText, Settings, Menu, LogOut, KeyRound, FolderKanban, Shield,
  UserCircle, Moon, Sun, ClipboardCheck, Radar, HelpCircle, BarChart3,
  ShieldQuestion, Archive, UserPlus,
  Mail, Share2, LifeBuoy, BookOpen, MessagesSquare, CalendarRange, GraduationCap, Car, Siren, FileBarChart, Sparkles, CalendarDays, type LucideIcon,
} from "lucide-react";
import { useTheme } from "next-themes";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { UserAvatar } from "@/components/shared/user-avatar";
import { NotificationBell } from "@/components/shell/notification-bell";
import { cn } from "@/lib/utils";

export interface NavItem {
  href: string;
  label: string;
  icon: string;
}

const ICONS: Record<string, LucideIcon> = {
  dashboard: LayoutDashboard,
  dailyControl: Radar,
  daily: Radar,
  roster: Users,
  attendance: CalendarCheck,
  leave: Plane,
  compliance: ShieldCheck,
  approvals: ClipboardCheck,
  documents: FileCheck2,
  saved: Archive,
  hiring: UserPlus,
  documentShare: Share2,
  analytics: BarChart3,
  audit: ScrollText,
  settings: Settings,
  projects: FolderKanban,
  admin: Shield,
  me: UserCircle,
  rbac: ShieldQuestion,
  mail: Mail,
  planning: CalendarRange,
  shiftPlan: CalendarDays,
  training: GraduationCap,
  fleet: Car,
  safety: Siren,
  reports: FileBarChart,
  ask: Sparkles,
  helpdesk: LifeBuoy,
  support: MessagesSquare,
  kb: BookOpen,
};

interface AppShellProps {
  user: { name: string; email: string; globalRole: string };
  title: string;
  subtitle?: string;
  nav: NavItem[];
  globalNav: NavItem[];
  /** Endpoint for the notification bell (project or admin alerts feed).
   *  Omit to hide the bell (e.g. the driver portal, which has no approvals). */
  alertsEndpoint?: string;
  children: React.ReactNode;
}

function NavLinks({ nav, globalNav, onNavigate }: { nav: NavItem[]; globalNav: NavItem[]; onNavigate?: () => void }) {
  const pathname = usePathname();
  const search = useSearchParams();
  const tab = search.get("tab");
  const renderItem = (item: NavItem) => {
    const Icon = ICONS[item.icon] ?? LayoutDashboard;
    // A link that names a tab is active only on that tab; a plain link is
    // active on its path when no tab is selected, so Dashboard and Fleet
    // never light up together.
    const [hrefPath, hrefQuery] = item.href.split("?");
    const hrefTab = hrefQuery ? new URLSearchParams(hrefQuery).get("tab") : null;
    const active = hrefTab
      ? pathname === hrefPath && tab === hrefTab
      : (pathname === item.href && !tab) || (item.href.split("/").length > 2 && pathname.startsWith(item.href + "/"));
    return (
      <Link
        key={item.href}
        href={item.href}
        onClick={onNavigate}
        className={cn(
          "relative flex items-center gap-3 rounded-lg px-3 py-2 text-[13px] font-medium transition-colors",
          active
            ? "font-semibold text-[var(--sidebar-accent-foreground)]"
            : "text-[var(--sidebar-foreground)] hover:bg-[var(--sidebar-hover)] hover:text-[var(--sidebar-heading)]"
        )}
      >
        {active ? (
          <motion.span
            layoutId="nav-active"
            className="absolute inset-0 rounded-lg bg-[var(--sidebar-accent)] before:absolute before:inset-y-1.5 before:left-0 before:w-[3px] before:rounded-full before:bg-[var(--sidebar-primary)]"
            transition={{ type: "spring", stiffness: 400, damping: 32 }}
          />
        ) : null}
        <Icon className={cn("relative z-10 size-4 shrink-0", active ? "text-[var(--sidebar-primary)]" : "text-[var(--sidebar-muted)]")} />
        <span className="relative z-10">{item.label}</span>
      </Link>
    );
  };

  return (
    <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-3 py-3">
      {nav.map(renderItem)}
      {globalNav.length ? (
        <>
          <div className="mt-4 mb-1 px-3 text-[10px] font-semibold uppercase tracking-wider text-[var(--sidebar-muted)]">
            Workspace
          </div>
          {globalNav.map(renderItem)}
        </>
      ) : null}
    </nav>
  );
}

function SidebarHeader({ subtitle }: { subtitle?: string }) {
  return (
    <div className="flex items-center gap-3 border-b border-[var(--sidebar-border)] px-5 py-4">
      <div className="rounded-lg bg-white p-1.5">
        <Image src="/logo.png" alt="JSAN Consulting" width={172} height={56} className="h-6 w-auto" priority />
      </div>
      <div className="min-w-0">
        <div className="truncate text-sm font-bold text-[var(--sidebar-heading)]">OpsDesk</div>
        {subtitle ? <div className="truncate text-[11px] text-[var(--sidebar-muted)]">{subtitle}</div> : null}
      </div>
    </div>
  );
}

function UserMenu({ user }: { user: AppShellProps["user"] }) {
  const { theme, setTheme } = useTheme();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="flex w-full items-center gap-3 border-t border-[var(--sidebar-border)] px-4 py-3 text-left transition-colors hover:bg-[var(--sidebar-hover)]">
          <UserAvatar name={user.name} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-semibold text-[var(--sidebar-heading)]">{user.name}</span>
            <span className="block truncate text-[11px] text-[var(--sidebar-muted)]">{user.email}</span>
          </span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-56">
        <DropdownMenuLabel className="text-xs text-muted-foreground">
          Signed in as {user.email}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
          {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
          {theme === "dark" ? "Light mode" : "Dark mode"}
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href="/change-password">
            <KeyRound className="size-4" /> Change password
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          onClick={() => signOut({ callbackUrl: "/login" })}
        >
          <LogOut className="size-4" /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function AppShell({ user, title, subtitle, nav, globalNav, alertsEndpoint, children }: AppShellProps) {
  const [open, setOpen] = useState(false);
  const today = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

  return (
    <div className="flex min-h-dvh w-full">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-[var(--sidebar-border)] bg-[var(--sidebar)] lg:flex">
        <SidebarHeader subtitle={subtitle} />
        <NavLinks nav={nav} globalNav={globalNav} />
        <UserMenu user={user} />
      </aside>

      {/* Main column */}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-60">
        {/* Mobile top bar */}
        <header className="sticky top-0 z-20 flex items-center gap-2 border-b bg-background/85 px-4 py-2.5 backdrop-blur lg:hidden">
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Open menu">
                <Menu className="size-5" />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-72 border-0 bg-[var(--sidebar)] p-0">
              <SheetTitle className="sr-only">Navigation</SheetTitle>
              <div className="flex h-full flex-col">
                <SidebarHeader subtitle={subtitle} />
                <NavLinks nav={nav} globalNav={globalNav} onNavigate={() => setOpen(false)} />
                <UserMenu user={user} />
              </div>
            </SheetContent>
          </Sheet>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-bold">{title}</div>
          </div>
          <NotificationBell alertsEndpoint={alertsEndpoint} />
          <Image src="/logo.png" alt="JSAN" width={172} height={56} className="h-5 w-auto rounded bg-white p-0.5" />
        </header>

        {/* Desktop top bar */}
        <header className="sticky top-0 z-20 hidden items-center gap-3 border-b bg-background/85 px-6 py-2.5 backdrop-blur lg:flex">
          <div className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
            <CalendarCheck className="size-4" />
            {today}
          </div>
          <div className="min-w-0 flex-1 truncate text-sm font-semibold">{title}</div>
          <NotificationBell alertsEndpoint={alertsEndpoint} />
          <Button variant="ghost" size="icon" aria-label="Help" asChild>
            <a href="mailto:support@jsanconsulting.com">
              <HelpCircle className="size-[18px]" />
            </a>
          </Button>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-5 sm:px-6 lg:py-7">
          {children}
        </main>
      </div>
    </div>
  );
}
