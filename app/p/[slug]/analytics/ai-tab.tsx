"use client";

import { useRef, useState } from "react";
import { Sparkles, Loader2, SendHorizontal, AlertTriangle, User } from "lucide-react";
import { apiSend } from "@/hooks/use-api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { BlurFade } from "@/components/ui/blur-fade";
import { SpecChart, type ChartSpec } from "@/components/shared/spec-chart";
import { InfoHint } from "@/components/shared/info-hint";
import { cn } from "@/lib/utils";

interface Answer {
  answer: string;
  chart: ChartSpec | null;
  followUps: string[];
  model: string;
}

interface Turn {
  question: string;
  answer?: Answer;
  error?: string;
}

const STARTERS = [
  "Which check is furthest behind, and by how much?",
  "How did attendance move over the period?",
  "Which role has the worst punctuality?",
  "Compare planned and unplanned leave",
  "Who should I be worried about?",
];

/** Ask-anything analytics. The assistant answers in prose and may return a
 *  chart SPEC (never code), which SpecChart renders — so a bad answer can
 *  never break the page, only arrive without a chart. */
export function AiTab({ slug, from, to }: { slug: string; from: string; to: string }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  async function ask(question: string) {
    const text = question.trim();
    if (!text || busy) return;
    setQ("");
    setBusy(true);
    const index = turns.length;
    setTurns((t) => [...t, { question: text }]);
    // Only the text of prior turns travels back — never a second copy of the
    // metrics, which the server attaches fresh on every call.
    const history = turns.flatMap((t) =>
      t.answer
        ? [
            { role: "user" as const, content: t.question },
            { role: "assistant" as const, content: t.answer.answer },
          ]
        : []
    );
    try {
      const res = (await apiSend(`/api/projects/${slug}/analytics/ask`, "POST", {
        question: text, from, to, history,
      })) as unknown as Answer;
      setTurns((t) => t.map((x, i) => (i === index ? { ...x, answer: res } : x)));
    } catch (err) {
      setTurns((t) => t.map((x, i) =>
        (i === index ? { ...x, error: err instanceof Error ? err.message : "Failed" } : x)));
    } finally {
      setBusy(false);
      requestAnimationFrame(() => endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }));
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Sparkles className="size-4 text-violet-500" /> Ask the data
            <InfoHint title="Ask the data">
              <p>An AI model answers using only this project&apos;s Analytics figures for {from} to {to}. It cannot see the fleet, Shift Plan, documents or raw records.</p>
            </InfoHint>
          </CardTitle>
          <CardDescription>
            Questions in plain English about this project, answered from the same figures shown on the dashboard —
            for {from} to {to}. Charts are drawn by the app, so an answer can arrive without one but never broken.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={(e) => { e.preventDefault(); ask(q); }}
            className="flex flex-wrap items-center gap-2"
          >
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              disabled={busy}
              maxLength={500}
              placeholder="e.g. which cohort has the most overdue checks?"
              aria-label="Ask a question about this project"
              className="h-10 min-w-56 flex-1 rounded-md border bg-card px-3 text-sm outline-none placeholder:text-muted-foreground/60 focus:ring-2 focus:ring-ring disabled:opacity-60"
            />
            <Button type="submit" className="press-scale h-10" disabled={busy || !q.trim()}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : <SendHorizontal className="size-4" />}
              Ask
            </Button>
          </form>

          {!turns.length ? (
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              {STARTERS.map((s) => (
                <button key={s} onClick={() => ask(s)} disabled={busy}
                  className="press-scale rounded-full border bg-card px-3 py-1.5 text-xs transition-colors hover:bg-accent disabled:opacity-50">
                  {s}
                </button>
              ))}
              <InfoHint title="Suggested questions">
                <p>Ready-made questions to get started; they disappear after your first question.</p>
              </InfoHint>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {turns.map((t, i) => (
        <BlurFade key={i}>
          <div className="space-y-2">
            <div className="flex items-start gap-2">
              <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-muted">
                <User className="size-3.5" />
              </span>
              <p className="pt-0.5 text-sm font-semibold">{t.question}</p>
            </div>

            <div className="flex items-start gap-2">
              <span className={cn(
                "mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full",
                t.error ? "bg-destructive/10 text-destructive" : "bg-violet-500/10 text-violet-500"
              )}>
                {t.error ? <AlertTriangle className="size-3.5" />
                  : t.answer ? <Sparkles className="size-3.5" />
                  : <Loader2 className="size-3.5 animate-spin" />}
              </span>
              <div className="min-w-0 flex-1 space-y-2">
                {t.error ? (
                  <p className="text-sm text-destructive">{t.error}</p>
                ) : !t.answer ? (
                  <p className="text-sm text-muted-foreground">Working through the numbers…</p>
                ) : (
                  <>
                    <p className="whitespace-pre-wrap text-sm leading-relaxed">{t.answer.answer}</p>
                    {t.answer.chart ? <SpecChart spec={t.answer.chart} /> : null}
                    {t.answer.followUps.length ? (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {t.answer.followUps.map((f) => (
                          <button key={f} onClick={() => ask(f)} disabled={busy}
                            className="press-scale rounded-full border bg-card px-2.5 py-1 text-[11px] transition-colors hover:bg-accent disabled:opacity-50">
                            {f}
                          </button>
                        ))}
                        <InfoHint title="Follow-up questions">
                          <p>Next questions the assistant suggests after this answer.</p>
                        </InfoHint>
                      </div>
                    ) : null}
                    <p className="flex items-center gap-1 text-[10px] text-muted-foreground">
                      <span>Answered from the dashboard metrics by {t.answer.model}. Check anything you plan to act on.</span>
                      <InfoHint title="How the answer was made">
                        <p>The Analytics summary for the selected dates — not the database — was sent to the model named here. AI can misread a figure, so check the dashboard before acting.</p>
                      </InfoHint>
                    </p>
                  </>
                )}
              </div>
            </div>
          </div>
        </BlurFade>
      ))}
      <div ref={endRef} />
    </div>
  );
}
