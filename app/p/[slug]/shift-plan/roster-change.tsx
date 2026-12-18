"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Loader2, Sparkles, CheckCircle2, AlertTriangle } from "lucide-react";
import { apiSend } from "@/hooks/use-api";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import type { ChangeResponse, RosterGroup } from "./types";

const EXAMPLES = [
  "Juan Garcia next week off",
  "Maria should avoid night shifts for the next two weeks",
  "Need 6 drivers on S2 for the first week",
  "Alessandro on the morning shift from the 1st to the 14th",
];

/** Plain-English change request. The AI turns it into standing requests (days
 *  off, hold/avoid a shift, change a shift's demand) and a minimal repair run
 *  re-plans only the affected groups. Everything it returns is re-validated
 *  server-side against the real people, groups and shifts. */
export function RosterChangeDialog({
  slug, open, onOpenChange, groups, from, weeks, onDone,
}: {
  slug: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  groups: RosterGroup[];
  from: string;
  weeks: number;
  onDone: () => void;
}) {
  const [text, setText] = useState("");
  const [group, setGroup] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ChangeResponse | null>(null);
  const [error, setError] = useState("");

  async function submit() {
    const t = text.trim();
    if (t.length < 3) { toast.error("Describe the change in a few words"); return; }
    setBusy(true); setError(""); setResult(null);
    try {
      const res = (await apiSend(`/api/projects/${slug}/roster/change-request`, "POST", {
        text: t, from, weeks, ...(group ? { group } : {}),
      })) as unknown as ChangeResponse;
      setResult(res);
      const days = res.results.reduce((n, r) => n + r.updated, 0);
      if (res.applied.length) toast.success(`${res.applied.length} change${res.applied.length === 1 ? "" : "s"} applied — ${days} person-day${days === 1 ? "" : "s"} re-planned`);
      else toast.message("Nothing could be applied — see the notes below");
      onDone();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Couldn't read the change request";
      setError(msg);
      toast.error(msg);
    } finally { setBusy(false); }
  }

  function close() {
    if (busy) return;
    onOpenChange(false);
    setTimeout(() => { setResult(null); setText(""); setError(""); setGroup(""); }, 200);
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="inline-flex items-center gap-1.5">
            <Sparkles className="size-4 text-primary" /> Ask for a change
          </DialogTitle>
          <DialogDescription>
            Describe it in plain words. It becomes a standing request the planner keeps honouring, then only the
            affected people are re-planned — the smallest change that fits the rules.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <Textarea
            rows={3} maxLength={1200} value={text} disabled={busy}
            onChange={(e) => setText(e.target.value)}
            placeholder={"e.g. Give Juan next week off\nKeep Maria off night shifts for two weeks\nNeed 6 on S2 in week one"}
          />
          <div className="flex flex-wrap gap-1.5">
            {EXAMPLES.map((ex) => (
              <button
                key={ex} type="button" disabled={busy}
                className="rounded-full border px-2.5 py-0.5 text-[11px] text-muted-foreground hover:bg-muted disabled:opacity-50"
                onClick={() => setText(ex)}
              >+ {ex}</button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <Label className="text-xs text-muted-foreground">Group (optional)</Label>
            <Select value={group || "__all__"} onValueChange={(v) => setGroup(v === "__all__" ? "" : v)} disabled={busy}>
              <SelectTrigger className="h-8 w-56 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__">All groups</SelectItem>
                {groups.map((g) => <SelectItem key={g.key} value={g.key}>{g.key}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <p className="text-[11px] text-muted-foreground">
            It can give days off, hold or avoid a shift for a window, and change how many a shift needs. Swapping two
            named people on a specific day isn&rsquo;t supported — do that by clicking the day in the grid.
          </p>
        </div>

        {error ? <p className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</p> : null}

        {result ? (
          <Card className="gap-1.5 px-3 py-2.5 text-xs">
            {result.understood ? <div className="font-medium">{result.understood}</div> : null}
            {result.applied.map((a) => (
              <div key={a.id} className="inline-flex items-start gap-1.5 text-[#0a7a0a] dark:text-[#5fd35f]">
                <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" /> {a.label}
              </div>
            ))}
            {result.unsupported.map((u, i) => (
              <div key={i} className="inline-flex items-start gap-1.5 text-[#8a5e00] dark:text-[#fab219]">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" /> Not applied: {u}
              </div>
            ))}
            {!result.applied.length && !result.unsupported.length ? (
              <div className="text-muted-foreground">No changes were needed.</div>
            ) : null}
          </Card>
        ) : null}

        <DialogFooter>
          <Button variant="ghost" onClick={close} disabled={busy}>Close</Button>
          <Button className="press-scale" onClick={submit} disabled={busy || text.trim().length < 3}>
            {busy ? <><Loader2 className="size-4 animate-spin" /> Reading…</> : <><Sparkles className="size-4" /> Apply change</>}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
