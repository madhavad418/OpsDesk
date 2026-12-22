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
 *  Kept in memory for MATRIX_TTL_MS: every API call checks permissions, and
 *  against a remote database each read is a full network round trip. Saving
 *  RBAC clears it at once on this server; other servers pick it up within
 *  the TTL. */
const MATRIX_TTL_MS = 30_000;
let cache: { at: number; value: Promise<EffectiveMatrix> } | null = null;
export function clearPermissionCache() {
  cache = null;
}
export async function getEffectiveMatrix(): Promise<EffectiveMatrix> {
  if (cache && Date.now() - cache.at < MATRIX_TTL_MS) return cache.value;
  const value = loadMatrix();
  cache = { at: Date.now(), value };
  value.catch(() => { if (cache?.value === value) cache = null; });
  return value;
}
async function loadMatrix(): Promise<EffectiveMatrix> {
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
