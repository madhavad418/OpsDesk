"use client";

import { useEffect, useSyncExternalStore } from "react";

/** The URL doesn't change under this hook while a page is open, so there is
 *  nothing to subscribe to; the server snapshot is null, which keeps the
 *  first client render identical to the server's (no hydration mismatch). */
const noSubscribe = () => () => {};
const readFocus = () => new URLSearchParams(window.location.search).get("focus");
const serverFocus = () => null;

/** `?focus=<id>` — the person or vehicle a blocker link points at. Returns the
 *  id so the page can highlight the row, and scrolls it into view once it has
 *  actually rendered (the data arrives after the URL does). */
export function useFocusRow() {
  const id = useSyncExternalStore(noSubscribe, readFocus, serverFocus);

  useEffect(() => {
    if (!id) return;
    let tries = 0;
    const timer = setInterval(() => {
      const el = document.getElementById(`focus-${id}`);
      if (el || ++tries > 25) {
        clearInterval(timer);
        el?.scrollIntoView({ block: "center", behavior: "smooth" });
      }
    }, 200);
    return () => clearInterval(timer);
  }, [id]);

  return id;
}

/** The highlight itself — one ring, so every page marks a focused row alike. */
export const FOCUS_RING = "bg-primary/[0.07] ring-2 ring-primary ring-offset-1 ring-offset-background";
