import { redirect } from "next/navigation";
import { Types } from "mongoose";
import { auth } from "@/lib/auth";
import { dbConnect } from "@/lib/db";
import { Employee, Membership } from "@/lib/models";
import { AppShell, type NavItem } from "@/components/shell/app-shell";

export default async function MeLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session?.user) redirect("/login?next=/me");
  if (session.user.mustChangePassword) redirect("/change-password");

  await dbConnect();
  const ownEmployee = await Employee.findOne({ email: session.user.email });
  const memberships = await Membership.find({ userId: new Types.ObjectId(session.user.id) });
  const isAdmin = session.user.globalRole === "ADMIN";

  if (!ownEmployee && !memberships.length && !isAdmin) redirect("/pending");

  const globalNav: NavItem[] = [];
  if (isAdmin || memberships.some((m) => m.role !== "DRIVER")) {
    globalNav.push({ href: "/projects", label: "Management view", icon: "projects" });
  }
  if (isAdmin) globalNav.push({ href: "/admin", label: "Admin console", icon: "admin" });

  return (
    <AppShell
      user={{ name: session.user.name, email: session.user.email, globalRole: session.user.globalRole }}
      title="My portal"
      subtitle="Driver portal"
      nav={[
        { href: "/me", label: "My overview", icon: "me" },
        { href: "/me/attendance", label: "My attendance", icon: "attendance" },
        { href: "/me/support", label: "Support", icon: "support" },
        { href: "/me/kb", label: "Knowledge base", icon: "kb" },
      ]}
      globalNav={globalNav}
    >
      {children}
    </AppShell>
  );
}
