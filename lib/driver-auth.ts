import { createHmac, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { Schema, models, model, type Model, type InferSchemaType } from "mongoose";
import { dbConnect } from "./db";
import { Employee, type IEmployee } from "./models";
import { requireOwnEmployee, type SessionUser } from "./authz";

/* Driver attendance login (/checkin) — separate from OpsDesk staff accounts.
 *
 * Drivers sign in with their roster LDAP and a PIN. Until a driver sets their
 * own PIN they use the shared starting PIN (DRIVER_DEFAULT_PIN) and must
 * change it before anything else opens. PINs are stored only as bcrypt
 * hashes. The session is a signed cookie re-checked against the database on
 * every request, so a PIN change or a manager's reset ends old sessions. */

export const DRIVER_COOKIE = "opsdesk_driver";
const SESSION_MS = 12 * 60 * 60_000; // one long shift
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60_000;

const credential = new Schema(
  {
    ldap: { type: String, required: true, unique: true, lowercase: true, trim: true },
    pinHash: String, // absent = still on the shared starting PIN
    mustReset: { type: Boolean, default: true },
    version: { type: Number, default: 1 }, // bumped on PIN change: old cookies die
    failed: { type: Number, default: 0 },
    lockedUntil: Date,
    pinSetAt: Date,
    lastLoginAt: Date,
  },
  { timestamps: true },
);
export const DriverCredential =
  (models.DriverCredential as Model<InferSchemaType<typeof credential>>) ??
  model("DriverCredential", credential);

export const normalizeLdap = (s: string) => s.trim().toLowerCase();
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Active roster records for an LDAP, across projects (a driver may be on more than one). */
export async function activeEmployeesFor(ldap: string): Promise<IEmployee[]> {
  return Employee.find({ ldap: new RegExp(`^${escape(ldap)}$`, "i"), status: "active" }).sort({ createdAt: 1 });
}

/** A new PIN: exactly 6 digits, not the starting PIN, not 000000 / 123456 style. */
export function pinProblem(pin: string): string | null {
  if (!/^\d{6}$/.test(pin)) return "Use exactly 6 digits.";
  if (/^(\d)\1{5}$/.test(pin)) return "Don't repeat one digit.";
  if ("0123456789".includes(pin) || "9876543210".includes(pin)) return "Don't use a sequence like 123456.";
  if (pin === process.env.DRIVER_DEFAULT_PIN) return "Choose a PIN different from the starting PIN.";
  return null;
}

function sameText(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export type LoginResult =
  | { ok: true; mustReset: boolean; ldap: string; version: number }
  | { ok: false; status: number; error: string };

/** Check LDAP + PIN. One generic message for unknown LDAP and wrong PIN, so
 *  the form can't be used to discover who is on the roster. */
export async function checkDriverLogin(rawLdap: string, pin: string): Promise<LoginResult> {
  await dbConnect();
  const ldap = normalizeLdap(rawLdap);
  const generic = { ok: false as const, status: 401, error: "LDAP or PIN is incorrect." };
  if (!ldap || !/^\d{4,8}$/.test(pin)) return generic;
  if (!(await activeEmployeesFor(ldap)).length) return generic;

  let cred = await DriverCredential.findOne({ ldap });
  if (cred?.lockedUntil && cred.lockedUntil > new Date())
    return { ok: false, status: 429, error: "Too many attempts. Try again in 15 minutes or ask your lead to reset your PIN." };

  let good: boolean;
  if (cred?.pinHash) good = await bcrypt.compare(pin, cred.pinHash);
  else {
    const starting = process.env.DRIVER_DEFAULT_PIN;
    if (!starting) return { ok: false, status: 503, error: "Driver login isn't set up yet. Ask your lead." };
    good = sameText(pin, starting);
  }

  if (!good) {
    const failed = (cred?.failed ?? 0) + 1;
    await DriverCredential.updateOne(
      { ldap },
      { $set: { failed: failed >= MAX_FAILS ? 0 : failed, ...(failed >= MAX_FAILS ? { lockedUntil: new Date(Date.now() + LOCK_MS) } : {}) },
        $setOnInsert: { mustReset: true, version: 1 } },
      { upsert: true },
    );
    return generic;
  }
  cred = await DriverCredential.findOneAndUpdate(
    { ldap },
    { $set: { failed: 0, lastLoginAt: new Date() }, $unset: { lockedUntil: "" }, $setOnInsert: { mustReset: true, version: 1 } },
    { upsert: true, returnDocument: "after" },
  );
  return { ok: true, ldap, mustReset: !cred!.pinHash || cred!.mustReset, version: cred!.version };
}

/** Save a driver's own new PIN; returns the new session version. */
export async function setDriverPin(ldap: string, pin: string): Promise<number> {
  const cred = await DriverCredential.findOneAndUpdate(
    { ldap },
    { $set: { pinHash: await bcrypt.hash(pin, 10), mustReset: false, pinSetAt: new Date(), failed: 0 },
      $inc: { version: 1 }, $unset: { lockedUntil: "" } },
    { returnDocument: "after" },
  );
  if (!cred) throw new Error("Credential missing");
  return cred.version;
}

/** Manager action: back to the starting PIN, and every open session ends. */
export async function resetDriverPin(ldap: string) {
  await DriverCredential.deleteOne({ ldap: normalizeLdap(ldap) });
}

/* ---- session cookie ---- */

function secret() {
  const s = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!s) throw new Error("AUTH_SECRET is not set");
  return s;
}
const sign = (body: string) => createHmac("sha256", secret()).update("driver:" + body).digest("base64url");

export function sessionCookieValue(ldap: string, version: number) {
  const body = Buffer.from(JSON.stringify({ l: ldap, v: version, x: Date.now() + SESSION_MS })).toString("base64url");
  return `${body}.${sign(body)}`;
}
export const sessionCookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: SESSION_MS / 1000,
};

