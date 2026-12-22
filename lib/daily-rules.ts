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
const COMPASS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
/** Where a driver stands relative to the depot: metres away, whether a
 *  check-in is accepted, how far to walk and in which direction. */
export function depotCheck(
  site: { lat: number; lng: number; radius: number },
  p: { lat: number; lng: number; accuracy: number },
) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((site.lat - p.lat) * rad) / 2) ** 2 +
    Math.cos(p.lat * rad) * Math.cos(site.lat * rad) * Math.sin(((site.lng - p.lng) * rad) / 2) ** 2;
  const distance = Math.round(12742000 * Math.asin(Math.sqrt(Math.min(1, h))));
  const y = Math.sin((site.lng - p.lng) * rad) * Math.cos(site.lat * rad);
  const x = Math.cos(p.lat * rad) * Math.sin(site.lat * rad) -
    Math.sin(p.lat * rad) * Math.cos(site.lat * rad) * Math.cos((site.lng - p.lng) * rad);
  const bearing = (Math.atan2(y, x) / rad + 360) % 360;
  const accuracy = Math.round(p.accuracy);
  const imprecise = accuracy > site.radius;
  return {
    distance, accuracy, radius: site.radius, imprecise,
    inside: !imprecise && distance <= site.radius,
    move: Math.max(0, distance - site.radius),
    direction: COMPASS[Math.round(bearing / 45) % 8],
    depot: { lat: site.lat, lng: site.lng },
  };
}
/** One-line reason a check-in was refused, for the driver. */
export function depotRefusal(c: ReturnType<typeof depotCheck>) {
  return c.imprecise
    ? `Your location is only accurate to ${c.accuracy} m; it must be ${c.radius} m or better. Turn on precise location, go outdoors and try again.`
    : `You are ${c.distance} m from the depot. Check-in only works within ${c.radius} m — move about ${c.move} m ${c.direction} towards the depot and try again.`;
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
