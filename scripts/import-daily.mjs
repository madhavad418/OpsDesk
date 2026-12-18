// Explicit, offline export only. No calls to the former service.
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import mongoose from "mongoose";
import { z } from "zod";
import { workedHours } from "../lib/shift.ts";
import { projectClock } from "../lib/daily-rules.ts";

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const base = z.object({ ldap: z.string().trim().min(1).toLowerCase(), date: z.iso.date() });
const rowSchema = z.discriminatedUnion("type", [
  base
    .extend({
      type: z.literal("attendance"),
      status: z.enum(["present", "late", "absent", "week_off", "half_day", "leave"]),
      checkIn: time.optional(),
      checkOut: time.optional(),
      shift: z.string().max(80).optional(),
      notes: z.string().max(1500).optional(),
    })
    .strict(),
  base
    .extend({
      type: z.literal("request"),
      reference: z.string().trim().min(1).max(100),
      text: z.string().trim().min(1).max(1500),
      outcome: z.string().trim().min(1).max(120),
    })
    .strict(),
]);

export function planImport(input, project, employees, existing, now = new Date()) {
  const today = projectClock(now, project.timezone || "Europe/Madrid").date;
  const staff = new Map();
  for (const e of employees) {
    const key = e.ldap?.trim().toLowerCase();
    if (key) staff.set(key, staff.has(key) ? null : e._id);
  }
  const seen = new Set(existing.map((e) => String(e.employeeId) + "|" + e.date));
  const requests = new Set();
  const result = { attendance: [], history: [], skipped: 0, invalid: [] };
  if (!Array.isArray(input)) throw new Error("Expected a JSON array");
  for (const [index, raw] of input.entries()) {
    const parsed = rowSchema.safeParse(raw);
    if (!parsed.success || !staff.get(parsed.data.ldap) || parsed.data.date >= today) {
      result.invalid.push(index + 1);
      continue;
    }
    const { ldap, type, date, ...values } = parsed.data;
    const employeeId = staff.get(ldap);
    const common = { projectId: project._id, employeeId, date, updatedAt: now, createdAt: now, __v: 0 };
    if (type === "attendance") {
      const key = String(employeeId) + "|" + date;
      if (seen.has(key)) {
        result.skipped++;
        continue;
      }
      if (
        (values.checkOut && (!values.checkIn || values.checkOut === values.checkIn)) ||
        (values.checkIn && ["absent", "leave", "week_off"].includes(values.status))
      ) {
        result.invalid.push(index + 1);
        continue;
      }
      seen.add(key);
      const hours = workedHours(values.checkIn, values.checkOut);
      result.attendance.push({
        ...common,
        ...values,
        source: "historical-import",
        approvalStatus: "pending",
        ...(hours == null ? {} : { shiftHours: hours }),
      });
    } else {
      const hash = createHash("sha256")
        .update(String(project._id) + "|daily|" + values.reference)
        .digest("hex")
        .slice(0, 24);
      if (requests.has(hash)) {
        result.invalid.push(index + 1);
        continue;
      }
      requests.add(hash);
      result.history.push({
        ...common,
        _id: new mongoose.Types.ObjectId(hash),
        kind: "Historical request",
        text: values.reference + " · " + values.outcome + " · " + values.text,
        creator: "import",
        stage: "Closed",
        archived: false,
        votes: {},
        history: [{ actor: "Historical import", action: "imported", at: now }],
      });
    }
  }
  return result;
}

async function main() {
  const [slug, file, flag, ...extra] = process.argv.slice(2);
  if (!slug || !file || extra.length || (flag && flag !== "--apply") || !process.env.MONGODB_URI)
    throw new Error("Provide MONGODB_URI, project slug and JSON file. Optional --apply commits inserts.");
  const input = JSON.parse(await readFile(file, "utf8"));
  const client = new mongoose.mongo.MongoClient(process.env.MONGODB_URI);
  try {
    const db = client.db();
    const project = await db
      .collection("projects")
      .findOne({ slug, status: "active" }, { projection: { timezone: 1 } });
    if (!project) throw new Error("Active project missing");
    const projectId = project._id;
    const [staff, existing] = await Promise.all([
      db
        .collection("employees")
        .find({ projectId }, { projection: { ldap: 1 } })
        .toArray(),
      db
        .collection("attendances")
        .find({ projectId }, { projection: { employeeId: 1, date: 1 } })
        .toArray(),
    ]);
    const plan = planImport(input, project, staff, existing);
    const old = await db
      .collection("dailyitems")
      .find({ _id: { $in: plan.history.map((r) => r._id) } }, { projection: { _id: 1 } })
      .toArray();
    const ids = new Set(old.map((r) => String(r._id)));
    const history = plan.history.filter((r) => !ids.has(String(r._id)));
    const counts = {
      attendance: plan.attendance.length,
      requests: history.length,
      skipped: plan.skipped + old.length,
    };
    console.log({ mode: flag ? "apply" : "preview", ...counts, invalidRows: plan.invalid });
    if (plan.invalid.length)
      throw new Error("Fix invalid rows, ambiguous LDAPs or non-historical dates before import.");
    if (!flag || (!history.length && !plan.attendance.length)) return;
    await client.withSession((session) =>
      session.withTransaction(async () => {
        if (plan.attendance.length)
          await db.collection("attendances").insertMany(plan.attendance, { session });
        if (history.length) await db.collection("dailyitems").insertMany(history, { session });
        await db
          .collection("auditlogs")
          .insertOne(
            {
              projectId,
              actorName: "Daily Check import",
              action: "daily.import",
              entity: "daily",
              createdAt: new Date(),
              summary: "Imported historical records",
              meta: counts,
            },
            { session },
          );
      }),
    );
    console.log("Import committed");
  } finally {
    await client.close();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((e) => {
    console.error(e.code || (e.name === "Error" ? e.message : e.name));
    process.exitCode = 1;
  });
