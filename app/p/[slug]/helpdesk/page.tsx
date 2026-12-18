"use client";

import { Suspense, use, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { LifeBuoy, BookOpen, Plus, Pencil, Trash2, Loader2, CheckCircle2, MessageSquare, Clock3, Download } from "lucide-react";
import { SummaryStrip } from "@/components/shared/summary-strip";
import { useApi, apiSend } from "@/hooks/use-api";
import { PageHeader } from "@/components/shared/page-header";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { EmptyState } from "@/components/shared/empty-state";
import { TicketChat } from "@/components/shared/ticket-chat";
import { TicketStatusBadge } from "@/components/shared/ticket-status-badge";
import { UserAvatar } from "@/components/shared/user-avatar";
import { InfoHint } from "@/components/shared/info-hint";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  TICKET_STATUSES, TICKET_STATUS_LABELS, TICKET_CATEGORY_LABELS,
} from "@/lib/constants";
import { fmtDateTime, fmtDayLabel } from "@/lib/format";
import { downloadCsv } from "@/lib/csv";
import { isTicketUnread, markTicketViewed } from "@/lib/last-viewed";
import { cn } from "@/lib/utils";

interface TicketRow {
  id: string; subject: string; category: string; status: string;
  createdByName: string; lastMessageAt: string; createdAt: string;
}
interface Article {
  id: string; title: string; category?: string; body: string;
  published: boolean; updatedAt: string;
}

