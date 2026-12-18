import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { AppShell } from "@/components/shell/app-shell";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session?.user) redirect("/login?next=/admin");
  if (session.user.mustChangePassword) redirect("/change-password");
  if (session.user.globalRole !== "ADMIN") redirect("/");

  return (
    <AppShell
      user={{ name: session.user.name, email: session.user.email, globalRole: "ADMIN" }}
      title="Admin console"
      subtitle="Admin console"
      nav={[
        { href: "/admin", label: "Overview", icon: "dashboard" },
        { href: "/admin/projects", label: "Projects", icon: "projects" },
        { href: "/admin/users", label: "Users & access", icon: "roster" },
        { href: "/admin/rbac", label: "Roles & permissions", icon: "rbac" },
        { href: "/admin/mail", label: "Email", icon: "mail" },
        { href: "/admin/audit", label: "Global audit", icon: "audit" },
      ]}
      globalNav={[{ href: "/projects", label: "Open a project", icon: "projects" }]}
      alertsEndpoint="/api/admin/alerts"
    >
      {children}
    </AppShell>
  );
}
