"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  Bell, AlertTriangle, Clock, Info, CheckCircle2, MessageSquare, CheckCheck, Trash2, X,
} from "lucide-react";
import {
  Popover, PopoverContent, PopoverTrigger,
} from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { fmtDateTime } from "@/lib/format";

interface AlertItem {
  id: string;
  severity: "overdue" | "warning" | "info";
  title: string;
  detail: string;
  href: string;
}

const HIDE_KEY = "opsdesk:hidden-alerts";
const HIDE_MS = 24 * 60 * 60 * 1000;

interface Notif { id: string; text: string; href: string; read: boolean; createdAt: string }

const ICON = { overdue: AlertTriangle, warning: Clock, info: Info } as const;
const COLOR = {
  overdue: "text-red-600 dark:text-red-400",
  warning: "text-amber-600 dark:text-amber-400",
  info: "text-sky-600 dark:text-sky-400",
} as const;

/** One bell, two feeds: the user's personal notifications (helpdesk chat,
 *  ticket updates — every portal) plus the project/admin alerts feed when an
 *  endpoint is provided. Opening the bell marks personal notifications read. */
export function NotificationBell({ alertsEndpoint }: { alertsEndpoint?: string }) {
  const [alerts, setAlerts] = useState<{ count: number; urgent: number; items: AlertItem[] } | null>(null);
  const [notifs, setNotifs] = useState<{ unread: number; items: Notif[] } | null>(null);
  const [open, setOpen] = useState(false);
  const timers = useRef<ReturnType<typeof setInterval>[]>([]);

  useEffect(() => {
    let cancelled = false;
    async function poll(url: string, apply: (json: never) => void) {
      try {
        const res = await fetch(url, { cache: "no-store" });
        if (res.ok && !cancelled) apply(await res.json() as never);
      } catch { /* silent — bell keeps last-known state */ }
    }
    const loadNotifs = () => poll("/api/notifications", (j) => setNotifs(j));
    loadNotifs();
    timers.current.push(setInterval(loadNotifs, 30_000));
    if (alertsEndpoint) {
      const loadAlerts = () => poll(alertsEndpoint, (j) => setAlerts(j));
      loadAlerts();
      timers.current.push(setInterval(loadAlerts, 60_000));
    }
    return () => {
      cancelled = true;
      timers.current.forEach(clearInterval);
      timers.current = [];
    };
  }, [alertsEndpoint]);

  // Live alerts can't be deleted (they come from the data), so "Clear all"
  // hides the current ones in this browser for a day. One that changes
  // severity, or a new one, shows again straight away.
  // Alerts load after mount, so reading storage up front can't change the
  // server-rendered markup.
  const [hidden, setHidden] = useState<Record<string, number>>(() => {
    if (typeof window === "undefined") return {};
    try {
      const raw = JSON.parse(localStorage.getItem(HIDE_KEY) ?? "{}") as Record<string, number>;
      return Object.fromEntries(Object.entries(raw).filter(([, at]) => Date.now() - at < HIDE_MS));
    } catch { return {}; }
  });
  const alertKey = (a: AlertItem) => `${a.id}|${a.severity}`;
  const visibleAlerts = (alerts?.items ?? []).filter((a) => !hidden[alertKey(a)]);
  const hiddenCount = (alerts?.items.length ?? 0) - visibleAlerts.length;

  const alertCount = Math.max(0, (alerts?.count ?? 0) - hiddenCount);
  const urgent = visibleAlerts.filter((a) => a.severity === "overdue").length && (alerts?.urgent ?? 0);
  const unread = notifs?.unread ?? 0;
  const badge = alertCount + unread;

  async function markRead(id?: string) {
    setNotifs((n) => n && {
      unread: id ? Math.max(0, n.unread - (n.items.some((i) => i.id === id && !i.read) ? 1 : 0)) : 0,
      items: n.items.map((i) => (!id || i.id === id ? { ...i, read: true } : i)),
    });
    await fetch("/api/notifications", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(id ? { id } : {}),
    }).catch(() => {});
  }
  async function remove(id: string) {
    setNotifs((n) => n && {
      unread: Math.max(0, n.unread - (n.items.some((i) => i.id === id && !i.read) ? 1 : 0)),
      items: n.items.filter((i) => i.id !== id),
    });
    await fetch(`/api/notifications?id=${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => {});
  }
  async function clearAll() {
    const next = { ...hidden };
    for (const a of alerts?.items ?? []) next[alertKey(a)] = Date.now();
    setHidden(next);
    localStorage.setItem(HIDE_KEY, JSON.stringify(next));
    setNotifs({ unread: 0, items: [] });
    await fetch("/api/notifications", { method: "DELETE" }).catch(() => {});
  }

  const hasAnything = (notifs?.items.length ?? 0) > 0 || visibleAlerts.length > 0;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={`Notifications${badge ? `, ${badge} active` : ""}`}>
          <Bell className="size-[18px]" />
          {badge > 0 ? (
            <span
              className={cn(
                "absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold text-white",
                urgent > 0 ? "bg-red-600" : unread > 0 ? "bg-primary" : "bg-amber-500"
              )}
            >
              {badge > 99 ? "99+" : badge}
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="flex items-center justify-between gap-2 border-b px-3.5 py-2.5">
          <span className="flex items-center gap-2 text-sm font-bold">
            Notifications
            {urgent > 0 ? <Badge variant="destructive">{urgent} urgent</Badge> : null}
          </span>
          {hasAnything ? (
            <span className="flex items-center gap-1">
              <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" disabled={!unread} onClick={() => markRead()}
                title="Mark all as read">
                <CheckCheck className="size-3.5" /> Mark all read
              </Button>
              <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-red-600 hover:text-red-700" onClick={clearAll}
                title="Remove all notifications">
                <Trash2 className="size-3.5" /> Clear all
              </Button>
            </span>
          ) : null}
        </div>
        <div className="max-h-96 overflow-y-auto">
          {!hasAnything ? (
            <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
              <CheckCircle2 className="size-6 text-emerald-500" />
              <p className="text-xs text-muted-foreground">All clear — nothing needs attention.</p>
            </div>
          ) : (
            <>
              {(notifs?.items ?? []).map((n) => (
                <div key={n.id} className={cn("group relative border-b transition-colors hover:bg-accent", !n.read && "bg-primary/5")}>
                  <Link
                    href={n.href}
                    onClick={() => { setOpen(false); if (!n.read) void markRead(n.id); }}
                    className="flex items-start gap-2.5 py-2.5 pl-3.5 pr-9 text-sm"
                  >
                    <MessageSquare className="mt-0.5 size-4 shrink-0 text-primary" />
                    <span className="min-w-0">
                      <span className={cn("block", !n.read && "font-medium")}>{n.text}</span>
                      <span className="block text-xs text-muted-foreground">
                        {fmtDateTime(n.createdAt)}{!n.read ? <span className="ml-1.5 inline-block size-1.5 rounded-full bg-primary align-middle" /> : null}
                      </span>
                    </span>
                  </Link>
                  <button onClick={() => remove(n.id)} aria-label="Remove notification" title="Remove"
                    className="absolute right-2 top-2 flex size-6 items-center justify-center rounded text-muted-foreground opacity-60 hover:bg-background hover:text-foreground group-hover:opacity-100">
                    <X className="size-3.5" />
                  </button>
                </div>
              ))}
              {visibleAlerts.map((item) => {
                const Icon = ICON[item.severity];
                return (
                  <Link
                    key={item.id}
                    href={item.href}
                    onClick={() => setOpen(false)}
                    className="flex items-start gap-2.5 border-b px-3.5 py-2.5 text-sm transition-colors last:border-0 hover:bg-accent"
                  >
                    <Icon className={cn("mt-0.5 size-4 shrink-0", COLOR[item.severity])} />
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{item.title}</span>
                      <span className="block truncate text-xs text-muted-foreground">{item.detail}</span>
                    </span>
                  </Link>
                );
              })}
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
