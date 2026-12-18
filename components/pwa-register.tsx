"use client";

import { useEffect } from "react";

/** Registers the PWA service worker and — importantly — makes a new one take
 *  over immediately. Without the reload below, a browser that already had the
 *  old worker installed keeps running the old app shell until the user
 *  manually clears site data, which looks exactly like "the deploy didn't
 *  ship". The guard stops the reload from ever looping. */
export function PwaRegister() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;

    // In `next dev` chunk filenames are NOT content-hashed, so the worker's
    // cache-forever rule for /_next/static/ pins the browser to old code and
    // UI edits never show up. Never run it in development, and clear out any
    // worker + cache a previous dev session left behind.
    if (process.env.NODE_ENV !== "production") {
      navigator.serviceWorker.getRegistrations()
        .then((regs) => Promise.all(regs.map((r) => r.unregister())))
        .then(() => caches.keys())
        .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
        .catch(() => {});
      return;
    }

    let reloading = false;
    const onControllerChange = () => {
      if (reloading) return;
      reloading = true;
      window.location.reload();
    };
    // Only reload when a worker is being REPLACED — on a first-ever install
    // there is no controller yet and nothing stale to clear.
    if (navigator.serviceWorker.controller) {
      navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
    }

    navigator.serviceWorker
      .register("/sw.js")
      .then((reg) => reg.update().catch(() => {}))
      .catch(() => {});

    return () => navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
  }, []);

  return null;
}
