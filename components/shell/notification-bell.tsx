"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  Bell, AlertTriangle, Clock, Info, CheckCircle2, MessageSquare,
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

  const alertCount = alerts?.count ?? 0;
  const urgent = alerts?.urgent ?? 0;
  const unread = notifs?.unread ?? 0;
  const badge = alertCount + unread;

  function onOpenChange(o: boolean) {
    setOpen(o);
    if (o && unread > 0) {
      void fetch("/api/notifications", { method: "POST" }).then(() =>
        setNotifs((n) => n ? { ...n, unread: 0 } : n)
      );
    }
  }

  const hasAnything = (notifs?.items.length ?? 0) > 0 || (alerts?.items.length ?? 0) > 0;

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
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
        <div className="flex items-center justify-between border-b px-3.5 py-2.5">
          <span className="text-sm font-bold">Notifications</span>
          {urgent > 0 ? <Badge variant="destructive">{urgent} urgent</Badge> : null}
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
                <Link
                  key={n.id}
                  href={n.href}
                  onClick={() => setOpen(false)}
                  className={cn(
                    "flex items-start gap-2.5 border-b px-3.5 py-2.5 text-sm transition-colors hover:bg-accent",
                    !n.read && "bg-primary/5"
                  )}
                >
                  <MessageSquare className="mt-0.5 size-4 shrink-0 text-primary" />
                  <span className="min-w-0">
                    <span className={cn("block", !n.read && "font-medium")}>{n.text}</span>
                    <span className="block text-xs text-muted-foreground">{fmtDateTime(n.createdAt)}</span>
                  </span>
                </Link>
              ))}
              {(alerts?.items ?? []).map((item) => {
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
