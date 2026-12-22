import { Types, type HydratedDocument } from "mongoose";
import { auth } from "./auth";
import { dbConnect } from "./db";
import {
  Membership, Project, User, Employee,
  type IProject, type IUser, type IEmployee,
} from "./models";
import { PERMISSIONS, type Permission, type ProjectRole } from "./constants";
import { getEffectiveMatrix } from "./permissions";

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  globalRole: "ADMIN" | "USER";
}

/** Authenticated user or 401. Re-validates against the DB so disabled
 *  accounts lose access immediately, not at token expiry. */
export async function requireUser(): Promise<{
  session: SessionUser;
  dbUser: HydratedDocument<IUser>;
}> {
  const session = await auth();
  if (!session?.user?.id) throw new HttpError(401, "Not authenticated");
  await dbConnect();
  const dbUser = await User.findById(session.user.id);
  if (!dbUser || dbUser.status !== "active") throw new HttpError(401, "Account is not active");
  return {
    session: {
      id: dbUser._id.toString(),
      email: dbUser.email,
      name: dbUser.name,
      globalRole: dbUser.globalRole,
    },
    dbUser,
  };
}

export async function requireAdmin() {
  const ctx = await requireUser();
  if (ctx.session.globalRole !== "ADMIN") throw new HttpError(403, "Admin access required");
  return ctx;
}

export interface ProjectContext {
  user: SessionUser;
  project: IProject;
  role: ProjectRole | "ADMIN";
  can: (permission: Permission) => boolean;
  /** The role's effective permissions (dynamic matrix; every permission for ADMIN). */
  permissions: Permission[];
}

/** Project access by slug. ADMIN implicitly has every permission on every
 *  project. Everyone else needs an explicit membership, checked against the
 *  dynamic permission matrix (admin-editable, code defaults as fallback). */
export async function requireProjectAccess(
  slug: string,
  permission?: Permission
): Promise<ProjectContext> {
  // Independent reads run together: against a remote database each one is
  // a network round trip, and doing them one after another stacked up.
  const projectQuery = dbConnect().then(() => Project.findOne({ slug: slug.toLowerCase() }));
  projectQuery.catch(() => {}); // handled below; don't leak an unhandled rejection if auth fails first
  const matrixQuery = getEffectiveMatrix();
  matrixQuery.catch(() => {});
  const { session } = await requireUser();
  const project = await projectQuery;
  if (!project) throw new HttpError(404, "Project not found");

  let role: ProjectRole | "ADMIN";
  if (session.globalRole === "ADMIN") {
    role = "ADMIN";
  } else {
    const membership = await Membership.findOne({
      userId: new Types.ObjectId(session.id),
      projectId: project._id,
    });
    if (!membership) throw new HttpError(403, "No access to this project");
    role = membership.role;
  }

  const permissions: Permission[] =
    role === "ADMIN"
      ? [...PERMISSIONS]
      : (await matrixQuery).matrix[role as ProjectRole];
  const can = (p: Permission) => permissions.includes(p);

  if (permission && !can(permission)) {
    throw new HttpError(403, `Missing permission: ${permission}`);
  }
  return { user: session, project, role, can, permissions };
}

/** The signed-in user's own employee records (driver portal). Employees are
 *  linked strictly by verified login email — never by client-supplied ids. */
export async function getOwnEmployees(): Promise<{ user: SessionUser; employees: IEmployee[] }> {
  const { session } = await requireUser();
  await dbConnect();
  const employees = await Employee.find({ email: session.email }).sort({ createdAt: 1 });
  return { user: session, employees };
}

/** Single own employee within one project, or 404. */
export async function requireOwnEmployee(employeeId: string) {
  const { user, employees } = await getOwnEmployees();
  const employee = employees.find((e) => e._id.toString() === employeeId);
  if (!employee) throw new HttpError(404, "Record not found");
  return { user, employee };
}
