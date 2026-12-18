import test from "node:test";
import assert from "node:assert/strict";
import { insideDepot, mayReview, projectClock, broadcast, rosterChange } from "../lib/daily-rules.ts";
import { deriveAttendanceStatus, workedHours } from "../lib/shift.ts";
import { nativeMode } from "../lib/native-mode.ts";

test("native is the default even for previously configured projects", () => {
  delete process.env.LEGACY_DAILY_CHECK_PROJECTS;
  assert.equal(nativeMode("waymo-spain"), true);
  process.env.LEGACY_DAILY_CHECK_PROJECTS = "demo, second";
  assert.equal(nativeMode("second"), false);
  assert.equal(nativeMode("waymo-spain"), true);
});
test("reporting date follows Madrid over midnight and DST", () => {
  assert.deepEqual(projectClock(new Date("2026-12-18T23:00Z"), "Europe/Madrid"), {
    date: "2026-12-19",
    time: "00:00",
  });
  assert.deepEqual(projectClock(new Date("2026-06-18T22:05Z"), "Europe/Madrid"), {
    date: "2026-06-19",
    time: "00:05",
  });
});
test("depot rejects distant and low-precision readings", () => {
  const site = { lat: 40, lng: -3, radius: 100 };
  assert.equal(insideDepot(site, 40.0001, -3, 20), true);
  assert.equal(insideDepot(site, 40.01, -3, 20), false);
  assert.equal(insideDepot(site, 40, -3, 200), false);
});
test("two different reviewers are required even with both permissions", () => {
  assert.equal(mayReview("HR", "a", false, undefined, true, false), true);
  assert.equal(mayReview("HR", "a", false, undefined, false, true), false);
  assert.equal(mayReview("Operations", "a", false, "a", true, true), false);
  assert.equal(mayReview("Operations", "b", false, "a", false, true), true);
  for (const stage of ["HR", "Operations", "Approved", "Closed"]) {
    assert.equal(mayReview(stage, "b", true, "a", true, true), false);
    assert.equal(mayReview(stage, "b", false, "a", false, false), false);
  }
});
test("private and public topics are distinct", () => {
  for (const topic of ["Issue", "Document", "Day off", "Partial shift"])
    assert.equal(broadcast(topic), false);
  for (const topic of ["Poll", "Announcement"]) assert.equal(broadcast(topic), true);
  assert.equal(rosterChange("Issue"), false);
  assert.equal(rosterChange("Shift change"), true);
});
test("native marks use existing attendance rules including overnight shifts", () => {
  assert.equal(workedHours("23:00", "08:00"), 9);
  assert.equal(deriveAttendanceStatus("23:00-08:00", "23:00", "08:00"), "present");
  assert.equal(deriveAttendanceStatus("08:00-17:00", "09:30", "17:00"), "late");
  assert.equal(deriveAttendanceStatus("08:00-17:00", "08:00", "10:00"), "half_day");
});
