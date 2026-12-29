import { redirect } from "next/navigation";
import { requireProjectAccess, HttpError } from "@/lib/authz";
import { Employee } from "@/lib/models";
import { ROLE_HIDDEN_TABS, type Permission } from "@/lib/constants";
import { AppShell, type NavItem } from "@/components/shell/app-shell";
import { ReportTick } from "@/components/shared/report-tick";
import { auth } from "@/lib/auth";

const NAV_DEF: { href: string; label: string; icon: string; permission: Permission | Permission[] }[] = [
  // Order follows the OpsDesk guidebook: Dashboard, Operations, People,
  // Roster, Attendance, Compliance, Training, Fleet, Safety ... Reports. The
  // dashboard tabs are addressed by ?tab= so the sidebar can deep-link them.
  { href: "analytics", label: "Dashboard", icon: "dashboard", permission: "view:analytics" },
  // Operations (Daily Control) is hidden from the sidebar — still reachable at analytics?tab=daily.
  { href: "planning", label: "Auto-Assign Shift Plan", icon: "planning", permission: "view:roster" },
  { href: "shift-plan", label: "Shift Roster Plan", icon: "shiftPlan", permission: "view:roster" },
  { href: "roster", label: "Team & Roster", icon: "roster", permission: "view:roster" },
  { href: "hiring", label: "Hiring", icon: "hiring", permission: "view:roster" },
  { href: "attendance", label: "Attendance", icon: "attendance", permission: "view:attendance" },
  { href: "daily-check", label: "Daily Check", icon: "daily", permission: ["manage:daily", "review:hr", "review:operations", "manage:project"] },
  { href: "leave", label: "Leave", icon: "leave", permission: "view:leave" },
  { href: "compliance", label: "Compliance", icon: "compliance", permission: "view:compliance" },
  { href: "training", label: "Training", icon: "training", permission: "view:compliance" },
  { href: "analytics?tab=fleet", label: "Fleet", icon: "fleet", permission: "view:roster" },
  { href: "safety", label: "Safety", icon: "safety", permission: "view:roster" },
  {
    href: "approvals", label: "Approvals", icon: "approvals",
    permission: ["manage:leave", "manage:documents", "approve:attendance", "approve:compliance"],
  },
  { href: "helpdesk", label: "Helpdesk", icon: "helpdesk", permission: "manage:helpdesk" },
  { href: "documents", label: "Documents", icon: "documents", permission: "view:documents" },
  { href: "saved", label: "Saved Docs, Emails, MOM", icon: "saved", permission: "view:documents" },
  { href: "document-share", label: "Document Share", icon: "documentShare", permission: "view:shared-documents" },
  // Former dashboard tabs, now reached from the sidebar only.
  { href: "analytics?tab=dashboard", label: "Analytics", icon: "analytics", permission: "view:analytics" },
  { href: "analytics?tab=ask", label: "Ask AI", icon: "ask", permission: "view:analytics" },
  { href: "analytics?tab=schedules", label: "Reports", icon: "reports", permission: "view:analytics" },
  { href: "audit", label: "Audit log", icon: "audit", permission: "view:audit" },
  { href: "settings", label: "Settings", icon: "settings", permission: "manage:project" },
];

export default async function ProjectLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const session = await auth();
  if (!session?.user) redirect(`/login?next=/p/${slug}/analytics`);
  if (session.user.mustChangePassword) redirect("/change-password");

  let ctx;
  try {
    ctx = await requireProjectAccess(slug);
  } catch (err) {
    if (err instanceof HttpError && err.status === 401) redirect("/login");
    // Members without management access (e.g. drivers) belong in their portal.
    redirect("/");
  }
  const { project, role, user, can, permissions } = ctx;

  if (role !== "ADMIN" && !permissions.length) redirect("/me");

  const hasPermission = (p: Permission | Permission[]) =>
    Array.isArray(p) ? p.some((perm) => can(perm)) : can(p);

  const hidden = role === "ADMIN" ? [] : ROLE_HIDDEN_TABS[role] ?? [];
  const nav: NavItem[] = NAV_DEF.filter((n) => hasPermission(n.permission) && !hidden.includes(n.href)).map((n) => ({
    href: `/p/${project.slug}/${n.href}`,
    label: n.label,
    icon: n.icon,
  }));

  const globalNav: NavItem[] = [{ href: "/projects", label: "All projects", icon: "projects" }];
  if (user.globalRole === "ADMIN") {
    globalNav.push({ href: "/admin", label: "Admin console", icon: "admin" });
  }
  const ownEmployee = await Employee.findOne({ email: user.email });
  if (ownEmployee) globalNav.push({ href: "/me", label: "My portal", icon: "me" });

  return (
    <AppShell
      user={{ name: user.name, email: user.email, globalRole: user.globalRole }}
      title={project.name}
      subtitle={project.name}
      nav={nav}
      globalNav={globalNav}
      // The alerts API needs view:dashboard; polling it without that (e.g. a client login) just 403s.
      alertsEndpoint={can("view:dashboard") ? `/api/projects/${project.slug}/alerts` : undefined}
    >
      {can("view:dashboard") ? <ReportTick slug={project.slug} /> : null}
      {children}
    </AppShell>
  );
}
