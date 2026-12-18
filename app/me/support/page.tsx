"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { LifeBuoy, Plus, Loader2 } from "lucide-react";
import { useApi, apiSend } from "@/hooks/use-api";
import { PageHeader } from "@/components/shared/page-header";
import { InfoHint } from "@/components/shared/info-hint";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { EmptyState } from "@/components/shared/empty-state";
import { TicketChat } from "@/components/shared/ticket-chat";
import { TicketStatusBadge } from "@/components/shared/ticket-status-badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { TICKET_CATEGORIES, TICKET_CATEGORY_LABELS } from "@/lib/constants";
import { fmtDateTime } from "@/lib/format";
import { isTicketUnread, markTicketViewed } from "@/lib/last-viewed";
import { cn } from "@/lib/utils";

interface TicketRow {
  id: string; subject: string; category: string; status: string;
  lastMessageAt: string; createdAt: string;
}

function SupportInner() {
  const params = useSearchParams();
  const { data, error, loading, refresh } = useApi<{ tickets: TicketRow[] }>("/api/me/tickets");
  const [selected, setSelected] = useState<string | null>(params.get("ticket"));
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ subject: "", category: "general", body: "" });
  const [creating, setCreating] = useState(false);

  const tickets = data?.tickets ?? [];
  const active = tickets.find((t) => t.id === selected) ?? null;

  useEffect(() => {
    const t = setInterval(() => void refresh(), 8000);
    return () => clearInterval(t);
  }, [refresh]);

  function openTicket(t: TicketRow) {
    setSelected(t.id);
    markTicketViewed(t.id, t.lastMessageAt);
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await apiSend("/api/me/tickets", "POST", form);
      toast.success("Ticket created — the team has been notified");
      setOpen(false);
      setForm({ subject: "", category: "general", body: "" });
      await refresh();
      const id = res.id as string;
      setSelected(id);
      markTicketViewed(id, new Date().toISOString());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create ticket");
    } finally {
      setCreating(false);
    }
  }

  if (loading && !data) return <PageSkeleton />;
  if (error) return <LoadError message={error} onRetry={refresh} />;

  return (
    <div>
      <PageHeader
        title="Support"
        description="Chat with the operations team — questions, issues, anything."
        info={<p>Each ticket is a private chat with your project&rsquo;s operations team, who are notified straight away. Replying to a resolved ticket reopens it.</p>}
        actions={
          <Button className="press-scale" onClick={() => setOpen(true)}>
            <Plus className="size-4" /> New ticket
          </Button>
        }
      />

      {tickets.length === 0 ? (
        <EmptyState icon={LifeBuoy} title="No tickets yet"
          description="Open a ticket and the operations team will reply here." />
      ) : (
        <div className="grid gap-3 lg:grid-cols-[320px_1fr]">
          <div className="space-y-1.5 lg:max-h-[70vh] lg:overflow-y-auto lg:pr-1">
            {tickets.map((t) => {
              const unread = selected !== t.id && isTicketUnread(t.id, t.lastMessageAt);
              return (
              <button key={t.id} type="button" onClick={() => openTicket(t)}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-xl border bg-card px-3 py-2.5 text-left transition-colors hover:bg-accent",
                  selected === t.id && "border-primary/40 bg-accent"
                )}>
                <div className="relative flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <LifeBuoy className="size-4" />
                  {unread ? <span className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full bg-primary ring-2 ring-card" /> : null}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className={cn("truncate text-sm", unread ? "font-bold" : "font-semibold")}>{t.subject}</span>
                    <TicketStatusBadge status={t.status} />
                  </div>
                  <div className={cn("mt-0.5 truncate text-[11px]", unread ? "font-medium text-foreground" : "text-muted-foreground")}>
                    {TICKET_CATEGORY_LABELS[t.category as keyof typeof TICKET_CATEGORY_LABELS] ?? t.category}
                    {" · "}{fmtDateTime(t.lastMessageAt)}
                  </div>
                </div>
              </button>
              );
            })}
          </div>
          <Card className="flex h-[70vh] flex-col overflow-hidden p-0">
            {active ? (
              <>
                <div className="flex items-center gap-2.5 border-b bg-background px-4 py-2.5">
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                    <LifeBuoy className="size-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold">{active.subject}</div>
                    <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                      Operations team
                      <InfoHint title="Operations team">
                        <p>Replies come from your project&rsquo;s support staff and JSAN admins. Once someone replies, your new messages notify them directly.</p>
                      </InfoHint>
                    </div>
                  </div>
                  <TicketStatusBadge status={active.status} />
                </div>
                <TicketChat key={active.id} endpoint={`/api/me/tickets/${active.id}`}
                  mineIsStaff={false} onActivity={refresh} />
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
                Select a ticket to open the conversation
              </div>
            )}
          </Card>
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>New support ticket</DialogTitle>
            <DialogDescription>The operations team is notified instantly and replies in the chat.</DialogDescription>
          </DialogHeader>
          <form onSubmit={create} className="space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>Subject *</Label>
                <InfoHint title="Subject">
                  <p>A short headline for your question (3–120 characters). It is the name of the ticket in your list.</p>
                </InfoHint>
              </div>
              <Input required minLength={3} maxLength={120} value={form.subject}
                onChange={(e) => setForm((f) => ({ ...f, subject: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>Category</Label>
                <InfoHint title="Category">
                  <p>What the ticket is about, so the team can sort it. Pick &ldquo;General question&rdquo; if unsure.</p>
                </InfoHint>
              </div>
              <Select value={form.category} onValueChange={(v) => setForm((f) => ({ ...f, category: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {TICKET_CATEGORIES.map((c) => (
                    <SelectItem key={c} value={c}>{TICKET_CATEGORY_LABELS[c]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>Message *</Label>
                <InfoHint title="Message">
                  <p>Your first message (up to 2000 characters). Include dates, places or anything that helps the team answer.</p>
                </InfoHint>
              </div>
              <Textarea required maxLength={2000} rows={4} value={form.body}
                placeholder="Describe the issue or question…"
                onChange={(e) => setForm((f) => ({ ...f, body: e.target.value }))} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={creating} className="press-scale">
                {creating ? <Loader2 className="size-4 animate-spin" /> : null} Create ticket
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function SupportPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <SupportInner />
    </Suspense>
  );
}
