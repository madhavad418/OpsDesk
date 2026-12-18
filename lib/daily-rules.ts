export const topics = [
  "Shift change",
  "Day off",
  "Overtime",
  "Partial shift",
  "Issue",
  "Payroll",
  "Pleo card",
  "Document request",
  "Attendance correction",
  "Other",
  "Document",
  "Announcement",
  "Poll",
] as const;
export type Topic = (typeof topics)[number] | "Historical request";
export const broadcast = (kind: Topic) => kind === "Announcement" || kind === "Poll";
export const rosterChange = (kind: Topic) => ["Shift change", "Day off", "Overtime"].includes(kind);
export function insideDepot(
  site: { lat: number; lng: number; radius: number },
  lat: number,
  lng: number,
  accuracy: number,
) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((lat - site.lat) * rad) / 2) ** 2 +
    Math.cos(lat * rad) * Math.cos(site.lat * rad) * Math.sin(((lng - site.lng) * rad) / 2) ** 2;
  return accuracy <= site.radius && 12742000 * Math.asin(Math.sqrt(Math.min(1, h))) <= site.radius;
}
export function mayReview(
  stage: string,
  actor: string,
  owner: boolean,
  hrBy: string | undefined,
  hr: boolean,
  ops: boolean,
) {
  if (owner) return false;
  return stage === "HR" ? hr : stage === "Operations" && ops && actor !== hrBy;
}
export function projectClock(now: Date, timeZone: string) {
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(now);
  return { date, time };
}
