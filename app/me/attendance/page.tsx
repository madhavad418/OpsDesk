import Link from "next/link";
import { getOwnEmployees } from "@/lib/authz";
import { Project } from "@/lib/models";
import { DailyDesk } from "@/components/daily-desk";

export default async function DriverAttendance() {
  const { employees } = await getOwnEmployees();
  const active = employees.filter((e) => e.status === "active");
  const projects = await Project.find({ _id: { $in: active.map((e) => e.projectId) }, status: "active" })
    .select("name slug")
    .lean();
  return (
    <main className="mx-auto max-w-5xl space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">My attendance</h1>
      {!projects.length && (
        <p>
          No active roster is linked to this account.{" "}
          <Link className="inline-block py-1.5 underline" href="/me/support">
            Contact support
          </Link>
        </p>
      )}
      {active.map((e) => {
        const p = projects.find((v) => v._id.equals(e.projectId));
        return (
          p && (
            <section key={String(e._id)} className="space-y-3">
              <p className="text-sm text-muted-foreground">
                <strong className="text-foreground">{e.name}</strong> · {p.name} · {e.jobRole}{" "}
                {e.ldap && " · " + e.ldap}
              </p>
              <DailyDesk slug={p.slug} employeeId={String(e._id)} />
            </section>
          )
        );
      })}
    </main>
  );
}
