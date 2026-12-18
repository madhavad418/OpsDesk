"use client";

import { use, useMemo, useState } from "react";
import { toast } from "sonner";
import { Plus, Search, Pencil, UserX, Download, Users, Clock } from "lucide-react";
import { useApi, apiSend } from "@/hooks/use-api";
import { downloadCsv } from "@/lib/csv";
import { CsvImportDialog, type ImportResult } from "@/components/shared/csv-import-dialog";
import { PageHeader } from "@/components/shared/page-header";
import { InfoHint } from "@/components/shared/info-hint";
import { StatusBadge } from "@/components/shared/status-badge";
import { UserAvatar } from "@/components/shared/user-avatar";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { EmptyState } from "@/components/shared/empty-state";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Card } from "@/components/ui/card";
import { BlurFade } from "@/components/ui/blur-fade";
import { JOB_ROLES, COHORTS } from "@/lib/constants";
import { cn } from "@/lib/utils";
import { EmployeeFormDialog, type EmployeeRow } from "./employee-form";
import { EmployeeSheet } from "./employee-sheet";
import { AutoMark, useDailyCheckPull } from "@/components/shared/daily-check";
import { todayLocal } from "../attendance/dates";

/** A column label with its ⓘ beside it. */
function Hinted({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1">
      {label}
      <InfoHint title={label}>{children}</InfoHint>
    </span>
  );
}

interface Summary {
  project: {
    shiftTemplates: string[];
    roleTargets?: Record<string, number>;
    cohortTargets?: Record<string, Record<string, number>>;
    rolePipeline?: Record<string, number>;
    cohortPipeline?: Record<string, Record<string, number>>;
  };
  role: string;
  permissions?: string[];
}

