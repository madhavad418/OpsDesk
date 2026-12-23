"use client";

import { useMemo, useState } from "react";
import { BookOpen, Search } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { PageHeader } from "@/components/shared/page-header";
import { InfoHint } from "@/components/shared/info-hint";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { EmptyState } from "@/components/shared/empty-state";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { BlurFade } from "@/components/ui/blur-fade";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { fmtDateTime } from "@/lib/format";

interface Article { id: string; title: string; category?: string; body: string; updatedAt: string }

export default function KnowledgeBasePage() {
  const { data, error, loading, refresh } = useApi<{ articles: Article[] }>("/api/me/kb");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Article | null>(null);

  const filtered = useMemo(() => {
    const needle = q.toLowerCase();
    return (data?.articles ?? []).filter(
      (a) => !needle ||
        a.title.toLowerCase().includes(needle) ||
        a.body.toLowerCase().includes(needle) ||
        (a.category ?? "").toLowerCase().includes(needle)
    );
  }, [data, q]);

  if (loading && !data) return <PageSkeleton />;
  if (error && /No employee record/i.test(error))
    return (
      <EmptyState
        icon={BookOpen}
        title="No employee record linked"
        description="Your login email is not linked to any project roster yet, so there is no knowledge base to show. Contact your project lead."
      />
    );
  if (error) return <LoadError message={error} onRetry={refresh} />;

  return (
    <div>
      <PageHeader
        title="Knowledge base"
        description="Guides and answers from your operations team."
        info={<p>Published articles from your project&rsquo;s support staff, most recently updated first. Can&rsquo;t find your answer? Open a ticket in Support.</p>}
      />
      <div className="mb-3 flex max-w-sm items-center gap-1.5">
        <div className="relative flex-1">
          <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-8" placeholder="Search articles…" value={q}
            onChange={(e) => setQ(e.target.value)} />
        </div>
        <InfoHint title="Search articles">
          <p>Matches words in an article&rsquo;s title, text or category, ignoring case.</p>
        </InfoHint>
      </div>

      {filtered.length === 0 ? (
        <EmptyState icon={BookOpen} title={q ? "No articles match" : "No articles yet"}
          description={q ? "Try a different search." : "Your team hasn't published any guides yet."} />
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          {filtered.map((a, i) => (
            <BlurFade key={a.id} delay={Math.min(i * 0.04, 0.3)}>
              <button type="button" onClick={() => setOpen(a)} className="w-full text-left">
                <Card className="h-full px-4 py-3 transition-colors hover:bg-accent">
                  <div className="flex items-center gap-2">
                    <BookOpen className="size-4 shrink-0 text-primary" />
                    <span className="text-sm font-semibold">{a.title}</span>
                    {a.category ? <Badge variant="secondary" className="ml-auto text-[10px]">{a.category}</Badge> : null}
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{a.body}</p>
                </Card>
              </button>
            </BlurFade>
          ))}
        </div>
      )}

      <Dialog open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <BookOpen className="size-4 text-primary" /> {open?.title}
            </DialogTitle>
          </DialogHeader>
          {open?.category ? <Badge variant="secondary" className="w-fit text-[10px]">{open.category}</Badge> : null}
          <div className="whitespace-pre-wrap text-sm leading-relaxed">{open?.body}</div>
          <p className="text-[11px] text-muted-foreground">Updated {open ? fmtDateTime(open.updatedAt) : ""}</p>
        </DialogContent>
      </Dialog>
    </div>
  );
}