function TicketsTab({ slug, initialTicket }: { slug: string; initialTicket: string | null }) {
  const [statusFilter, setStatusFilter] = useState("all");
  const { data, error, loading, refresh } = useApi<{ tickets: TicketRow[] }>(
    `/api/projects/${slug}/tickets?status=${statusFilter}`
  );
  const [selected, setSelected] = useState<string | null>(initialTicket);
  const [savingStatus, setSavingStatus] = useState(false);

  const tickets = data?.tickets ?? [];
  const active = tickets.find((t) => t.id === selected) ?? null;

  // Counts come from an unfiltered fetch so they don't just restate the
  // filter the user already picked.
  const { data: allTickets } = useApi<{ tickets: TicketRow[] }>(`/api/projects/${slug}/tickets?status=all`);
  const ticketStats = useMemo(() => {
    const rows = allTickets?.tickets ?? [];
    const openish = rows.filter((t) => t.status !== "resolved");
    const oldest = openish.reduce<string | null>(
      (acc, t) => (!acc || t.lastMessageAt < acc ? t.lastMessageAt : acc), null
    );
    return {
      open: rows.filter((t) => t.status === "open").length,
      in_progress: rows.filter((t) => t.status === "in_progress").length,
      resolved: rows.filter((t) => t.status === "resolved").length,
      unread: rows.filter((t) => isTicketUnread(t.id, t.lastMessageAt)).length,
      oldest: oldest ? fmtDayLabel(oldest) : null,
    };
  }, [allTickets]);

  useEffect(() => {
    const t = setInterval(() => void refresh(), 8000);
    return () => clearInterval(t);
  }, [refresh]);

  function openTicket(t: TicketRow) {
    setSelected(t.id);
    markTicketViewed(t.id, t.lastMessageAt);
  }

  async function setStatus(id: string, status: string) {
    setSavingStatus(true);
    try {
      await apiSend(`/api/projects/${slug}/tickets/${id}`, "PATCH", { status });
      toast.success(`Ticket marked ${TICKET_STATUS_LABELS[status as keyof typeof TICKET_STATUS_LABELS]}`);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally {
      setSavingStatus(false);
    }
  }

  function exportCsv() {
    downloadCsv(`${slug}-helpdesk-tickets.csv`, tickets.map((t) => ({
      Subject: t.subject, Category: TICKET_CATEGORY_LABELS[t.category as keyof typeof TICKET_CATEGORY_LABELS] ?? t.category,
      Status: TICKET_STATUS_LABELS[t.status as keyof typeof TICKET_STATUS_LABELS] ?? t.status,
      "Opened by": t.createdByName, Opened: fmtDateTime(t.createdAt), "Last message": fmtDateTime(t.lastMessageAt),
    })));
    toast.success("Tickets CSV downloaded");
  }

  if (loading && !data) return <PageSkeleton />;
  if (error) return <LoadError message={error} onRetry={refresh} />;

  return (
    <div>
      {/* Ticket load at a glance — each figure narrows the list below it. */}
      <SummaryStrip
        stats={[
          { label: "open", value: ticketStats.open, icon: LifeBuoy,
            tone: ticketStats.open ? "warning" : "success",
            onClick: () => setStatusFilter("open"), active: statusFilter === "open",
            info: <p>Tickets with status Open — the driver is waiting for a first reply — out of this project&apos;s latest 200.</p> },
          { label: "in progress", value: ticketStats.in_progress, icon: Loader2,
            onClick: () => setStatusFilter("in_progress"), active: statusFilter === "in_progress",
            info: <p>Tickets with status In progress — the team has replied — out of this project&apos;s latest 200.</p> },
          { label: "resolved", value: ticketStats.resolved, icon: CheckCircle2, tone: "success",
            onClick: () => setStatusFilter("resolved"), active: statusFilter === "resolved",
            info: <p>Tickets marked Resolved, out of this project&apos;s latest 200.</p> },
          { label: "unread", value: ticketStats.unread, icon: MessageSquare,
            tone: ticketStats.unread ? "warning" : "default",
            hint: ticketStats.unread ? "new driver messages" : "nothing new",
            info: <p>Tickets with a message newer than when you last opened them in this browser. &quot;Seen&quot; is remembered per device.</p> },
          { label: "waiting longest", value: ticketStats.oldest ?? "—", icon: Clock3,
            hint: ticketStats.oldest ? "since a driver last wrote" : undefined,
            info: <p>The day the oldest last message on an unresolved ticket was sent — start there. &quot;—&quot; when nothing is waiting.</p> },
        ]}
      />

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            {TICKET_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>{TICKET_STATUS_LABELS[s]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <InfoHint title="Status filter">
          <p>Narrows the list to one status. Open = awaiting a first reply, In progress = team replied, Resolved = closed (reopens if the driver writes again).</p>
        </InfoHint>
        {tickets.length ? (
          <span className="inline-flex items-center gap-1">
            <Button variant="outline" size="sm" onClick={exportCsv}><Download className="size-3.5" /> Export CSV</Button>
            <InfoHint title="Export CSV">
              <p>Downloads the tickets in the list (status filter applies) as a spreadsheet — subject, category, status, opener and times. Chat messages are not included.</p>
            </InfoHint>
          </span>
        ) : null}
        <InfoHint title="Ticket list">
          <p>Tickets drivers opened from their portal&apos;s Support tab, newest activity first (up to 200). A blue dot means a message you haven&apos;t opened yet.</p>
        </InfoHint>
      </div>

      {tickets.length === 0 ? (
        <EmptyState icon={LifeBuoy} title="No tickets"
          description="Driver tickets will appear here the moment they're opened." />
      ) : (
        <div className="grid gap-3 lg:grid-cols-[340px_1fr]">
          <div className="space-y-1.5 lg:max-h-[68vh] lg:overflow-y-auto lg:pr-1">
            {tickets.map((t) => {
              const unread = selected !== t.id && isTicketUnread(t.id, t.lastMessageAt);
              return (
              <button key={t.id} type="button" onClick={() => openTicket(t)}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-xl border bg-card px-3 py-2.5 text-left transition-colors hover:bg-accent",
                  selected === t.id && "border-primary/40 bg-accent"
                )}>
                <div className="relative shrink-0">
                  <UserAvatar name={t.createdByName} className="size-9 text-[11px]" />
                  {unread ? <span className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full bg-primary ring-2 ring-card" /> : null}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className={cn("truncate text-sm", unread ? "font-bold" : "font-semibold")}>{t.createdByName}</span>
                    <TicketStatusBadge status={t.status} />
                  </div>
                  <div className={cn("mt-0.5 truncate text-[11px]", unread ? "text-foreground" : "text-muted-foreground")}>
                    <span className={cn(unread ? "font-semibold" : "font-medium text-foreground/80")}>{t.subject}</span>
                    {" · "}{TICKET_CATEGORY_LABELS[t.category as keyof typeof TICKET_CATEGORY_LABELS] ?? t.category}
                    {" · "}{fmtDateTime(t.lastMessageAt)}
                  </div>
                </div>
              </button>
              );
            })}
          </div>
          <Card className="flex h-[68vh] flex-col overflow-hidden p-0">
            {active ? (
              <>
                <div className="flex items-center gap-2.5 border-b bg-background px-4 py-2.5">
                  <UserAvatar name={active.createdByName} className="size-8 shrink-0 text-[10px]" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold">{active.createdByName}</div>
                    <div className="truncate text-[11px] text-muted-foreground">
                      {active.subject} · opened {fmtDateTime(active.createdAt)}
                    </div>
                  </div>
                  <Select value={active.status} disabled={savingStatus}
                    onValueChange={(v) => setStatus(active.id, v)}>
                    <SelectTrigger className="h-8 w-36 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {TICKET_STATUSES.map((s) => (
                        <SelectItem key={s} value={s}>{TICKET_STATUS_LABELS[s]}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <InfoHint title="Ticket status">
                    <p>Changes the status and notifies the driver. Replying moves Open to In progress automatically; set Resolved once the question is answered.</p>
                  </InfoHint>
                </div>
                <TicketChat key={active.id} endpoint={`/api/projects/${slug}/tickets/${active.id}`}
                  mineIsStaff onActivity={refresh} />
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
                Select a ticket to open the conversation
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}

const EMPTY_ARTICLE = { title: "", category: "", body: "", published: true };

function KbTab({ slug }: { slug: string }) {
  const { data, error, loading, refresh } = useApi<{ articles: Article[] }>(`/api/projects/${slug}/kb`);
  const [editing, setEditing] = useState<Article | "new" | null>(null);
  const [form, setForm] = useState(EMPTY_ARTICLE);
  const [saving, setSaving] = useState(false);

  function openEditor(a: Article | "new") {
    setEditing(a);
    setForm(a === "new" ? EMPTY_ARTICLE : {
      title: a.title, category: a.category ?? "", body: a.body, published: a.published,
    });
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      // Send category as-is, including "" — dropping it via `|| undefined` would
      // vanish from the JSON body entirely, and the PATCH handler treats an
      // absent key as "leave unchanged", so clearing the field would silently
      // keep the old category instead of removing it.
      if (editing === "new") await apiSend(`/api/projects/${slug}/kb`, "POST", form);
      else if (editing) await apiSend(`/api/projects/${slug}/kb/${editing.id}`, "PATCH", form);
      toast.success(editing === "new" ? "Article created" : "Article updated");
      setEditing(null);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  }

  async function remove(a: Article) {
    if (!confirm(`Delete "${a.title}"?`)) return;
    try {
      await apiSend(`/api/projects/${slug}/kb/${a.id}`, "DELETE");
      toast.success("Article deleted");
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    }
  }

  if (loading && !data) return <PageSkeleton />;
  if (error) return <LoadError message={error} onRetry={refresh} />;

  return (
    <div>
      <div className="mb-3 flex items-center justify-end gap-1.5">
        <InfoHint title="Knowledge base">
          <p>Help articles for drivers — policies, how-tos, FAQs — drafts included. Published ones appear in every driver&apos;s portal Knowledge base.</p>
        </InfoHint>
        <Button className="press-scale" onClick={() => openEditor("new")}>
          <Plus className="size-4" /> New article
        </Button>
      </div>
      {(data?.articles ?? []).length === 0 ? (
        <EmptyState icon={BookOpen} title="No articles yet"
          description="Publish guides drivers can read in their portal — policies, how-tos, FAQs." />
      ) : (
        <div className="space-y-2">
          {data!.articles.map((a) => (
            <Card key={a.id} className="px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <BookOpen className="size-4 shrink-0 text-primary" />
                <span className="text-sm font-semibold">{a.title}</span>
                {a.category ? <Badge variant="secondary" className="text-[10px]">{a.category}</Badge> : null}
                {!a.published ? (
                  <span className="inline-flex items-center gap-1">
                    <Badge variant="outline" className="text-[10px]">Draft</Badge>
                    <InfoHint title="Draft">
                      <p>Not published yet, so only staff on this Helpdesk page can see it — drivers cannot.</p>
                    </InfoHint>
                  </span>
                ) : null}
                <span className="ml-auto text-[11px] text-muted-foreground">Updated {fmtDateTime(a.updatedAt)}</span>
                <Button variant="outline" size="sm" onClick={() => openEditor(a)}>
                  <Pencil className="size-3.5" /> Edit
                </Button>
                <Button variant="outline" size="sm" className="text-destructive" onClick={() => remove(a)}>
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
              <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{a.body}</p>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editing === "new" ? "New article" : "Edit article"}</DialogTitle>
            <DialogDescription>Published articles appear in every driver&apos;s Knowledge base tab.</DialogDescription>
          </DialogHeader>
          <form onSubmit={save} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-[1fr_180px]">
              <div className="space-y-1.5">
                <span className="inline-flex items-center gap-1">
                  <Label>Title *</Label>
                  <InfoHint title="Title">
                    <p>The heading drivers see in their Knowledge base list. Required, 3–120 characters.</p>
                  </InfoHint>
                </span>
                <Input required minLength={3} maxLength={120} value={form.title}
                  onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <span className="inline-flex items-center gap-1">
                  <Label>Category</Label>
                  <InfoHint title="Category">
                    <p>Optional tag (up to 40 characters), e.g. &quot;Leave&quot; or &quot;Vehicles&quot;. Shown as a badge and searchable by drivers.</p>
                  </InfoHint>
                </span>
                <Input maxLength={40} placeholder="e.g. Leave" value={form.category}
                  onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))} />
              </div>
            </div>
            <div className="space-y-1.5">
              <span className="inline-flex items-center gap-1">
                <Label>Body *</Label>
                <InfoHint title="Body">
                  <p>The article text drivers read. Plain text, up to 20,000 characters. Required.</p>
                </InfoHint>
              </span>
              <Textarea required maxLength={20000} rows={10} value={form.body}
                onChange={(e) => setForm((f) => ({ ...f, body: e.target.value }))} />
            </div>
            <div className="flex items-center justify-between rounded-lg border bg-muted/30 px-3 py-2">
              <span className="inline-flex items-center gap-1">
                <Label htmlFor="kb-published" className="text-sm">Published (visible to drivers)</Label>
                <InfoHint title="Published (visible to drivers)">
                  <p>On: every driver on this project sees it in their Knowledge base. Off: saved as a Draft only staff can see.</p>
                </InfoHint>
              </span>
              <Switch id="kb-published" checked={form.published}
                onCheckedChange={(v) => setForm((f) => ({ ...f, published: v }))} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
              <Button type="submit" disabled={saving} className="press-scale">
                {saving ? <Loader2 className="size-4 animate-spin" /> : null} Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function HelpdeskInner({ slug }: { slug: string }) {
  const params = useSearchParams();
  const [tab, setTab] = useState("tickets");
  return (
    <div>
      <PageHeader
        title="Helpdesk"
        description="Driver support chat and the knowledge base they see in their portal."
        info={<p>Each question a driver asks from their portal&apos;s Support tab becomes a ticket chat here. The Knowledge base holds articles drivers can read before asking.</p>}
      />
      <div className="mb-4 flex items-center gap-1.5">
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList>
            <TabsTrigger value="tickets"><LifeBuoy className="size-3.5" /> Tickets</TabsTrigger>
            <TabsTrigger value="kb"><BookOpen className="size-3.5" /> Knowledge base</TabsTrigger>
          </TabsList>
        </Tabs>
        <InfoHint title="Tickets / Knowledge base">
          <p>Tickets are drivers&apos; support conversations. Knowledge base articles are written once; published ones show in every driver&apos;s portal.</p>
        </InfoHint>
      </div>
      {tab === "tickets"
        ? <TicketsTab slug={slug} initialTicket={params.get("ticket")} />
        : <KbTab slug={slug} />}
    </div>
  );
}

export default function HelpdeskPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  return (
    <Suspense fallback={<PageSkeleton />}>
      <HelpdeskInner slug={slug} />
    </Suspense>
  );
}
