"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Loader2, SendHorizonal } from "lucide-react";
import { useApi, apiSend } from "@/hooks/use-api";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { UserAvatar } from "@/components/shared/user-avatar";
import { cn } from "@/lib/utils";
import { fmtTime, fmtDayLabel } from "@/lib/format";

export interface TicketDetail {
  id: string;
  subject: string;
  category: string;
  status: string;
  createdByName: string;
  messages: { authorName: string; staff: boolean; body: string; at: string }[];
}

interface Group {
  authorName: string;
  mine: boolean;
  messages: { body: string; at: string }[];
}
type Row = { kind: "day"; label: string } | { kind: "group"; group: Group };

const GROUP_WINDOW_MS = 5 * 60 * 1000;

/** Groups consecutive same-author messages (Teams/Slack-style — one avatar
 *  and name per burst, not per line) and inserts day separators. */
function buildRows(
  messages: TicketDetail["messages"],
  mineIsStaff: boolean
): Row[] {
  const rows: Row[] = [];
  let lastDay = "";
  let current: Group | null = null;

  for (const m of messages) {
    const day = fmtDayLabel(m.at);
    if (day !== lastDay) {
      rows.push({ kind: "day", label: day });
      lastDay = day;
      current = null;
    }
    const mine = m.staff === mineIsStaff;
    const sameBurst = current
      && current.authorName === m.authorName
      && current.mine === mine
      && new Date(m.at).getTime() - new Date(current.messages.at(-1)!.at).getTime() < GROUP_WINDOW_MS;
    if (sameBurst && current) {
      current.messages.push({ body: m.body, at: m.at });
    } else {
      current = { authorName: m.authorName, mine, messages: [{ body: m.body, at: m.at }] };
      rows.push({ kind: "group", group: current });
    }
  }
  return rows;
}

/** Chat-style ticket thread shared by the driver portal and the staff
 *  helpdesk. `endpoint` serves GET (thread) and POST (new message).
 *  ponytail: near-real-time via 4s polling — swap for SSE/WebSocket if
 *  chat volume ever makes polling noticeable. */
export function TicketChat({
  endpoint, mineIsStaff, disabled, onActivity,
}: {
  endpoint: string;
  mineIsStaff: boolean;
  disabled?: boolean;
  onActivity?: () => void;
}) {
  const { data, error, loading, refresh } = useApi<{ ticket: TicketDetail }>(endpoint);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const count = data?.ticket.messages.length ?? 0;

  const rows = useMemo(
    () => (data ? buildRows(data.ticket.messages, mineIsStaff) : []),
    [data, mineIsStaff]
  );

  useEffect(() => {
    const t = setInterval(() => void refresh(), 4000);
    return () => clearInterval(t);
  }, [refresh]);

  useEffect(() => {
    // Pin to the newest message whenever one arrives.
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [count]);

  async function send() {
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      await apiSend(endpoint, "POST", { body });
      setDraft("");
      await refresh();
      onActivity?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to send");
    } finally {
      setSending(false);
    }
  }

  if (loading && !data) {
    return <div className="flex h-40 items-center justify-center"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>;
  }
  if (error) return <p className="p-4 text-sm text-destructive">{error}</p>;
  if (!data) return null;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-muted/20">
      <div ref={scrollRef} className="min-h-0 flex-1 space-y-1 overflow-y-auto px-4 py-4">
        {rows.map((row, i) =>
          row.kind === "day" ? (
            <div key={`day-${i}`} className="my-3 flex items-center justify-center">
              <span className="rounded-full bg-background px-3 py-1 text-[11px] font-medium text-muted-foreground shadow-sm ring-1 ring-border">
                {row.label}
              </span>
            </div>
          ) : (
            <div key={`group-${i}`}
              className={cn("flex items-end gap-2 pt-2.5", row.group.mine ? "flex-row-reverse" : "flex-row")}>
              {!row.group.mine ? (
                <UserAvatar name={row.group.authorName} className="mb-0.5 size-7 shrink-0 text-[10px]" />
              ) : (
                <div className="w-7 shrink-0" />
              )}
              <div className={cn("flex max-w-[78%] min-w-0 flex-col gap-0.5", row.group.mine ? "items-end" : "items-start")}>
                {!row.group.mine ? (
                  <span className="px-1 text-[11px] font-semibold text-muted-foreground">{row.group.authorName}</span>
                ) : null}
                {row.group.messages.map((m, mi) => (
                  <div key={mi} className={cn(
                    "group flex items-end gap-1.5",
                    row.group.mine ? "flex-row-reverse" : "flex-row"
                  )}>
                    <div className={cn(
                      "whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-sm shadow-sm",
                      row.group.mine
                        ? "rounded-br-md bg-primary text-primary-foreground"
                        : "rounded-bl-md border bg-card"
                    )}>
                      {m.body}
                    </div>
                    <span className="shrink-0 pb-0.5 text-[10px] text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100">
                      {fmtTime(m.at)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )
        )}
      </div>
      <div className="flex items-end gap-2 border-t bg-background p-3">
        <Textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); }
          }}
          placeholder={disabled ? "This ticket is resolved" : "Type a message… (Enter to send)"}
          disabled={disabled || sending}
          rows={1}
          className="max-h-28 min-h-9 flex-1 resize-none rounded-full px-4"
        />
        <Button size="icon" className="press-scale shrink-0 rounded-full" onClick={send}
          disabled={disabled || sending || !draft.trim()} aria-label="Send message">
          {sending ? <Loader2 className="size-4 animate-spin" /> : <SendHorizonal className="size-4" />}
        </Button>
      </div>
    </div>
  );
}
