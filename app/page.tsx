import { redirect } from "next/navigation";
import { Types } from "mongoose";
import { auth } from "@/lib/auth";
import { dbConnect } from "@/lib/db";
import { Membership, Employee, User } from "@/lib/models";

/** Post-login router: sends each user to the surface that matches their role. */
export default async function Home() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  await dbConnect();
  const user = await User.findById(session.user.id);
  if (!user || user.status !== "active") redirect("/login");
  if (user.mustChangePassword) redirect("/change-password");
  if (user.globalRole === "ADMIN") redirect("/admin");

  const memberships = await Membership.find({ userId: new Types.ObjectId(user.id) });
  const managementRoles = memberships.filter((m) => m.role !== "DRIVER");
  if (managementRoles.length) redirect("/projects");

  const ownEmployee = await Employee.findOne({ email: user.email });
  if (ownEmployee || memberships.length) redirect("/me");

  redirect("/pending");
}
