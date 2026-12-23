import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import mongoose from "mongoose";
import { z } from "zod";
import * as rules from "../lib/daily-rules.ts";
import * as calendar from "../lib/driver-day.ts";
import * as shift from "../lib/shift.ts";

// Load the actual route against isolated dependencies. Never connect to a database.
const code = ts.transpileModule(readFileSync("app/api/projects/[slug]/daily/route.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

test("roster overrides weekly days off, approved leave overrides overtime", () => {
  const w = { weeklyPattern: Array(7).fill("WO") };
  const plan = { kind: "work", shift: "08:00-17:00", ot: true };
  assert.equal(calendar.driverDay("2026-12-18", w).working, false);
  assert.equal(calendar.driverDay("2026-12-18", w, plan).ot, true);
  assert.equal(calendar.driverDay("2026-12-18", w, plan, true).working, false);
  assert.equal(calendar.driverDay("2026-12-18", w, { kind: "holiday" }).shift, "Public holiday");
});
test("confirmation rejects stale schedules and never creates attendance", async () => {
  const { post, marks, project } = setup();
  const { date } = rules.projectClock(new Date(), project.timezone);
  const body = { action: "confirm", date, ot: false, expectedShift: "09:00-18:00" };
  assert.equal((await post(body)).status, 409);
  assert.equal((await post({ ...body, expectedShift: "08:00-17:00" })).status, 200);
  assert.equal(marks.length, 0);
});
test("driver proof requires an open mark, own evidence and ordered steps", async () => {
  const { post, marks, project, employee } = setup();
  const { date } = rules.projectClock(new Date(), project.timezone);
  const body = { action: "breathRequest", date };
  assert.equal((await post(body)).status, 409);
  await post({ action: "in", reason: "test" });
  assert.equal((await post(body)).status, 409);
  assert.equal((await post({ action: "alertProof", date, documentId: oid() })).status, 400);
  assert.equal((await post({ action: "alertProof", date, documentId: employee._id })).status, 200);
  // The Alertmeter photo itself queues the driver for the depot breathalyzer.
  assert.ok(marks[0].breathRequestedAt);
  assert.equal((await post(body)).status, 409);
  assert.equal(
    (
      await post({
        action: "reviewSafety",
        date,
        employeeId: employee._id,
        alertMeter: "pass",
        breathalyzerValue: 0,
      })
    ).status,
    403,
  );
  assert.equal(marks[0].alertMeter, undefined);
  assert.equal(marks[0].breathalyzerValue, undefined);
});
const oid = () => String(new mongoose.Types.ObjectId());
function setup() {
  const project = { _id: oid(), slug: "demo", status: "active", timezone: "Europe/Madrid" };
  const employee = { _id: oid(), projectId: project._id, status: "active", shiftTiming: "08:00-17:00" };
  const user = { id: oid(), email: "test@example.test", name: "Test" };
  const permissions = new Set();
  const audits = [];
  const items = new Map();
  const marks = [];
  class HttpError extends Error {
    constructor(status, msg) {
      super(msg);
      this.status = status;
    }
  }
  const deps = {
    mongoose,
    zod: { z },
    "@/lib/daily-rules": rules,
    "@/lib/shift": shift,
    "@/lib/driver-day": calendar,
    "@/lib/native-mode": { nativeMode: () => true },
    "@/lib/authz": {
      HttpError,
      requireOwnEmployee: async (id) => {
        if (id !== employee._id) throw new HttpError(404, "missing");
        return { employee, user };
      },
      requireProjectAccess: async () => ({ project, user, can: (p) => permissions.has(p), role: "Test" }),
    },
    "@/lib/api-helpers": {
      withApi:
        (fn) =>
        async (...args) => {
          try {
            return await fn(...args);
          } catch (e) {
            if (!e.status) throw e;
            return new Response(null, { status: e.status });
          }
        },
      parseBody: async (req, schema) => schema.parse(await req.json()),
      jsonError: (status, error) => Response.json({ error }, { status }),
    },
    "@/lib/models": {
      Project: { findOne: (q) => (q.slug === project.slug && q._id === employee.projectId ? project : null) },
      Employee: {
        exists: (q) => q._id === employee._id && q.projectId === project._id && q.status === "active",
      },
      Attendance: {
        findOne: (q) =>
          q.date
            ? marks.find((m) => m.date === q.date && m.employeeId === q.employeeId && !m.checkOut)
            : { sort: () => marks.find((m) => !m.checkOut) },
        updateOne: async (q, u) => {
          const m = marks.find((m) => (q._id !== undefined ? m._id === q._id : m.date === q.date));
          Object.assign(m, u.$set);
          return { modifiedCount: 1 };
        },
        exists: () => marks.length > 0,
        create: async (input) => {
          const id = oid();
          const mark = { ...input, id, _id: id };
          marks.push(mark);
          return mark;
        },
        find: () => ({ lean: () => marks }),
      },
      DocumentModel: {
        findOne: async (q) =>
          q._id === employee._id && q.employeeId === employee._id && String(q.uploadedBy) === user.id
            ? { _id: q._id }
            : null,
      },
      LeaveRequest: { exists: () => false },
      RosterDay: { findOne: () => null },
    },
    "@/lib/daily-items": {
      ShiftConfirmation: { findOneAndUpdate: async () => ({ id: oid() }) },
      DailyItem: {
        create: async (input) => {
          const doc = {
            ...input,
            id: oid(),
            __v: 0,
            save: async () => {
              doc.__v++;
            },
          };
          items.set(doc.id, doc);
          return doc;
        },
        findOne: async (q) => (items.get(q._id)?.projectId === q.projectId ? items.get(q._id) : null),
      },
    },
    // Driver portal and no-transaction fallback: same own-record rule, and
    // the work simply runs (there is no real database here).
    "@/lib/driver-auth": {
      requireSelf: async (id) => {
        if (id !== employee._id) throw new HttpError(404, "missing");
        return { employee, user };
      },
    },
    "@/lib/atomic": { runAtomic: async (work) => work() },
    "@/lib/notify": { notifyStaff: async () => {} },
    "@/lib/team-shift-sync": { syncTeamShiftsFromAttendance: async () => {} },
    "@/lib/audit": { logAudit: async (entry) => audits.push(entry) },
    "@/lib/compliance": {
      addDays: (date, n) => new Date(Date.parse(date) + n * 86400000).toISOString().slice(0, 10),
    },
  };
  const api = {};
  new Function("require", "exports", code)((name) => deps[name], api);
  async function post(body, who = employee._id, slug = "demo") {
    return api.POST(
      new Request("https://example.test/daily" + (who ? "?employee=" + who : ""), {
        method: "POST",
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ slug }) },
    );
  }
  return { project, user, permissions, post, items, marks, audits, employee };
}
test("worker cannot use another identity, project, admin controls or broadcast", async () => {
  const { post, items } = setup();
  assert.equal((await post({ action: "in" }, oid())).status, 404);
  assert.equal((await post({ action: "in" }, undefined, "other")).status, 403);
  assert.equal((await post({ action: "depot", site: { lat: 1, lng: 1, radius: 50 } })).status, 403);
  assert.equal(
    (await post({ action: "create", kind: "Announcement", date: "2026-12-18", text: "hi" })).status,
    403,
  );
  assert.equal(items.size, 0);
});
test("depot enforcement and duplicate check-in guard protect attendance", async () => {
  const { project, post, marks, audits } = setup();
  project.depot = { lat: 40, lng: -3, radius: 100 };
  assert.equal((await post({ action: "in" })).status, 400);
  const body = { action: "in", position: { lat: 40, lng: -3, accuracy: 20 }, reason: "test" };
  assert.equal((await post(body)).status, 200);
  assert.equal((await post(body)).status, 409);
  assert.equal(marks.length, 1);
  assert.equal(marks[0].approvalStatus, "pending");
  assert.equal(marks[0].position, undefined);
  assert.equal(audits.length, 1);
});
test("request follows HR, Operations, archive and restore with version checks", async () => {
  const { post, user, items, permissions, employee } = setup();
  await post({ action: "create", kind: "Day off", employeeId: oid(), date: "2026-12-20", text: "Day off" });
  const row = [...items.values()][0];
  assert.equal(row.employeeId, employee._id);
  const act = (action, version = row.__v) => post({ id: row.id, action, version }, null);
  permissions.add("review:hr");
  assert.equal((await act("approve")).status, 403);
  user.id = oid();
  assert.equal((await act("approve")).status, 200);
  assert.equal(row.stage, "Operations");
  permissions.add("review:operations");
  assert.equal((await act("approve")).status, 403);
  user.id = oid();
  assert.equal((await act("approve", 0)).status, 409);
  assert.equal((await act("approve")).status, 200);
  assert.equal(row.stage, "Approved");
  assert.equal((await act("archive")).status, 403);
  permissions.add("archive:daily");
  await act("archive");
  assert.equal(row.archived, true);
  await act("restore");
  assert.equal(row.archived, false);
  assert.equal(row.history.length, 5);
});

test("late / early check-in and early check-out need a reason, which is saved", async () => {
  const { post, marks, project, employee, audits } = setup();
  const { date, time } = rules.projectClock(new Date(), project.timezone);
  const now = Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  const hm = (m) => { const x = ((m % 1440) + 1440) % 1440; return `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`; };

  // 3 hours early: refused with the minutes, nothing saved, then saved with the reason.
  employee.shiftTiming = `${hm(now + 180)}-${hm(now + 180 + 540)}`;
  let res = await post({ action: "in" });
  assert.equal(res.status, 428);
  const ask = await res.json();
  assert.equal(ask.need, "checkInReason");
  assert.equal(ask.kind, "early");
  assert.equal(ask.minutes, 180);
  assert.equal(marks.length, 0);
  assert.equal((await post({ action: "in", reason: "Asked to come early" })).status, 200);
  assert.equal(marks[0].checkInOffsetMinutes, -180);
  assert.equal(marks[0].checkInReason, "Asked to come early");

  // Checking out after 2 hours: refused until a reason is given.
  const open = marks[0];
  if (now >= 121) open.checkIn = hm(now - 120);
  else { open.date = rules.projectClock(new Date(Date.now() - 86400000), project.timezone).date; open.checkIn = hm(now - 120); }
  res = await post({ action: "out" });
  assert.equal(res.status, 428);
  const out = await res.json();
  assert.equal(out.need, "earlyCheckOutReason");
  assert.equal(out.workedMinutes, 120);
  assert.equal(open.checkOut, undefined);
  assert.equal((await post({ action: "out", reason: "Sent home by Team Lead" })).status, 200);
  assert.equal(open.checkOut, time);
  assert.equal(open.earlyCheckOutWorkedMinutes, 120);
  assert.equal(open.earlyCheckOutReason, "Sent home by Team Lead");
  assert.match(audits.at(-1).summary, /early after 2 h 00 min · reason: Sent home by Team Lead/);
  void date;
});

test("late check-in reports how late", async () => {
  const { post, project, employee, marks } = setup();
  const { time } = rules.projectClock(new Date(), project.timezone);
  const now = Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  const hm = (m) => { const x = ((m % 1440) + 1440) % 1440; return `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`; };
  employee.shiftTiming = `${hm(now - 60)}-${hm(now - 60 + 540)}`;
  const res = await post({ action: "in" });
  const ask = await res.json();
  assert.equal(res.status, 428);
  assert.equal(ask.kind, "late");
  assert.equal(ask.minutes, 60);
  assert.equal((await post({ action: "in", reason: "Traffic" })).status, 200);
  assert.equal(marks[0].checkInOffsetMinutes, 60);
  assert.equal(marks[0].checkInReason, "Traffic");
});
