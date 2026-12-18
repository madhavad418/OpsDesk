import { test } from "node:test";
import assert from "node:assert/strict";
import { planImport } from "../scripts/import-daily.mjs";

const project = { _id: "demo", timezone: "Europe/Madrid" };
const employees = [{ ldap: "test", _id: "one" }];
const row = {
  type: "attendance",
  date: "2025-01-01",
  ldap: "TEST",
  status: "present",
  checkIn: "08:00",
  checkOut: "17:00",
};
test("import preserves all existing marks and skips duplicates", () => {
  const existing = [{ employeeId: "one", date: row.date, status: "absent" }];
  const next = { ...row, date: "2025-01-02" };
  const result = planImport([row, next, next], project, employees, existing);
  assert.equal(result.skipped, 2);
  assert.equal(result.attendance.length, 1);
  assert.equal(result.attendance[0].shiftHours, 9);
  assert.equal(result.attendance[0].approvalStatus, "pending");
  assert.equal(existing[0].status, "absent");
});
test("ambiguous LDAP, future dates and unexpected fields block import", () => {
  assert.deepEqual(planImport([row], project, [...employees, ...employees], []).invalid, [1]);
  assert.deepEqual(
    planImport(
      [
        { ...row, date: "2099-01-01" },
        { ...row, extra: 1 },
      ],
      project,
      employees,
      [],
    ).invalid,
    [1, 2],
  );
});
test("historical references are stable and imported as closed", () => {
  const entry = {
    type: "request",
    reference: "001",
    outcome: "resolved",
    text: "Day off",
    ldap: "test",
    date: row.date,
  };
  const read = () => planImport([entry], project, employees, []).history[0];
  assert.equal(String(read()._id), String(read()._id));
  assert.equal(read().stage, "Closed");
});
