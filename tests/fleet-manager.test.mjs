import test from "node:test";
import assert from "node:assert/strict";
import { PROJECT_ROLES, ROLE_LABELS, ROLE_PERMISSIONS, ROLE_HIDDEN_TABS, ROLE_LANDING, skipsHrReview } from "../lib/constants.ts";

test("Fleet Manager can be assigned, and views and edits its three tabs", () => {
  assert.ok(PROJECT_ROLES.includes("FLEET_MANAGER"));
  assert.equal(ROLE_LABELS.FLEET_MANAGER, "Fleet Manager");
  const p = ROLE_PERMISSIONS.FLEET_MANAGER;
  for (const area of ["attendance", "leave", "roster"])
    for (const verb of ["view", "manage"]) assert.ok(p.includes(`${verb}:${area}`), `${verb}:${area}`);
  assert.equal(ROLE_LANDING.FLEET_MANAGER, "attendance");
  for (const tab of ["attendance", "leave", "shift-plan"]) assert.ok(!ROLE_HIDDEN_TABS.FLEET_MANAGER.includes(tab));
});
test("Fleet Manager gets no compliance, document, member, settings or sign-off access", () => {
  const p = ROLE_PERMISSIONS.FLEET_MANAGER;
  for (const x of ["view:compliance", "manage:compliance", "view:documents", "manage:documents",
    "manage:members", "manage:project", "approve:attendance", "review:hr", "view:analytics", "view:audit"])
    assert.ok(!p.includes(x), x);
});
test("only a driver's leave, filed by someone else, can skip HR, and only for the Fleet Manager", () => {
  const as = (role) => ({ id: "me", role, can: (p) => role === "ADMIN" || ROLE_PERMISSIONS[role].includes(p) });
  const driver = { jobRole: "Driver", requestedBy: "driver" };
  assert.equal(skipsHrReview(as("FLEET_MANAGER"), driver), true);
  assert.equal(skipsHrReview(as("FLEET_MANAGER"), { ...driver, jobRole: "Depot Ops" }), false);
  assert.equal(skipsHrReview(as("FLEET_MANAGER"), { ...driver, requestedBy: "me" }), false);
  assert.equal(skipsHrReview(as("FLEET_MANAGER"), {}), false);
  for (const r of [...PROJECT_ROLES.filter((r) => r !== "FLEET_MANAGER"), "ADMIN"])
    assert.equal(skipsHrReview(as(r), driver), false, r);
});