export type DriverSession = { ldap: string; mustReset: boolean; employees: IEmployee[]; name: string };

/** The signed-in driver, or null. Verifies signature, expiry, and that the PIN
 *  hasn't changed or been reset since the cookie was issued. */
export async function getDriverSession(): Promise<DriverSession | null> {
  const raw = (await cookies()).get(DRIVER_COOKIE)?.value;
  if (!raw) return null;
  const [body, mac] = raw.split(".");
  if (!body || !mac || !sameText(mac, sign(body))) return null;
  let p: { l?: string; v?: number; x?: number };
  try { p = JSON.parse(Buffer.from(body, "base64url").toString()); } catch { return null; }
  if (!p.l || !p.v || !p.x || p.x < Date.now()) return null;
  await dbConnect();
  const cred = await DriverCredential.findOne({ ldap: p.l });
  if (!cred || cred.version !== p.v) return null;
  const employees = await activeEmployeesFor(p.l);
  if (!employees.length) return null;
  return { ldap: p.l, mustReset: !cred.pinHash || cred.mustReset, employees, name: employees[0].name };
}

/** For the shared worker APIs: the driver's own roster record as a self
 *  identity, or null. Refused until the starting PIN has been changed. */
export async function driverSelf(employeeId: string): Promise<{ user: SessionUser; employee: IEmployee } | null> {
  const s = await getDriverSession();
  if (!s || s.mustReset) return null;
  const employee = s.employees.find((e) => e._id.toString() === employeeId);
  if (!employee) return null;
  // The employee id stands in for a user id: marks and uploads made here are
  // recorded as made by the driver themself.
  return { user: { id: employee._id.toString(), email: employee.email ?? "", name: employee.name, globalRole: "USER" }, employee };
}

/** Own-record check for worker APIs used by both portals: a driver session
 *  (/checkin) or a staff login linked by email (/me). */
export async function requireSelf(employeeId: string) {
  return (await driverSelf(employeeId)) ?? (await requireOwnEmployee(employeeId));
}
