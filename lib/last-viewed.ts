/** Client-only "have I seen this ticket's latest message" tracker — a small
 *  localStorage map, not a DB field. Per-device, not synced across devices;
 *  ponytail: good enough for "is there a bold dot on this row", upgrade to
 *  a server-side lastViewedAt if cross-device unread state is ever needed. */
const KEY = "opsdesk-ticket-last-viewed";

function readMap(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}");
  } catch {
    return {};
  }
}

export function markTicketViewed(ticketId: string, at: string): void {
  if (typeof window === "undefined") return;
  try {
    const map = readMap();
    map[ticketId] = at;
    localStorage.setItem(KEY, JSON.stringify(map));
  } catch {
    // storage disabled/full — unread badges just won't persist, non-fatal
  }
}

export function isTicketUnread(ticketId: string, lastMessageAt: string): boolean {
  const seen = readMap()[ticketId];
  return !seen || new Date(lastMessageAt).getTime() > new Date(seen).getTime();
}
