import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireAdmin } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { createProjectSchema } from "@/lib/validators";
import {
  Project, Employee, Membership, LeaveRequest, ComplianceControl,
  ComplianceRecord, DocumentModel, PENDING_DOC_QUERY } from "@/lib/models";
import { buildMatrix } from "@/lib/compliance";
import { latestDraws } from "@/lib/surprise";
import { logAudit } from "@/lib/audit";

// Belt-and-suspenders: this list drives roster/shift editing decisions, so it
// must never serve a cached response even if Next's cookie-based dynamic
// detection ever changes underneath us.
export const dynamic = "force-dynamic";

export const GET = withApi(async () => {
  await requireAdmin();
  const projects = await Project.find().sort({ createdAt: 1 });
  const result = [];
  for (const p of projects) {
    const [employees, controls, records, draws, memberCount, pendingLeave, pendingDocs] =
      await Promise.all([
        Employee.find({ projectId: p._id, status: { $ne: "inactive" } }),
        ComplianceControl.find({ projectId: p._id, active: true }),
        ComplianceRecord.find({ projectId: p._id }),
        latestDraws(p._id),
        Membership.countDocuments({ projectId: p._id }),
        LeaveRequest.countDocuments({ projectId: p._id, status: "pending" }),
        DocumentModel.countDocuments({ projectId: p._id, ...PENDING_DOC_QUERY }),
      ]);
    const matrix = buildMatrix(employees.filter((e) => e.status === "active"), controls, records, draws);
    result.push({
      id: p._id.toString(),
      name: p.name,
      slug: p.slug,
      client: p.client,
      country: p.country,
      city: p.city,
      status: p.status,
      description: p.description,
      shiftTemplates: p.shiftTemplates,
      carCount: p.carCount,
      headcount: employees.length,
      memberCount,
      pendingLeave,
      pendingDocs,
      compliance: matrix.totals,
    });
  }
  return NextResponse.json({ projects: result });
});

export const POST = withApi(async (req: Request) => {
  const { session } = await requireAdmin();
  const body = await parseBody(req, createProjectSchema);

  const exists = await Project.findOne({ slug: body.slug });
  if (exists) return jsonError(409, "A project with this slug already exists");

  const project = await Project.create({
    ...body,
    createdBy: new Types.ObjectId(session.id),
  });

  await logAudit({
    projectId: project._id, actorId: session.id, actorName: session.name,
    action: "project.create", entity: "project", entityId: project._id.toString(),
    summary: `Created project ${project.name} (${project.slug})`,
    ip: clientIp(req),
  });
  return NextResponse.json(
    { id: project._id.toString(), slug: project.slug },
    { status: 201 }
  );
});
