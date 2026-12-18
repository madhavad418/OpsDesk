"use client";

import Link from "next/link";
import {
  FolderKanban, Users, ShieldAlert, FileClock, ArrowRight, Plane,
} from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { InfoHint } from "@/components/shared/info-hint";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { EmptyState } from "@/components/shared/empty-state";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { MagicCard } from "@/components/ui/magic-card";
import { BlurFade } from "@/components/ui/blur-fade";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

interface ProjectRow {
  id: string; name: string; slug: string; client: string; country: string;
  city?: string; status: string; headcount: number; memberCount: number;
  pendingLeave: number; pendingDocs: number;
  compliance: Record<string, number>;
}

export default function AdminOverview() {
  const { data, error, loading, refresh } = useApi<{ projects: ProjectRow[] }>("/api/admin/projects");
  const { data: usersData } = useApi<{ users: { id: string }[] }>("/api/admin/users");

  if (loading) return <PageSkeleton />;
  if (error || !data) return <LoadError message={error ?? "Failed to load"} onRetry={refresh} />;

  const projects = data.projects;
  const activeProjects = projects.filter((p) => p.status === "active");
  const totals = projects.reduce(
    (acc, p) => ({
      headcount: acc.headcount + p.headcount,
      overdue: acc.overdue + (p.compliance.overdue ?? 0) + (p.compliance.missing ?? 0),
      pending: acc.pending + p.pendingLeave + p.pendingDocs,
    }),
    { headcount: 0, overdue: 0, pending: 0 }
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Organization overview"
        description="Every JSAN project at a glance."
        info={<p>Live totals from every project&apos;s roster, compliance, leave and documents, archived projects included, with one card per project.</p>}
        actions={
          <Button asChild className="press-scale">
            <Link href="/admin/projects">Manage projects</Link>
          </Button>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Active projects" value={activeProjects.length} icon={FolderKanban}
          info={<p>Projects with status active; archived ones are not counted.</p>} />
        <StatCard label="Total workforce" value={totals.headcount} icon={Users}
          info={<p>Active and Pipeline roster members across all projects, archived included. A person on two projects counts once per project.</p>} />
        <StatCard label="Compliance issues" value={totals.overdue} icon={ShieldAlert}
          tone={totals.overdue > 0 ? "danger" : "success"}
          info={<p>Overdue plus Missing compliance items (one person × one check) across all projects, from each compliance matrix. Only senior-approved records count as done.</p>} />
        <StatCard label="Pending approvals" value={totals.pending} icon={FileClock}
          tone={totals.pending > 0 ? "warning" : "default"}
          hint={usersData ? `${usersData.users.length} user accounts` : undefined}
          info={<p>Pending leave requests plus documents awaiting verification, across all projects. The line underneath is the total number of user accounts.</p>} />
      </div>

      {projects.length === 0 ? (
        <EmptyState icon={FolderKanban} title="No projects yet"
          description="Create your first project to get started."
          action={<Button asChild><Link href="/admin/projects">Create project</Link></Button>} />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {projects.map((p, i) => (
            <BlurFade key={p.id} delay={i * 0.07} className="relative">
              {/* Sits beside the link, not inside it — a button inside <a> would navigate on click. */}
              <InfoHint title="Project card" className="absolute bottom-5 left-5 z-10">
                <p>Team = Active and Pipeline roster members; Overdue = Overdue or Missing compliance items; Leave and Docs = still awaiting a decision.</p>
              </InfoHint>
              <Link href={`/p/${p.slug}/analytics`} className="block">
                <MagicCard className="rounded-xl p-0" gradientColor="rgba(3,84,139,0.08)">
                  <div className="hover-lift rounded-xl p-5">
                    <div className="flex items-start justify-between">
                      <div>
                        <h2 className="text-base font-bold">{p.name}</h2>
                        <p className="text-xs text-muted-foreground">
                          {p.client}{p.city ? ` · ${p.city}` : ""}{p.country ? `, ${p.country}` : ""}
                        </p>
                      </div>
                      <Badge variant={p.status === "active" ? "default" : "secondary"}>{p.status}</Badge>
                    </div>
                    <div className="mt-4 grid grid-cols-4 gap-2 text-center">
                      <div className="rounded-lg bg-muted/50 px-1 py-2">
                        <div className="text-lg font-bold tabular-nums">{p.headcount}</div>
                        <div className="text-[10px] text-muted-foreground">Team</div>
                      </div>
                      <div className="rounded-lg bg-muted/50 px-1 py-2">
                        <div className="text-lg font-bold tabular-nums text-red-600 dark:text-red-400">
                          {(p.compliance.overdue ?? 0) + (p.compliance.missing ?? 0)}
                        </div>
                        <div className="text-[10px] text-muted-foreground">Overdue</div>
                      </div>
                      <div className="rounded-lg bg-muted/50 px-1 py-2">
                        <div className="text-lg font-bold tabular-nums text-amber-600 dark:text-amber-400">
                          {p.pendingLeave}
                        </div>
                        <div className="text-[10px] text-muted-foreground">
                          <Plane className="mr-0.5 inline size-2.5" />Leave
                        </div>
                      </div>
                      <div className="rounded-lg bg-muted/50 px-1 py-2">
                        <div className="text-lg font-bold tabular-nums">{p.pendingDocs}</div>
                        <div className="text-[10px] text-muted-foreground">Docs</div>
                      </div>
                    </div>
                    <div className="mt-3 flex items-center justify-end text-xs font-semibold text-primary">
                      Open dashboard <ArrowRight className="ml-1 size-3.5" />
                    </div>
                  </div>
                </MagicCard>
              </Link>
            </BlurFade>
          ))}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-1 text-base">
            Quick actions
            <InfoHint title="Quick actions">
              <p>Shortcuts to the most common admin jobs: accounts, projects and the global audit log.</p>
            </InfoHint>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Button asChild variant="outline"><Link href="/admin/users">Create a manager account</Link></Button>
          <Button asChild variant="outline"><Link href="/admin/projects">Create a project</Link></Button>
          <Button asChild variant="outline"><Link href="/admin/audit">Review global audit</Link></Button>
        </CardContent>
      </Card>
    </div>
  );
}
