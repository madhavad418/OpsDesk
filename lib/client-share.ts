import { Types } from "mongoose";
import { Membership, User } from "./models";

/** Which shared documents a viewer may see. Senior managers (manage:documents)
 *  see every shared file. A client sees files shared with all clients (no
 *  recipient list — every file shared before per-client picking existed) or
 *  with them by name. Used by both the list and the open-file route, so a
 *  client can't open another client's file by guessing its id. */
export function sharedAudienceFilter(userId: string, isManager: boolean): Record<string, unknown> {
  if (isManager) return {};
  return {
    $or: [
      { sharedWithUserIds: { $exists: false } },
      { sharedWithUserIds: { $size: 0 } },
      { sharedWithUserIds: new Types.ObjectId(userId) },
    ],
  };
}

/** Active client logins (CLIENT role) of a project — the "Share with" choices. */
export async function projectClients(projectId: Types.ObjectId) {
  const ms = await Membership.find({ projectId, role: "CLIENT" }).select("userId").lean();
  const users = await User.find({ _id: { $in: ms.map((m) => m.userId) }, status: "active" })
    .select("name email").sort({ name: 1 }).lean();
  return users.map((u) => ({ id: u._id.toString(), name: u.name, email: u.email }));
}

/** Validates picked recipients against the project's client logins.
 *  An empty pick is refused while the project has client logins — "no list"
 *  means everyone, so an accidental empty pick must never widen to all.
 *  With no client logins yet, ids is undefined (future clients see it). */
export async function resolveRecipients(projectId: Types.ObjectId, ids: string[]) {
  const clients = await projectClients(projectId);
  const known = new Map(clients.map((c) => [c.id, c]));
  const unique = [...new Set(ids)];
  if (unique.some((id) => !known.has(id))) return { error: "Pick client logins of this project only" } as const;
  if (!unique.length && clients.length) return { error: "Pick at least one client to share with" } as const;
  return {
    ids: unique.length ? unique.map((id) => new Types.ObjectId(id)) : undefined,
    names: unique.length ? unique.map((id) => known.get(id)!.name) : ["all clients"],
  } as const;
}
