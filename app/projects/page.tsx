import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Types } from "mongoose";
import { ArrowRight, MapPin, Users } from "lucide-react";
import { auth } from "@/lib/auth";
import { dbConnect } from "@/lib/db";
import { Membership, Project, Employee } from "@/lib/models";
import { ROLE_LABELS, type ProjectRole } from "@/lib/constants";
import { MagicCard } from "@/components/ui/magic-card";
import { BlurFade } from "@/components/ui/blur-fade";
import { Badge } from "@/components/ui/badge";
import { SignOutButton } from "@/app/pending/signout-button";
import { InfoHint } from "@/components/shared/info-hint";

export const metadata: Metadata = { title: "Your projects" };

export default async function ProjectsPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await dbConnect();

  const isAdmin = session.user.globalRole === "ADMIN";
  let projects;
  const roleByProject = new Map<string, string>();
  if (isAdmin) {
    projects = await Project.find({ status: "active" }).sort({ createdAt: 1 });
  } else {
    const memberships = await Membership.find({
      userId: new Types.ObjectId(session.user.id),
      role: { $ne: "DRIVER" },
    });
    for (const m of memberships) roleByProject.set(m.projectId.toString(), m.role);
    projects = await Project.find({
      _id: { $in: memberships.map((m) => m.projectId) },
      status: "active",
    }).sort({ createdAt: 1 });
    if (!projects.length) redirect("/me");
  }

  const headcounts = new Map<string, number>();
  for (const p of projects) {
    headcounts.set(
      p._id.toString(),
      await Employee.countDocuments({ projectId: p._id, status: "active" })
    );
  }

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-5xl flex-col px-4 py-10">
      <div className="mb-8 flex items-center justify-between">
        <div className="flex items-center gap-4">
          <div className="rounded-xl bg-white px-3 py-2 shadow-sm ring-1 ring-border">
            <Image src="/logo.png" alt="JSAN Consulting" width={172} height={56} className="h-7 w-auto" />
          </div>
          <div>
            <h1 className="flex items-center gap-1.5 text-xl font-bold tracking-tight sm:text-2xl">
              Welcome, {session.user.name?.split(" ")[0]}
              <InfoHint title="Your projects" className="size-5 [&_svg]:size-4">
                <p>
                  {isAdmin
                    ? "Each card is one project you can open. As an Admin you see every active project, with full access."
                    : "Each card is one active project where your login has a management role. Missing one? Ask an Admin or its Program Head."}
                </p>
              </InfoHint>
            </h1>
            <p className="flex items-center gap-1 text-sm text-muted-foreground">
              Choose a project to continue.
              <InfoHint title="Project cards">
                <p>Each card shows the project, its client and location, your role there, and &ldquo;N active&rdquo; — roster members with status Active.</p>
              </InfoHint>
            </p>
          </div>
        </div>
        <SignOutButton />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {projects.map((p, i) => {
          const role = isAdmin ? "ADMIN" : roleByProject.get(p._id.toString());
          // Client logins have no dashboard access — land them straight on
          // the one page they can see instead of a permission error.
          const landingHref = role === "CLIENT" ? `/p/${p.slug}/document-share` : `/p/${p.slug}/analytics`;
          return (
            <BlurFade key={p.slug} delay={0.08 * i}>
              <Link href={landingHref} className="block">
                <MagicCard className="rounded-xl p-0" gradientColor="rgba(3,84,139,0.08)">
                  <div className="hover-lift rounded-xl p-5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h2 className="text-lg font-bold">{p.name}</h2>
                        <p className="text-sm text-muted-foreground">{p.client}</p>
                      </div>
                      <Badge variant="secondary" className="font-semibold">
                        {role === "ADMIN" ? "Admin" : ROLE_LABELS[role as ProjectRole]}
                      </Badge>
                    </div>
                    <div className="mt-4 flex items-center gap-4 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="size-3.5" />
                        {[p.city, p.country].filter(Boolean).join(", ") || "—"}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Users className="size-3.5" />
                        {headcounts.get(p._id.toString())} active
                      </span>
                      <span className="ml-auto inline-flex items-center gap-1 font-semibold text-primary">
                        Open <ArrowRight className="size-3.5" />
                      </span>
                    </div>
                  </div>
                </MagicCard>
              </Link>
            </BlurFade>
          );
        })}
      </div>

      {isAdmin ? (
        <p className="mt-8 text-center text-sm text-muted-foreground">
          Manage projects and user accounts in the{" "}
          <Link href="/admin" className="font-semibold text-primary hover:underline">
            Admin console
          </Link>
          .
          <InfoHint title="Admin console" className="ml-1 inline-flex align-middle">
            <p>Admins only: create and archive projects, manage user accounts and their project roles, and adjust what each role may do.</p>
          </InfoHint>
        </p>
      ) : null}
    </div>
  );
}
