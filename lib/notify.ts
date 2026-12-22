import { Types } from "mongoose";
import { dbConnect } from "./db";
import { Membership, Notification, User } from "./models";
import { PROJECT_ROLES } from "./constants";
import { getEffectiveMatrix } from "./permissions";

/** Everyone who works helpdesk on a project: members whose role carries
 *  manage:helpdesk (per the dynamic matrix), plus active global admins. */
export async function helpdeskStaffIds(projectId: Types.ObjectId): Promise<string[]> {
  await dbConnect();
  const { matrix } = await getEffectiveMatrix();
  const helpdeskRoles = PROJECT_ROLES.filter((r) => matrix[r].includes("manage:helpdesk"));
  const [memberIds, adminIds] = await Promise.all([
    Membership.find({ projectId, role: { $in: helpdeskRoles } }).distinct("userId"),
    User.find({ globalRole: "ADMIN", status: "active" }).distinct("_id"),
  ]);
  return [...new Set([...memberIds, ...adminIds].map(String))];
}

/** Fire-and-forget in-app notifications. Never throws; dedupes recipients and
 *  skips the actor. */
export async function notifyUsers(
  userIds: (Types.ObjectId | string)[],
  text: string,
  href: string,
  opts?: { projectId?: Types.ObjectId; excludeUserId?: string }
): Promise<void> {
  try {
    await dbConnect();
    const targets = [...new Set(userIds.map(String))].filter(
      (id) => id !== opts?.excludeUserId
    );
    if (!targets.length) return;
    await Notification.insertMany(
      targets.map((userId) => ({
        userId: new Types.ObjectId(userId),
        projectId: opts?.projectId,
        text,
        href,
      }))
    );
  } catch (err) {
    console.error("[notify] failed to write notifications:", err);
  }
}

/** Project members whose role carries any of these permissions (per the
 *  dynamic RBAC matrix). Falls back to active global admins when nobody on
 *  the project holds them, so a request never goes unseen. */
export async function staffWith(projectId: Types.ObjectId, perms: string[]): Promise<string[]> {
  await dbConnect();
  const { matrix } = await getEffectiveMatrix();
  const roles = PROJECT_ROLES.filter((r) => perms.some((p) => (matrix[r] as string[]).includes(p)));
  const memberIds = await Membership.find({ projectId, role: { $in: roles } }).distinct("userId");
  if (memberIds.length) return [...new Set(memberIds.map(String))];
  return (await User.find({ globalRole: "ADMIN", status: "active" }).distinct("_id")).map(String);
}

/** Bell notification to everyone holding one of `perms` on the project. Never throws. */
export async function notifyStaff(
  projectId: Types.ObjectId, perms: string[], text: string, href: string, excludeUserId?: string,
): Promise<void> {
  try {
    await notifyUsers(await staffWith(projectId, perms), text, href, { projectId, excludeUserId });
  } catch (err) {
    console.error("[notify] staff lookup failed:", err);
  }
}
