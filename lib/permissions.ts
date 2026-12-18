import { dbConnect } from "./db";
import { RolePermission } from "./models";
import {
  PERMISSIONS, PROJECT_ROLES, ROLE_PERMISSIONS,
  type Permission, type ProjectRole,
} from "./constants";

export interface EffectiveMatrix {
  matrix: Record<ProjectRole, Permission[]>;
  overridden: ProjectRole[];
}

/** The enforced permission matrix: code defaults + admin overrides from the
 *  DB. Unknown permission strings in a stale override are dropped.
 *  ponytail: one tiny DB read per request (≤9 docs); add a short-TTL
 *  module cache if it ever shows up in traces. */
export async function getEffectiveMatrix(): Promise<EffectiveMatrix> {
  await dbConnect();
  const overrides = await RolePermission.find({}).lean();
  const matrix = Object.fromEntries(
    PROJECT_ROLES.map((r) => [r, ROLE_PERMISSIONS[r]])
  ) as Record<ProjectRole, Permission[]>;
  const overridden: ProjectRole[] = [];
  for (const o of overrides) {
    if (!PROJECT_ROLES.includes(o.role)) continue;
    matrix[o.role] = o.permissions.filter((p): p is Permission =>
      (PERMISSIONS as readonly string[]).includes(p)
    );
    overridden.push(o.role);
  }
  return { matrix, overridden };
}
