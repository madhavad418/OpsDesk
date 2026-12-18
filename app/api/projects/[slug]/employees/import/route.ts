import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { employeeImportSchema } from "@/lib/validators";
import { Employee } from "@/lib/models";
import { logAudit } from "@/lib/audit";
import { EMPLOYEE_STATUSES, canonicalJobRole, type EmployeeStatus } from "@/lib/constants";

/** Bulk roster import — matched by email when present, else created new.
 *  Existing employees are updated in place (never duplicated); this makes
 *  the import safely re-runnable with an updated spreadsheet. */
export const POST = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:roster");
    const body = await parseBody(req, employeeImportSchema);

    let created = 0;
    let updated = 0;
    const errors: { row: number; message: string }[] = [];

    for (let i = 0; i < body.rows.length; i++) {
      const row = body.rows[i]!;
      if (!row.name?.trim()) {
        errors.push({ row: i + 1, message: "Missing name" });
        continue;
      }
      if (row.status && !(EMPLOYEE_STATUSES as readonly string[]).includes(row.status)) {
        errors.push({ row: i + 1, message: `Invalid status "${row.status}"` });
        continue;
      }
      const email = row.email?.trim().toLowerCase() || undefined;
      const existing = email
        ? await Employee.findOne({ projectId: project._id, email })
        : row.ldap
          ? await Employee.findOne({ projectId: project._id, ldap: row.ldap.trim() })
          : null;

      const fields = {
        name: row.name.trim(),
        email,
        ldap: row.ldap?.trim() || undefined,
        jobRole: row.jobRole?.trim() ? canonicalJobRole(row.jobRole) : "Driver",
        cohort: row.cohort?.trim() || undefined,
        shiftTiming: row.shiftTiming?.trim() || undefined,
        status: (row.status as EmployeeStatus | undefined) || "active",
        phone: row.phone?.trim() || undefined,
        startDate: row.startDate ? new Date(row.startDate) : undefined,
        notes: row.notes?.trim() || undefined,
      };

      if (existing) {
        Object.assign(existing, fields);
        await existing.save();
        updated++;
      } else {
        await Employee.create({ ...fields, projectId: project._id, createdBy: new Types.ObjectId(user.id) });
        created++;
      }
    }

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "employee.import", entity: "employee",
      summary: `Imported roster CSV: ${created} created, ${updated} updated, ${errors.length} skipped`,
      meta: { created, updated, errors },
      ip: clientIp(req),
    });

    if (created === 0 && updated === 0) return jsonError(400, "No valid rows to import");
    return NextResponse.json({ created, updated, errors });
  }
);
