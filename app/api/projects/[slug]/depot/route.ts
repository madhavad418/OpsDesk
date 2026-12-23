import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { z } from "zod";
import { withApi, parseBody, jsonError } from "@/lib/api-helpers";
import { HttpError } from "@/lib/authz";
import { requireSelf } from "@/lib/driver-auth";
import { Attendance, DocumentModel, Employee, Project, Vehicle } from "@/lib/models";
import { CarLog } from "@/lib/car-log";
import { downloadFromGridFS } from "@/lib/gridfs";
import { logAudit } from "@/lib/audit";
import { notifyStaff } from "@/lib/notify";
import { projectClock } from "@/lib/daily-rules";
import { addDays } from "@/lib/compliance";
import { autoDate, currentTemplate, isDepotOps, shiftDrivers, shiftLabel } from "@/lib/depot";

/* Depot tasks (driver portal, Depot Ops specialists only):
 *   GET  ?employee=<own id>&view=breath|cars|keys|register   data for a tab
 *   GET  ?employee=<own id>&photo=<attendance id>            a driver's Alertmeter photo
 *   POST ?employee=<own id>  { action, ... }                  breath / undo / give / return / fix */

type Context = { params: Promise<{ slug: string }> };
const oid = z.string().regex(/^[a-f\d]{24}$/i);

async function scope(req: Request, ctx: Context) {
  const { slug } = await ctx.params;
  const own = new URL(req.url).searchParams.get("employee");
  if (!own || !oid.safeParse(own).success) throw new HttpError(400, "employee is required");
  const { employee } = await requireSelf(own);
  const project = await Project.findOne({ _id: employee.projectId, slug });
  if (!project || project.status !== "active" || employee.status !== "active")
    throw new HttpError(403, "Active project and employee required");
  if (!isDepotOps(employee)) throw new HttpError(403, "Depot tasks are for Depot Ops specialists");
  const tz = project.timezone || "Europe/Madrid";
  const templates = (project.shiftTemplates ?? []).filter(Boolean);
  return { project, employee, tz, templates, ...projectClock(new Date(), tz) };
}

/** Shift + date picked in the UI, or the shift running now. */
function pick(url: URL, templates: string[], today: string, time: string) {
  const asked = url.searchParams.get("shift");
  const template = asked && templates.includes(asked) ? asked : currentTemplate(templates, time) ?? templates[0];
  const d = url.searchParams.get("date");
  const date = d && /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= addDays(today, -1) && d <= addDays(today, 1) ? d : autoDate(template, today, time);
  return { template, date };
}

