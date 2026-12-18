"use client";

import { useEffect } from "react";
import { RotateCw, WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Shared body for the app's error.tsx boundaries. Most failures here are a
 *  database or network blip, so the main action is Try again, which re-fetches
 *  the segment (Next 16 `retry`). */
export function RouteError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  const digest = error instanceof Error && "digest" in error ? String((error as { digest?: string }).digest ?? "") : "";
  return (
    <div className="mx-auto flex min-h-[50vh] max-w-md flex-col items-center justify-center gap-3 px-6 py-16 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-muted">
        <WifiOff className="size-6 text-muted-foreground" />
      </span>
      <h2 className="text-lg font-semibold">This page couldn&rsquo;t load</h2>
      <p className="text-sm text-muted-foreground">
        Usually a short connection problem with the server or database. Your saved data is safe — try again in a moment.
      </p>
      <Button onClick={() => retry()} className="press-scale"><RotateCw className="size-4" /> Try again</Button>
      {digest ? <p className="text-[11px] text-muted-foreground/70">Reference: {digest}</p> : null}
    </div>
  );
}
