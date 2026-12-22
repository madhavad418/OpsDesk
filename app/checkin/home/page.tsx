import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { getDriverSession } from "@/lib/driver-auth";
import { Project } from "@/lib/models";
import { DriverPortal } from "@/components/driver-portal";

export const metadata: Metadata = { title: "My attendance" };

/** Driver main page. All reads and writes go through the same project APIs
 *  as the rest of OpsDesk, so managers see everything straight away. */
export default async function CheckinHome() {
  const session = await getDriverSession();
  if (!session) redirect("/checkin");
  if (session.mustReset) redirect("/checkin/reset");
  const projects = await Project.find({ _id: { $in: session.employees.map((e) => e.projectId) }, status: "active" })
    .select("name slug").lean();
  const records = session.employees.flatMap((e) => {
    const p = projects.find((v) => v._id.equals(e.projectId));
    return p ? [{ slug: p.slug, employeeId: e._id.toString(), project: p.name }] : [];
  });
  if (!records.length)
    return <p className="mx-auto max-w-md p-8 text-center text-sm">No active project is linked to your roster record. Ask your Team Lead.</p>;
  return <DriverPortal records={records} />;
}