export const GET = withApi(async (req: Request, ctx: Context) => {
  const { project, employee, tz, templates, date: today, time } = await scope(req, ctx);
  const url = new URL(req.url);
  const projectId = project._id;

  // A driver's Alertmeter photo, for the breathalyzer check.
  const photo = url.searchParams.get("photo");
  if (photo) {
    if (!oid.safeParse(photo).success) return jsonError(400, "Invalid photo");
    const mark = await Attendance.findOne({ _id: photo, projectId, date: { $gte: addDays(today, -2) } }).select("driverProof").lean();
    const doc = mark?.driverProof ? await DocumentModel.findOne({ _id: mark.driverProof, projectId, deletedAt: null }) : null;
    if (!doc || !doc.mime.startsWith("image/")) return jsonError(404, "Photo not found");
    const buffer = await downloadFromGridFS(doc.gridId as Types.ObjectId);
    return new NextResponse(new Uint8Array(buffer), {
      headers: { "Content-Type": doc.mime, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" },
    });
  }

  const view = url.searchParams.get("view") ?? "breath";
  const { template, date } = pick(url, templates, today, time);
  const shifts = templates.map((t) => ({ value: t, label: shiftLabel(templates, t), date: autoDate(t, today, time) }));
  const base = { today, time, template, date, label: shiftLabel(templates, template), shifts, me: employee.name };

  if (view === "breath") {
    const rows = template ? await shiftDrivers(projectId, templates, template, date, tz) : [];
    return Response.json({ ...base, rows });
  }

  if (view === "cars") {
    const [rows, logs, vehicles] = await Promise.all([
      template ? shiftDrivers(projectId, templates, template, date, tz) : [],
      CarLog.find({ projectId, $or: [{ date, shift: template }, { retAt: "" }] }).sort({ createdAt: -1 }).lean(),
      Vehicle.find({ projectId, status: { $ne: "retired" }, plate: { $nin: [null, ""] } }).select("code plate status safetyHold").sort({ code: 1 }).lean(),
    ]);
    const out = new Set(logs.filter((l) => !l.retAt).map((l) => l.car));
    const people = rows.filter((r) => r.state !== "leave").map((r) => {
      const log = logs.find((l) => String(l.employeeId) === r.employeeId && (l.date === date && l.shift === template || !l.retAt));
      return { employeeId: r.employeeId, name: r.name, ldap: r.ldap, cohort: r.cohort, checkIn: r.checkIn, log: log ? carLogOut(log) : null };
    });
    return Response.json({
      ...base, people,
      cars: vehicles.map((v) => ({ code: v.code, plate: v.plate, out: out.has(v.code), blocked: v.safetyHold || v.status !== "operational" ? v.status : undefined })),
    });
  }

  if (view === "keys") {
    const vehicles = await Vehicle.find({ projectId, status: { $ne: "retired" }, plate: { $nin: [null, ""] } }).select("code plate status").sort({ code: 1 }).lean();
    const latest = await CarLog.aggregate([
      { $match: { projectId, car: { $in: vehicles.map((v) => v.code) } } },
      { $sort: { date: -1, createdAt: -1 } },
      { $group: { _id: "$car", log: { $first: "$$ROOT" } } },
    ]);
    const byCar = new Map(latest.map((l) => [l._id as string, l.log]));
    return Response.json({
      ...base,
      keys: vehicles.map((v) => {
        const l = byCar.get(v.code);
        return { code: v.code, plate: v.plate, status: v.status, log: l ? carLogOut(l) : null };
      }),
    });
  }

  if (view === "register") {
    const from = url.searchParams.get("from") || addDays(today, -6);
    const to = url.searchParams.get("to") || today;
    const logs = await CarLog.find({ projectId, date: { $gte: from, $lte: to } }).sort({ date: -1, createdAt: -1 }).limit(2000).lean();
    return Response.json({ ...base, from, to, logs: logs.map(carLogOut) });
  }
  return jsonError(400, "Unknown view");
});

type LogLike = {
  _id: unknown; date: string; cohort?: string | null; shift?: string | null; car: string; plate?: string | null;
  employeeId?: unknown; ldap?: string | null; name?: string | null; givenAt?: string | null; givenBy?: string | null;
  retAt?: string | null; checkedBy?: string | null; key?: string | null; bfl?: string | null; check?: string | null;
  problems?: string[] | null; note?: string | null; fix?: string | null; fixNote?: string | null; fixedAt?: string | null; fixedBy?: string | null;
};
function carLogOut(l: LogLike) {
  return {
    id: String(l._id), date: l.date, cohort: l.cohort ?? "", shift: l.shift ?? "", car: l.car, plate: l.plate ?? "",
    employeeId: l.employeeId ? String(l.employeeId) : "", ldap: l.ldap ?? "", name: l.name ?? "",
    givenAt: l.givenAt ?? "", givenBy: l.givenBy ?? "", retAt: l.retAt ?? "", checkedBy: l.checkedBy ?? "",
    key: l.key ?? "", bfl: l.bfl ?? "", check: l.check ?? "", problems: l.problems ?? [], note: l.note ?? "",
    fix: l.fix ?? "", fixNote: l.fixNote ?? "", fixedAt: l.fixedAt ?? "", fixedBy: l.fixedBy ?? "",
  };
}

const schema = z.object({
  action: z.enum(["breath", "undoBreath", "give", "return", "fix"]),
  /** Attendance mark (breath / undoBreath) or car log (return / fix). */
  id: oid.optional(),
  result: z.enum(["negative", "positive"]).optional(),
  employeeId: oid.optional(),
  date: z.iso.date().optional(),
  shift: z.string().max(20).optional(),
  car: z.string().trim().min(1).max(30).optional(),
  key: z.enum(["Yes", "No"]).optional(),
  bfl: z.enum(["Yes", "No"]).optional(),
  check: z.enum(["OK", "Not OK"]).optional(),
  problems: z.array(z.string().trim().max(60)).max(12).optional(),
  note: z.string().trim().max(500).default(""),
});

export const POST = withApi(async (req: Request, ctx: Context) => {
  const { project, employee, templates, date: today, time } = await scope(req, ctx);
  const b = await parseBody(req, schema);
  const projectId = project._id;
  const me = employee.name;
  const audit = (summary: string, entity: string, entityId: string) => logAudit({
    projectId, actorId: employee._id, actorName: me, actorRole: "Depot Ops",
    action: "depot." + b.action, entity, entityId, summary,
  });
  const conflict = () => jsonError(409, "This changed meanwhile. Refresh and try again.");
  const H = time.replace(/^0/, "");

  if (b.action === "breath" || b.action === "undoBreath") {
    if (!b.id) return jsonError(400, "Pick a driver");
    const base = { _id: b.id, projectId, source: "portal", date: { $gte: addDays(today, -2) } };
    if (b.action === "breath") {
      if (!b.result) return jsonError(400, "Choose Negative or Positive");
      const mark = await Attendance.findOneAndUpdate(
        { ...base, driverProof: { $ne: null }, breathResult: null, breathalyzerValue: null, employeeId: { $ne: employee._id } },
        { $set: {
          breathResult: b.result, breathAt: new Date(), breathBy: me, breathById: employee._id,
          ...(b.result === "negative" ? { breathalyzerValue: 0 } : {}),
        } },
        { returnDocument: "after" },
      );
      if (!mark) return conflict();
      const driver = await Employee.findById(mark.employeeId).select("name").lean();
      if (b.result === "positive") {
        await notifyStaff(projectId, ["manage:attendance", "manage:daily"],
          `🚨 Breathalyzer POSITIVE · ${driver?.name ?? "driver"} · ${mark.date} ${time} (by ${me})`,
          `/p/${project.slug}/daily-check`);
      }
      await audit(`Breathalyzer ${b.result} · ${driver?.name ?? ""} · ${mark.date}`, "attendance", mark.id);
      return Response.json({ ok: true });
    }
    const mark = await Attendance.findOneAndUpdate(
      { ...base, breathResult: { $ne: null }, approvalStatus: "pending", employeeId: { $ne: employee._id } },
      { $unset: { breathResult: "", breathAt: "", breathBy: "", breathById: "", breathalyzerValue: "" } },
    );
    if (!mark) return conflict();
    await audit(`Breathalyzer result undone · ${mark.date}`, "attendance", mark.id);
    return Response.json({ ok: true });
  }

  if (b.action === "give") {
    if (!b.employeeId || !b.car || !b.date || !b.shift || !templates.includes(b.shift)) return jsonError(400, "Pick a driver and a car");
    if (b.date < addDays(today, -1) || b.date > addDays(today, 1)) return jsonError(400, "Pick yesterday, today or tomorrow");
    const [driver, car] = await Promise.all([
      Employee.findOne({ _id: b.employeeId, projectId, status: "active" }).select("name ldap").lean(),
      Vehicle.findOne({ projectId, $or: [{ code: b.car }, { plate: b.car.toUpperCase() }] }).lean(),
    ]);
    if (!driver) return jsonError(404, "Driver not found");
    if (!car || car.status === "retired") return jsonError(404, `No car with key ${b.car}`);
    if (car.safetyHold) return jsonError(409, `Car ${car.code} is on safety hold${car.safetyHoldReason ? `: ${car.safetyHoldReason}` : ""}`);
    if (car.status !== "operational") return jsonError(409, `Car ${car.code} is not operational (${car.status.replace("_", " ")})`);
    const [carOut, hasOne] = await Promise.all([
      CarLog.findOne({ projectId, car: car.code, retAt: "" }).select("name").lean(),
      CarLog.exists({ projectId, employeeId: driver._id, retAt: "" }),
    ]);
    if (carOut) return jsonError(409, `Key ${car.code} is already out with ${carOut.name}`);
    if (hasOne) return jsonError(409, `${driver.name} already has a key`);
    const log = await CarLog.create({
      projectId, date: b.date, shift: b.shift, cohort: shiftLabel(templates, b.shift),
      car: car.code, plate: car.plate, employeeId: driver._id, ldap: driver.ldap, name: driver.name,
      givenAt: H, givenBy: me, givenById: employee._id,
    });
    await audit(`Key ${car.code} given to ${driver.name} · ${b.date}`, "carlog", log.id);
    return Response.json({ ok: true, id: log.id });
  }

  if (b.action === "return") {
    if (!b.id || !b.key || !b.bfl || !b.check) return jsonError(400, "Answer key, BFL and car check");
    if (b.check === "Not OK" && !b.problems?.length && !b.note) return jsonError(400, "Say what is wrong with the car");
    const prev = await CarLog.findOne({ _id: b.id, projectId, retAt: "" });
    if (!prev) return conflict();
    const ret = prev.date === today ? H : `${H} (${today.slice(8, 10)}/${today.slice(5, 7)})`;
    const log = await CarLog.findOneAndUpdate(
      { _id: b.id, projectId, retAt: "" },
      { $set: {
        retAt: ret, returnedAt: new Date(), checkedBy: me, checkedById: employee._id,
        key: b.key, bfl: b.bfl, check: b.check, problems: b.check === "OK" ? [] : b.problems ?? [], note: b.note,
      } },
      { returnDocument: "after" },
    );
    if (!log) return conflict();
    if (b.check === "Not OK" || b.key === "No") {
      await notifyStaff(projectId, ["manage:daily", "manage:attendance"],
        `🔧 Car ${log.car}: ${b.key === "No" ? "key not returned" : "Not OK"}${log.problems.length ? ` (${log.problems.join(", ")})` : ""} · ${log.name} · by ${me}`,
        `/p/${project.slug}/daily-check`);
    }
    await audit(`Key ${log.car} returned by ${log.name} · ${b.check}`, "carlog", log.id);
    return Response.json({ ok: true });
  }

  // fix: a Not OK car has been sorted out.
  if (!b.id) return jsonError(400, "Pick a car record");
  const log = await CarLog.findOneAndUpdate(
    { _id: b.id, projectId, check: "Not OK", fix: { $ne: "Yes" } },
    { $set: { fix: "Yes", fixNote: b.note, fixedAt: `${today} ${H}`, fixedBy: me } },
    { returnDocument: "after" },
  );
  if (!log) return conflict();
  await audit(`Car ${log.car} marked fixed`, "carlog", log.id);
  return Response.json({ ok: true });
});

