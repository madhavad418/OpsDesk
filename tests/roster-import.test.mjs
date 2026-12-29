import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import ExcelJS from "exceljs";
import * as shift from "../lib/shift.ts";

// Load the real modules with a stand-in database. Never connect to one.
const require = createRequire(import.meta.url);
function load(file, deps) {
  const code = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  new Function("require", "module", "exports", code)((id) => deps[id] ?? require(id), mod, mod.exports);
  return mod.exports;
}

test("each person's S-codes use their own group's shifts", async () => {
  const oid = (n) => String(n).repeat(24);
  const people = [
    { _id: oid(1), name: "Driver One", ldap: "d1", jobRole: "Driver", cohort: "Cohort 1" },
    { _id: oid(2), name: "Driver Two", ldap: "d2", jobRole: "Driver", cohort: "Cohort 3" }, // group without settings
    { _id: oid(3), name: "Depot One", ldap: "p1", jobRole: "Depot Ops", cohort: "Cohort 2" },
  ];
  let saved = [];
  const models = {
    Employee: { find: () => ({ select: () => ({ lean: async () => people }) }) },
    RosterDay: { bulkWrite: async (ops) => { saved = ops.map((o) => ({ id: o.updateOne.filter.employeeId, ...o.updateOne.update.$set })); } },
  };
  const base = { "./models": models, "./db": { dbConnect: async () => {} }, "./compliance": { todayStr: () => "2027-01-01" }, "./shift": shift };
  const plan = load("lib/roster-plan.ts", base);
  const store = load("lib/roster-store.ts", { ...base, "./roster-plan": plan });
  const book = load("lib/roster-workbook.ts", { ...base, "./roster-plan": plan, "./roster-store": store });

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Roster");
  ws.addRow(["Driver Name", "LDAP", "Type", "Cohort", "Fixed Shift", ...[1, 2, 3, 4].map((d) => new Date(Date.UTC(2027, 0, d)))]);
  ws.addRow(["Driver One", "d1", "Driver", "Cohort 1", "", "S1 08:00", "S2 11:00", "S3 20:00", "S4 23:00 OT"]);
  ws.addRow(["Driver Two", "d2", "Driver", "Cohort 3", "", "S1 08:00", "OFF", "Vacation", "S4 23:00"]);
  ws.addRow(["Depot One", "p1", "Depot", "Cohort 2", "", "S1 07:00", "S2 15:00", "S3 23:00", "OFF"]);
  const project = { _id: oid(9), rosterPlan: { groups: {
    "Driver · Cohort 1": { shifts: ["08:00-17:00", "11:00-20:00", "20:00-05:00", "23:00-08:00"] },
    "Depot Ops · Cohort 2": { shifts: ["07:00-15:30", "15:00-23:30", "23:00-07:30"] },
  } } };
  const res = await book.importRosterWorkbook(project, Buffer.from(await wb.xlsx.writeBuffer()), { id: oid(8) });

  assert.equal(res.matched, 3);
  const of = (n) => saved.filter((s) => s.id === oid(n)).map((s) => s.shift ?? s.kind);
  assert.deepEqual(of(1), ["08:00-17:00", "11:00-20:00", "20:00-05:00", "23:00-08:00"]);
  assert.equal(saved.find((s) => s.id === oid(1) && s.shift === "23:00-08:00").ot, true);
  assert.deepEqual(of(2), ["08:00-17:00", "off", "vacation", "23:00-08:00"]);
  assert.deepEqual(of(3), ["07:00-15:30", "15:00-23:30", "23:00-07:30", "off"]);
});
