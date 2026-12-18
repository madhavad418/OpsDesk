"use client";

import { useState } from "react";
import { Search, ChevronLeft, ChevronRight, ScrollText, ChevronDown, ChevronUp, Download } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { EmptyState } from "@/components/shared/empty-state";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { downloadCsv } from "@/lib/csv";
import { fmtDateTime } from "@/lib/format";
import { InfoHint } from "@/components/shared/info-hint";

const ENTITIES = [
  "all", "auth", "user", "project", "member", "employee", "attendance", "daily",
  "leave", "control", "record", "document",
];

interface Entry {
  id: string; projectName?: string; actorName: string; actorRole?: string;
  action: string; entity: string; entityId?: string; summary: string;
  meta?: Record<string, unknown>; ip?: string; createdAt: string;
}

/** Shared deep-audit viewer — pass the project endpoint or the global admin
 *  one. Supports entity/actor/date-range/text filters and an expandable row
 *  showing the full structured `meta` payload behind each entry. */
export function AuditTable({ endpoint, showProject }: { endpoint: string; showProject?: boolean }) {
  const [entity, setEntity] = useState("all");
  const [actor, setActor] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [q, setQ] = useState("");
  const [applied, setApplied] = useState("");
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState<string | null>(null);

  const params = new URLSearchParams({
    entity, actor, q: applied, page: String(page),
    ...(from ? { from } : {}), ...(to ? { to } : {}),
  });
  const { data, error, loading, refresh } = useApi<{
    entries: Entry[]; actors: string[]; total: number; page: number; pageSize: number;
  }>(`${endpoint}?${params.toString()}`);

  function exportCsv() {
    if (!data) return;
    downloadCsv("audit-log.csv", data.entries.map((e) => ({
      When: fmtDateTime(e.createdAt),
      ...(showProject ? { Project: e.projectName ?? "" } : {}),
      Actor: e.actorName,
      Role: e.actorRole ?? "",
      Action: e.action,
      Entity: e.entity,
      Summary: e.summary,
      IP: e.ip ?? "",
    })));
  }

  if (loading && !data) return <PageSkeleton />;
  if (error) return <LoadError message={error} onRetry={refresh} />;

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-end gap-2">
        <form
          className="relative min-w-52 flex-1 sm:max-w-xs"
          onSubmit={(e) => { e.preventDefault(); setPage(1); setApplied(q); }}
        >
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input placeholder="Search summaries… (press Enter)" className="pl-9 pr-8"
            value={q} onChange={(e) => setQ(e.target.value)} />
          <InfoHint title="Search summaries" className="absolute right-2.5 top-1/2 -translate-y-1/2">
            <p>Finds entries whose summary text contains what you type, ignoring case. Use the entity, actor and date filters for the rest.</p>
          </InfoHint>
        </form>
        <span className="inline-flex items-center gap-1">
          <Select value={entity} onValueChange={(v) => { setEntity(v); setPage(1); }}>
            <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
            <SelectContent>
              {ENTITIES.map((e) => (
                <SelectItem key={e} value={e}>{e === "all" ? "All entities" : e}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <InfoHint title="Entity">
            <p>The kind of thing changed — e.g. auth = sign-ins, employee = roster, attendance and leave, record = compliance checks. &quot;All entities&quot; includes kinds not listed.</p>
          </InfoHint>
        </span>
        <span className="inline-flex items-center gap-1">
          <Select value={actor} onValueChange={(v) => { setActor(v); setPage(1); }}>
            <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All actors</SelectItem>
              {(data?.actors ?? []).map((a) => <SelectItem key={a} value={a}>{a}</SelectItem>)}
            </SelectContent>
          </Select>
          <InfoHint title="Actor">
            <p>Who made the change, from every name ever in this log. Automatic jobs such as scheduled reminders appear as &quot;System&quot;.</p>
          </InfoHint>
        </span>
        <div className="flex items-center gap-1">
          <Input type="date" className="w-36" value={from} max={to || undefined}
            onChange={(e) => { setFrom(e.target.value); setPage(1); }} aria-label="From date" />
          <span className="text-xs text-muted-foreground">→</span>
          <Input type="date" className="w-36" value={to} min={from || undefined}
            onChange={(e) => { setTo(e.target.value); setPage(1); }} aria-label="To date" />
          <InfoHint title="Date range">
            <p>Entries from the first date to the second, both included; leave one empty for no limit. Days run midnight to midnight UTC.</p>
          </InfoHint>
        </div>
        {(from || to || actor !== "all" || entity !== "all" || applied) ? (
          <Button variant="ghost" size="sm" onClick={() => { setFrom(""); setTo(""); setActor("all"); setEntity("all"); setQ(""); setApplied(""); setPage(1); }}>
            Clear filters
          </Button>
        ) : null}
        <span className="ml-auto inline-flex items-center gap-1">
          <Button variant="outline" size="sm" onClick={exportCsv} disabled={!data?.entries.length}>
            <Download className="size-3.5" /> Export CSV
          </Button>
          <InfoHint title="Export CSV">
            <p>Downloads the entries on this page (up to 50) with your filters applied, including {showProject ? "project, " : ""}actor, action, summary and IP address.</p>
          </InfoHint>
        </span>
      </div>

      {(data?.entries ?? []).length === 0 ? (
        <EmptyState icon={ScrollText} title="No audit entries" description="Try widening your filters." />
      ) : (
        <Card className="overflow-hidden py-0">
          <div className="divide-y">
            <div className="hidden bg-muted/40 px-4 py-2 text-xs font-semibold text-muted-foreground sm:grid sm:grid-cols-[140px_1fr_140px_auto] sm:gap-3">
              <span className="inline-flex items-center gap-1">When
                <InfoHint title="When"><p>The date and time the change was saved, newest first.</p></InfoHint>
              </span>
              <span className="inline-flex items-center gap-1">Summary
                <InfoHint title="Summary">
                  <p>{showProject ? "The project in [brackets] (or \"Global\"), then a" : "A"} short action code (e.g. member.add), then a plain-English sentence of what changed.</p>
                </InfoHint>
              </span>
              <span className="inline-flex items-center gap-1">Actor
                <InfoHint title="Actor"><p>The person who made the change, with their role in brackets when recorded. &quot;System&quot; means an automatic job.</p></InfoHint>
              </span>
              <span />
            </div>
            {data!.entries.map((e) => (
              <div key={e.id}>
                <button
                  onClick={() => setExpanded(expanded === e.id ? null : e.id)}
                  className="grid w-full grid-cols-1 gap-1 px-4 py-2.5 text-left text-sm transition-colors hover:bg-accent sm:grid-cols-[140px_1fr_140px_auto] sm:items-center sm:gap-3"
                >
                  <span className="whitespace-nowrap text-xs text-muted-foreground">{fmtDateTime(e.createdAt)}</span>
                  <span className="min-w-0 truncate">
                    {showProject ? <span className="mr-1 text-xs text-muted-foreground">[{e.projectName}]</span> : null}
                    <Badge variant="outline" className="mr-1.5 font-mono text-[10px]">{e.action}</Badge>
                    {e.summary}
                  </span>
                  <span className="truncate text-xs">
                    {e.actorName}{e.actorRole ? <span className="text-muted-foreground"> ({e.actorRole})</span> : null}
                  </span>
                  {expanded === e.id ? <ChevronUp className="size-4 shrink-0 text-muted-foreground" /> : <ChevronDown className="size-4 shrink-0 text-muted-foreground" />}
                </button>
                {expanded === e.id ? (
                  <div className="border-t bg-muted/20 px-4 py-3 text-xs">
                    <div className="grid gap-1.5 sm:grid-cols-2">
                      <div className="flex items-center gap-1"><span className="text-muted-foreground">Entity:</span> {e.entity}{e.entityId ? ` · ${e.entityId}` : ""}
                        <InfoHint title="Entity"><p>The kind of thing changed, followed by its internal ID — useful for telling apart two changes to the same item.</p></InfoHint>
                      </div>
                      <div className="flex items-center gap-1"><span className="text-muted-foreground">IP:</span> {e.ip ?? "—"}
                        <InfoHint title="IP"><p>The network address the request came from, as reported by the server. &quot;—&quot; for automatic jobs or when it was not available.</p></InfoHint>
                      </div>
                    </div>
                    {e.meta ? (
                      <pre className="mt-2 max-h-64 overflow-auto rounded-md bg-background p-2.5 text-[11px]">
                        {JSON.stringify(e.meta, null, 2)}
                      </pre>
                    ) : (
                      <p className="mt-2 text-muted-foreground">No additional detail recorded for this entry.</p>
                    )}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
          <div className="flex items-center justify-between border-t px-4 py-2">
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">Page {page} of {totalPages} · {data?.total ?? 0} entries
              <InfoHint title="Entries"><p>How many entries match your current filters in total, 50 per page.</p></InfoHint>
            </span>
            <div className="flex gap-1">
              <Button variant="outline" size="icon" className="size-7" disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)} aria-label="Previous page">
                <ChevronLeft className="size-4" />
              </Button>
              <Button variant="outline" size="icon" className="size-7" disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)} aria-label="Next page">
                <ChevronRight className="size-4" />
              </Button>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
