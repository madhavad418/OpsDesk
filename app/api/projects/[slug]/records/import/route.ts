import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { recordImportSchema } from "@/lib/validators";
import { Employee, ComplianceControl, ComplianceRecord } from "@/lib/models";
import { logAudit } from "@/lib/audit";

/** Bulk compliance-check import — rows matched to employees by email/name
 *  and to controls by key. HR imports land pending senior review, same as a
 *  manually recorded check. */
export const POST = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, role, can } = await requireProjectAccess(slug, "manage:compliance");
    const body = await parseBody(req, recordImportSchema);

    const [employees, controls] = await Promise.all([
      Employee.find({ projectId: project._id }),
      ComplianceControl.find({ projectId: project._id }),
    ]);
    const empByEmail = new Map(employees.filter((e) => e.email).map((e) => [e.email!.toLowerCase(), e]));
    const empByName = new Map(employees.map((e) => [e.name.toLowerCase(), e]));
    const ctrlByKey = new Map(controls.map((c) => [c.key.toUpperCase(), c]));

    const selfApproves = can("approve:compliance");
    let imported = 0;
    const errors: { row: number; message: string }[] = [];

    for (let i = 0; i < body.rows.length; i++) {
      const row = body.rows[i]!;
      const empKey = row.employee?.trim().toLowerCase();
      const emp = empKey ? (empByEmail.get(empKey) ?? empByName.get(empKey)) : undefined;
      const control = row.controlKey ? ctrlByKey.get(row.controlKey.trim().toUpperCase()) : undefined;
      if (!emp) { errors.push({ row: i + 1, message: `No matching employee for "${row.employee}"` }); continue; }
      if (!control) { errors.push({ row: i + 1, message: `No matching control for "${row.controlKey}"` }); continue; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(row.completedAt ?? "")) {
        errors.push({ row: i + 1, message: `Invalid date "${row.completedAt}" (expected YYYY-MM-DD)` });
        continue;
      }
      const result = (["pass", "fail", "pending"] as const).includes(row.result as "pass" | "fail" | "pending")
        ? (row.result as "pass" | "fail" | "pending")
        : "pass";

      if (control.expiryBased && !/^\d{4}-\d{2}-\d{2}$/.test(row.expiresAt ?? "")) {
        errors.push({ row: i + 1, message: `${control.name} needs an expiresAt column (YYYY-MM-DD)` });
        continue;
      }
      await ComplianceRecord.create({
        projectId: project._id, controlId: control._id, employeeId: emp._id,
        completedAt: row.completedAt, result, note: row.note?.trim() || "Imported via CSV",
        issuedAt: control.expiryBased ? row.completedAt : undefined,
        expiresAt: control.expiryBased ? row.expiresAt : undefined,
        recordedBy: new Types.ObjectId(user.id),
        approvalStatus: selfApproves ? "approved" : "pending",
        approvedBy: selfApproves ? new Types.ObjectId(user.id) : undefined,
        approvedAt: selfApproves ? new Date() : undefined,
      });
      imported++;
    }

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "record.import", entity: "record",
      summary: `Imported compliance CSV: ${imported} records, ${errors.length} skipped${selfApproves ? "" : " (pending senior review)"}`,
      meta: { imported, errors },
      ip: clientIp(req),
    });

    if (imported === 0) return jsonError(400, "No valid rows to import");
    return NextResponse.json({ imported, errors, approvalStatus: selfApproves ? "approved" : "pending" });
  }
);
