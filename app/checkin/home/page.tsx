import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { KeyRound } from "lucide-react";
import { getDriverSession } from "@/lib/driver-auth";
import { Project } from "@/lib/models";
import { DailyDesk } from "@/components/daily-desk";
import { SignOutButton } from "../forms";

export const metadata: Metadata = { title: "My attendance" };

/** Driver main page: the same worker desk as /me/attendance, so check-ins,
 *  requests and confirmations save straight into OpsDesk's own records. */
export default async function CheckinHome() {
  const session = await getDriverSession();
  if (!session) redirect("/checkin");
  if (session.mustReset) redirect("/checkin/reset");
  const projects = await Project.find({ _id: { $in: session.employees.map((e) => e.projectId) }, status: "active" })
    .select("name slug").lean();

  return (
    <div className="min-h-dvh bg-muted/30">
      <header className="sticky top-0 z-20 border-b bg-background/90 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-2.5">
          <Image src="/logo.png" alt="JSAN" width={172} height={56} className="h-7 w-auto" priority />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold">{session.name}</div>
            <div className="truncate text-[11px] text-muted-foreground">{session.ldap}</div>
          </div>
          <Link href="/checkin/reset" className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-muted">
            <KeyRound className="size-3.5" /> PIN
          </Link>
          <SignOutButton />
        </div>
      </header>
      <main className="mx-auto max-w-3xl space-y-8 px-4 py-5">
        {!projects.length ? (
          <p className="rounded-xl border bg-card p-4 text-sm">No active project is linked to your roster record. Ask your lead.</p>
        ) : null}
        {session.employees.map((e) => {
          const p = projects.find((v) => v._id.equals(e.projectId));
          return p ? (
            <section key={e._id.toString()} className="space-y-3">
              {projects.length > 1 ? <h2 className="text-sm font-semibold text-muted-foreground">{p.name}</h2> : null}
              <DailyDesk slug={p.slug} employeeId={e._id.toString()} portal />
            </section>
          ) : null;
        })}
      </main>
    </div>
  );
}