export default function RosterPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const { data, error, loading, refresh } = useApi<{ employees: EmployeeRow[] }>(
    `/api/projects/${slug}/employees`
  );
  const { data: summary } = useApi<Summary>(`/api/projects/${slug}/summary`);
  /** Today's attendance beside each person; "Auto" when it came from Daily check. */
  const { data: att, refresh: refreshAtt } = useApi<{ attendance: { employeeId: string; status: string; source?: string; notes?: string }[] }>(
    `/api/projects/${slug}/attendance?date=${todayLocal()}`
  );
  const todayAtt = useMemo(() => new Map((att?.attendance ?? []).map((a) => [a.employeeId, a])), [att]);
  // A pull can also fill missing LDAPs, so the roster itself refreshes too.
  useDailyCheckPull(slug, () => { refreshAtt(); refresh(); });

  const [q, setQ] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  /** Drives BOTH the Summary table and the roster list, so the numbers on
   *  screen always describe the people listed under them. */
  const [cohortFilter, setCohortFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("active");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<EmployeeRow | null>(null);
  /** ?focus=<id> from a blocker link opens that person's sheet on arrival. */
  const [viewing, setViewing] = useState<string | null>(
    () => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("focus"))
  );
  /** Bulk shift assignment — the roster's alternative to opening 40 dialogs. */
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulkShift, setBulkShift] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);

  const canManage = summary ? ["ADMIN", "PROGRAM_HEAD", "PROJECT_LEAD", "OPS_LEAD"].includes(summary.role) : false;

  const filtered = useMemo(() => {
    if (!data) return [];
    const needle = q.toLowerCase();
    return data.employees.filter((e) => {
      if (statusFilter !== "all" && e.status !== statusFilter) return false;
      if (roleFilter !== "all" && e.jobRole !== roleFilter) return false;
      if (cohortFilter !== "all" && (e.cohort ?? "Unassigned") !== cohortFilter) return false;
      if (needle && ![e.name, e.email, e.ldap, e.cohort].some((v) => v?.toLowerCase().includes(needle))) return false;
      return true;
    });
  }, [data, q, roleFilter, statusFilter, cohortFilter]);

  const jobRoles = useMemo(
    () => [...new Set((data?.employees ?? []).map((e) => e.jobRole))].sort(),
    [data]
  );

  /** Cohorts that actually exist on the roster or already carry a demand —
   *  canonical order first, then anything unexpected, then Unassigned. */
  const cohorts = useMemo(() => {
    const present = new Set((data?.employees ?? []).map((e) => e.cohort || "Unassigned"));
    const withDemand = Object.keys(summary?.project.cohortTargets ?? {});
    withDemand.forEach((c) => present.add(c));
    const known = COHORTS.filter((c) => present.has(c));
    const extra = [...present].filter((c) => c !== "Unassigned" && !(COHORTS as readonly string[]).includes(c)).sort();
    return [...known, ...extra, ...(present.has("Unassigned") ? ["Unassigned"] : [])];
  }, [data, summary]);

  /** Headcount per role for the status currently being viewed — deliberately
   *  ignores the search box and the role filter so the numbers stay put while
   *  you click through them. Canonical roles first, then anything legacy. */
  const roleCounts = useMemo(() => {
    const pool = (data?.employees ?? []).filter(
      (e) => statusFilter === "all" || e.status === statusFilter
    );
    const counts = new Map<string, number>();
    for (const e of pool) counts.set(e.jobRole, (counts.get(e.jobRole) ?? 0) + 1);
    const ordered = [
      ...JOB_ROLES.filter((r) => counts.has(r)),
      ...[...counts.keys()].filter((r) => !(JOB_ROLES as readonly string[]).includes(r)).sort(),
    ];
    return { total: pool.length, rows: ordered.map((role) => ({ role, count: counts.get(role) ?? 0 })) };
  }, [data, statusFilter]);

  /** How many people the current status view is hiding — the one number the
   *  role chips can't show on their own. */
  const offRoster = useMemo(
    () => (statusFilter === "all" ? 0 : (data?.employees ?? []).filter((e) => e.status !== statusFilter).length),
    [data, statusFilter]
  );



  /** Shifts already on the roster but not in the project's template list —
   *  otherwise a bulk move can't target a shift people are actually on. */
  const shiftsInUse = useMemo(() => {
    const templates = new Set(summary?.project.shiftTemplates ?? []);
    return [...new Set((data?.employees ?? []).map((e) => e.shiftTiming).filter((t): t is string => !!t))]
      .filter((t) => !templates.has(t)).sort();
  }, [data, summary]);

  const allPicked = filtered.length > 0 && filtered.every((e) => picked.has(e.id));

  async function applyBulkShift() {
    const ids = [...picked];
    if (!ids.length) return;
    const clearing = bulkShift === "__clear__";
    const label = clearing ? "clear the shift for" : `set ${bulkShift} for`;
    if (!confirm(`This will ${label} ${ids.length} team member${ids.length === 1 ? "" : "s"}. Continue?`)) return;
    setBulkBusy(true);
    try {
      const res = await apiSend(`/api/projects/${slug}/employees/bulk-shift`, "PATCH", {
        employeeIds: ids, shiftTiming: clearing ? "" : bulkShift,
      }) as unknown as { updated: number; matched: number };
      toast.success(
        clearing
          ? `Cleared the shift for ${res.matched} team member${res.matched === 1 ? "" : "s"}`
          : `${bulkShift} set for ${res.matched} team member${res.matched === 1 ? "" : "s"}`
      );
      setPicked(new Set());
      setBulkShift("");
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update shifts");
    } finally {
      setBulkBusy(false);
    }
  }

  async function deactivate(e: EmployeeRow) {
    if (!confirm(`Deactivate ${e.name}? They will be hidden from active views.`)) return;
    try {
      await apiSend(`/api/projects/${slug}/employees/${e.id}`, "DELETE");
      toast.success(`${e.name} deactivated`);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    }
  }

  if (loading) return <PageSkeleton />;
  if (error || !data) return <LoadError message={error ?? "Failed to load"} onRetry={refresh} />;

  return (
    <div>
      <PageHeader
        title="Team & roster"
        description={`${data.employees.filter((e) => e.status === "active").length} active team members`}
        info={
          <p>
            Everyone on this project, one row per person; the count is people with status Active.{" "}
            {canManage
              ? "Import CSV adds or updates people, matched by email (or LDAP) so nobody is duplicated."
              : "Only admins, program heads, project leads and ops leads can add, edit or import people."}
          </p>
        }
        actions={
          <>
            <Button variant="outline" onClick={() => downloadCsv(`${slug}-roster.csv`, filtered.map((e) => ({
              Name: e.name, Email: e.email, LDAP: e.ldap, Role: e.jobRole,
              Cohort: e.cohort, Shift: e.shiftTiming, Status: e.status, Phone: e.phone,
            })))}>
              <Download className="size-4" /> <span className="hidden sm:inline">Export CSV</span>
            </Button>
            {canManage ? (
              <CsvImportDialog
                title="Import roster"
                description="Add or update team members in bulk. Matched by email (or LDAP if no email) — existing members are updated, not duplicated."
                templateHeaders={["name", "email", "ldap", "jobRole", "cohort", "shiftTiming", "status", "phone"]}
                templateSample={{
                  name: "Jane Doe", email: "jane@example.com", ldap: "jdoe", jobRole: "Driver",
                  cohort: "Cohort 1", shiftTiming: "5:00AM-2:00PM", status: "active", phone: "",
                }}
                normalizeRow={(r) => ({
                  name: r.name ?? "", email: r.email ?? "", ldap: r.ldap ?? "",
                  jobRole: r.jobrole ?? r.role ?? "", cohort: r.cohort ?? "",
                  shiftTiming: r.shifttiming ?? r.shift ?? "", status: r.status ?? "active", phone: r.phone ?? "",
                })}
                onSubmit={(rows) => apiSend(`/api/projects/${slug}/employees/import`, "POST", { rows }) as unknown as Promise<ImportResult>}
                onSuccess={refresh}
              />
            ) : null}
            {canManage ? (
              <Button className="press-scale" onClick={() => { setEditing(null); setFormOpen(true); }}>
                <Plus className="size-4" /> Add member
              </Button>
            ) : null}
          </>
        }
      />

      {/* Team by role/cohort (demand, pipeline, deficit) moved to the
          dedicated Hiring page — no need to repeat it here too. */}

      {/* Headcount by role — one line, and each chip is also the role filter.
          A separate breakdown card here just repeated these numbers; the full
          active/pipeline/inactive table lives on Overview. */}
      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
        <button
          onClick={() => setRoleFilter("all")}
          className={cn(
            "press-scale flex items-center gap-1.5 rounded-full border px-3 py-1.5 font-semibold transition-colors",
            roleFilter === "all" ? "border-primary bg-primary/10" : "bg-card hover:bg-accent"
          )}
        >
          <Users className="size-3.5 text-muted-foreground" />
          All roles <span className="tabular-nums">{roleCounts.total}</span>
        </button>
        {roleCounts.rows.map(({ role, count }) => (
          <button
            key={role}
            onClick={() => setRoleFilter(roleFilter === role ? "all" : role)}
            className={cn(
              "press-scale flex items-center gap-1.5 rounded-full border px-3 py-1.5 font-medium transition-colors",
              roleFilter === role ? "border-primary bg-primary/10" : "bg-card hover:bg-accent"
            )}
          >
            {role} <span className="font-bold tabular-nums">{count}</span>
          </button>
        ))}
        <span className="text-muted-foreground">
          {statusFilter === "all" ? "all statuses" : statusFilter}
          {offRoster ? ` · ${offRoster} not active` : ""}
        </span>
        <InfoHint title="Headcount by role">
          <p>People per role in the chosen status (now: {statusFilter === "all" ? "all statuses" : statusFilter}); other filters don&apos;t change it. &ldquo;N not active&rdquo; is how many the Status filter hides.</p>
        </InfoHint>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-52 flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input placeholder="Search name, email, cohort…" className="pl-9"
            value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Select value={cohortFilter} onValueChange={setCohortFilter}>
          <SelectTrigger className="w-40"><SelectValue placeholder="Cohort" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All cohorts</SelectItem>
            {cohorts.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={roleFilter} onValueChange={setRoleFilter}>
          <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All roles</SelectItem>
            {jobRoles.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="active">Active</SelectItem>
            <SelectItem value="pipeline">Pipeline</SelectItem>
            <SelectItem value="inactive">Inactive</SelectItem>
            <SelectItem value="all">All statuses</SelectItem>
          </SelectContent>
        </Select>
        <InfoHint title="Search & filters">
          <p>Search looks in name, email, LDAP and cohort; filters stack. Export CSV and select-all use the filtered list.</p>
        </InfoHint>
      </div>

      {canManage && picked.size ? (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-primary/40 bg-primary/5 px-3 py-2">
          <span className="text-xs font-semibold">
            {picked.size} selected
          </span>
          <InfoHint title="Bulk shift">
            <p>Sets the same shift timing on every ticked person; &ldquo;No shift&rdquo; clears it. Attendance judges Late and Half day against it.</p>
          </InfoHint>
          <Select value={bulkShift} onValueChange={setBulkShift}>
            <SelectTrigger className="h-8 w-52 text-xs"><SelectValue placeholder="Choose a shift…" /></SelectTrigger>
            <SelectContent>
              {(summary?.project.shiftTemplates ?? []).map((t) => (
                <SelectItem key={t} value={t}>{t}</SelectItem>
              ))}
              {shiftsInUse.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
              <SelectItem value="__clear__">No shift (clear it)</SelectItem>
            </SelectContent>
          </Select>
          <Button size="sm" className="h-8 press-scale text-xs" disabled={!bulkShift || bulkBusy}
            onClick={applyBulkShift}>
            {bulkBusy ? "Applying…" : "Apply to selected"}
          </Button>
          <Button variant="ghost" size="sm" className="h-8 text-xs" onClick={() => setPicked(new Set())}>
            Clear selection
          </Button>
          <span className="text-[11px] text-muted-foreground">
            Tick the header box to take everyone currently filtered — cohort, role and status filters all apply.
          </span>
        </div>
      ) : null}

      {filtered.length === 0 ? (
        <EmptyState title="No team members match" description="Adjust the filters or add a new member." />
      ) : (
        <BlurFade>
          <Card className="overflow-hidden py-0">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/40">
                    {canManage ? (
                      <TableHead className="w-9">
                        <input
                          type="checkbox"
                          aria-label="Select every team member shown"
                          className="size-4 cursor-pointer align-middle accent-primary"
                          checked={allPicked}
                          ref={(el) => { if (el) el.indeterminate = picked.size > 0 && !allPicked; }}
                          onChange={(ev) => setPicked(
                            ev.target.checked ? new Set(filtered.map((e) => e.id)) : new Set()
                          )}
                        />
                      </TableHead>
                    ) : null}
                    <TableHead>
                      <Hinted label="Member">
                        <p>The person&apos;s name as it appears everywhere in the app.</p>
                      </Hinted>
                    </TableHead>
                    <TableHead className="hidden md:table-cell">
                      <Hinted label="Contact">
                        <p>Email (lets a matching user account open their driver portal) and LDAP company username. Both match people on CSV import.</p>
                      </Hinted>
                    </TableHead>
                    <TableHead>
                      <Hinted label="Role">
                        <p>Job role ({JOB_ROLES.join(", ")}). It decides which compliance checks and training stages apply, and their line in Hiring.</p>
                      </Hinted>
                    </TableHead>
                    <TableHead className="hidden sm:table-cell">
                      <Hinted label="Cohort">
                        <p>The intake group they joined with, used by Hiring and Training by cohort. Blank counts as Unassigned.</p>
                      </Hinted>
                    </TableHead>
                    <TableHead className="hidden sm:table-cell">
                      <Hinted label="Shift">
                        <p>Rostered working hours. Late = check-in over 15 minutes after the start; Half day = worked under half the shift.</p>
                      </Hinted>
                    </TableHead>
                    <TableHead className="hidden sm:table-cell">
                      <Hinted label="Today">
                        <p>Today&apos;s attendance. <b>Auto</b> means it was filled from Daily check (what the team lead marked there); hover it to see who marked it. Blank = not marked yet.</p>
                      </Hinted>
                    </TableHead>
                    <TableHead>
                      <Hinted label="Status">
                        <p><b>Active</b> = working on the project; <b>Pipeline</b> = hired but not started (Hiring only); <b>Inactive</b> = left, kept for history.</p>
                      </Hinted>
                    </TableHead>
                    {canManage ? (
                      <TableHead className="w-20 text-right">
                        <Hinted label="Actions">
                          <p>Edit details, or deactivate: status becomes Inactive and nothing is deleted.</p>
                        </Hinted>
                      </TableHead>
                    ) : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((e) => (
                    <TableRow key={e.id} className="cursor-pointer" onClick={() => setViewing(e.id)}>
                      {canManage ? (
                        <TableCell className="w-9" onClick={(ev) => ev.stopPropagation()}>
                          <input
                            type="checkbox"
                            aria-label={`Select ${e.name}`}
                            className="size-4 cursor-pointer align-middle accent-primary"
                            checked={picked.has(e.id)}
                            onChange={(ev) => setPicked((prev) => {
                              const next = new Set(prev);
                              if (ev.target.checked) next.add(e.id); else next.delete(e.id);
                              return next;
                            })}
                          />
                        </TableCell>
                      ) : null}
                      <TableCell>
                        <div className="flex items-center gap-2.5">
                          <UserAvatar name={e.name} />
                          <div className="min-w-0">
                            <div className="truncate text-sm font-semibold">{e.name}</div>
                            <div className="truncate text-[11px] text-muted-foreground md:hidden">{e.email || e.ldap}</div>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="hidden md:table-cell">
                        <div className="text-xs">{e.email || "—"}</div>
                        {/* Labelled: an unlabelled second line reads as a
                            stray word rather than the person's LDAP id. */}
                        {e.ldap ? (
                          <div className="text-[11px] text-muted-foreground">
                            <span className="font-medium uppercase tracking-wide">LDAP</span>{" "}
                            <span className="font-mono">{e.ldap}</span>
                          </div>
                        ) : (
                          <div className="text-[11px] text-muted-foreground/60">no LDAP</div>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant="secondary" className="font-medium">{e.jobRole}</Badge>
                      </TableCell>
                      {/* Two unrelated facts: which intake group they belong to,
                          and which hours they work. Separate columns so either
                          can be scanned down on its own. */}
                      <TableCell className="hidden sm:table-cell">
                        {e.cohort ? (
                          <span className="inline-flex items-center gap-1 text-xs">
                            <Users className="size-3 text-muted-foreground" />{e.cohort}
                          </span>
                        ) : <span className="text-xs text-muted-foreground/60">—</span>}
                      </TableCell>
                      <TableCell className="hidden sm:table-cell">
                        {e.shiftTiming ? (
                          <span className="inline-flex items-center gap-1 whitespace-nowrap text-xs">
                            <Clock className="size-3 text-muted-foreground" />{e.shiftTiming}
                          </span>
                        ) : <span className="text-xs text-muted-foreground/60">—</span>}
                      </TableCell>
                      <TableCell className="hidden sm:table-cell">
                        {todayAtt.get(e.id) ? (
                          <span className="inline-flex items-center gap-1">
                            <StatusBadge status={todayAtt.get(e.id)!.status} />
                            {todayAtt.get(e.id)!.source === "daily-check" ? <AutoMark note={todayAtt.get(e.id)!.notes} /> : null}
                          </span>
                        ) : <span className="text-xs text-muted-foreground/60">—</span>}
                      </TableCell>
                      <TableCell><StatusBadge status={e.status} /></TableCell>
                      {canManage ? (
                        <TableCell className="text-right" onClick={(ev) => ev.stopPropagation()}>
                          <div className="flex justify-end gap-1">
                            <Button variant="ghost" size="icon" className="size-7" aria-label={`Edit ${e.name}`}
                              onClick={() => { setEditing(e); setFormOpen(true); }}>
                              <Pencil className="size-3.5" />
                            </Button>
                            {e.status !== "inactive" ? (
                              <Button variant="ghost" size="icon" className="size-7 text-destructive" aria-label={`Deactivate ${e.name}`}
                                onClick={() => deactivate(e)}>
                                <UserX className="size-3.5" />
                              </Button>
                            ) : null}
                          </div>
                        </TableCell>
                      ) : null}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </Card>
        </BlurFade>
      )}

      <EmployeeFormDialog
        slug={slug}
        open={formOpen}
        onOpenChange={setFormOpen}
        employee={editing}
        shiftTemplates={summary?.project.shiftTemplates ?? []}
        onSaved={refresh}
      />
      <EmployeeSheet slug={slug} employeeId={viewing} onOpenChange={(o) => !o && setViewing(null)} canManage={canManage} />
    </div>
  );
}
