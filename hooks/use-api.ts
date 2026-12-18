"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

/* ---- app-wide "something is loading" signal ------------------------------
 * Counts visible loads in flight (first loads and URL changes — not silent
 * background refreshes like polling, which would flicker the bar for nothing).
 * <FetchProgress /> in the root layout subscribes to this. */
let inflight = 0;
const listeners = new Set<() => void>();
function bump(delta: number) {
  inflight = Math.max(0, inflight + delta);
  for (const l of listeners) l();
}
/** True while any page data is loading. */
export function useAnyFetching(): boolean {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    () => inflight > 0,
    () => false,
  );
}

interface ApiState<T> {
  data: T | null;
  error: string | null;
  /** First load only: true while there is no data yet. */
  loading: boolean;
  /** Any visible load in flight — also true when the URL changed and the
   *  previous data is still on screen. Use it for an inline spinner. */
  fetching: boolean;
}

/** Minimal fetch hook with refresh support. All app APIs return JSON with an
 *  `error` field on failure. */
export function useApi<T>(url: string | null): ApiState<T> & { refresh: () => Promise<void> } {
  const [state, setState] = useState<ApiState<T>>({ data: null, error: null, loading: !!url, fetching: !!url });
  const urlRef = useRef(url);
  urlRef.current = url;

  const load = useCallback(async (silent = false) => {
    const target = urlRef.current;
    if (!target) return;
    if (!silent) {
      setState((s) => ({ ...s, loading: s.data === null, fetching: true, error: null }));
      bump(1);
    }
    try {
      const res = await fetch(target, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);
      if (urlRef.current === target) setState({ data: json, error: null, loading: false, fetching: false });
    } catch (err) {
      if (urlRef.current === target) {
        setState((s) => ({ ...s, error: err instanceof Error ? err.message : "Failed to load", loading: false, fetching: false }));
      }
    } finally {
      if (!silent) bump(-1);
    }
  }, []);

  useEffect(() => {
    if (url) void load();
    else setState({ data: null, error: null, loading: false, fetching: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);

  const refresh = useCallback(() => load(true), [load]);
  return { ...state, refresh };
}

/** JSON mutation helper — throws Error with the API's message on failure. */
export async function apiSend(
  url: string,
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  body?: unknown
): Promise<Record<string, unknown>> {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((json as { error?: string }).error ?? `Request failed (${res.status})`);
  return json as Record<string, unknown>;
}

/** Multipart upload helper. */
export async function apiUpload(url: string, form: FormData): Promise<Record<string, unknown>> {
  const res = await fetch(url, { method: "POST", body: form });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((json as { error?: string }).error ?? `Upload failed (${res.status})`);
  return json as Record<string, unknown>;
}
