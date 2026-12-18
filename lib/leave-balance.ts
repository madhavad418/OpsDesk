import { Types } from "mongoose";
import { LeaveRequest, LeaveCategory, type IEmployee } from "./models";

export interface LeaveBalance {
  umbrella: number | null;
  used: number;
  remaining: number | null; // null = unlimited (no umbrella configured)
}

/** Days already committed against the umbrella: pending + approved requests
 *  that either (a) reference a Leave Category with a real per-year day quota
 *  (in practice just Annual Vacation), or (b) predate Leave Categories
 *  (no categoryId) and have legacy type !== "unpaid" — preserving old
 *  behavior for historical records. Rejected and cancelled requests are
 *  excluded automatically — balance is derived from live request status,
 *  never a separately-stored counter that could drift. */
async function usedDays(employeeId: Types.ObjectId, quotaCategoryIds: Types.ObjectId[]): Promise<number> {
  const rows = await LeaveRequest.aggregate<{ _id: null; total: number }>([
    {
      $match: {
        employeeId,
        status: { $in: ["pending", "approved"] },
        $or: [
          { categoryId: { $in: quotaCategoryIds } },
          { categoryId: { $exists: false }, type: { $ne: "unpaid" } },
        ],
      },
    },
    { $group: { _id: null, total: { $sum: "$days" } } },
  ]);
  return rows[0]?.total ?? 0;
}

export async function computeLeaveBalance(
  employee: Pick<IEmployee, "_id" | "leaveUmbrella" | "projectId">
): Promise<LeaveBalance> {
  const quotaCategoryIds = await LeaveCategory.find({
    projectId: employee.projectId,
    annualQuotaDays: { $ne: null },
  }).distinct("_id");
  const used = await usedDays(employee._id, quotaCategoryIds);
  const umbrella = employee.leaveUmbrella ?? null;
  return { umbrella, used, remaining: umbrella === null ? null : umbrella - used };
}

/** Balance for many employees at once (roster list, leave-request dropdown)
 *  — one aggregate query instead of N. */
export async function computeLeaveBalances(
  employees: Pick<IEmployee, "_id" | "leaveUmbrella" | "projectId">[]
): Promise<Map<string, LeaveBalance>> {
  const ids = employees.map((e) => e._id);
  const quotaCategoryIds = ids.length
    ? await LeaveCategory.find({
        projectId: employees[0]?.projectId,
        annualQuotaDays: { $ne: null },
      }).distinct("_id")
    : [];
  const rows = ids.length
    ? await LeaveRequest.aggregate<{ _id: Types.ObjectId; total: number }>([
        {
          $match: {
            employeeId: { $in: ids },
            status: { $in: ["pending", "approved"] },
            $or: [
              { categoryId: { $in: quotaCategoryIds } },
              { categoryId: { $exists: false }, type: { $ne: "unpaid" } },
            ],
          },
        },
        { $group: { _id: "$employeeId", total: { $sum: "$days" } } },
      ])
    : [];
  const usedById = new Map(rows.map((r) => [r._id.toString(), r.total]));
  return new Map(
    employees.map((e) => {
      const id = e._id.toString();
      const used = usedById.get(id) ?? 0;
      const umbrella = e.leaveUmbrella ?? null;
      return [id, { umbrella, used, remaining: umbrella === null ? null : umbrella - used }];
    })
  );
}
