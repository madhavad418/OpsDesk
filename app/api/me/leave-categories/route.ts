import { NextResponse } from "next/server";
import { getOwnEmployees, requireOwnEmployee } from "@/lib/authz";
import { withApi, jsonError } from "@/lib/api-helpers";
import { LeaveCategory } from "@/lib/models";

/** Categories available to the driver for a new leave request. */
export const GET = withApi(async (req: Request) => {
  const url = new URL(req.url);
  const employeeId = url.searchParams.get("employeeId");

  const { employees } = await getOwnEmployees();
  if (!employees.length) return jsonError(403, "No employee record linked to your account");

  const target = employeeId
    ? (await requireOwnEmployee(employeeId)).employee
    : employees[0];

  const categories = await LeaveCategory.find({ projectId: target.projectId, active: true })
    .sort({ order: 1 })
    .lean();

  return NextResponse.json({
    categories: categories.map((c) => ({
      id: c._id.toString(),
      name: c.name,
      classification: c.classification,
      paidNote: c.paidNote,
      durationNote: c.durationNote,
      hasAnnualQuota: c.hasAnnualQuota,
      annualQuotaDays: c.annualQuotaDays ?? null,
      operationalNote: c.operationalNote ?? "",
    })),
  });
});
