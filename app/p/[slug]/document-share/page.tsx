"use client";

import { use, useEffect, useState } from "react";
import { toast } from "sonner";
import Link from "next/link";
import { FileText, Eye, Lock, Loader2, X, UploadCloud } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { PageHeader } from "@/components/shared/page-header";
import { InfoHint } from "@/components/shared/info-hint";
import { UserAvatar } from "@/components/shared/user-avatar";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { BlurFade } from "@/components/ui/blur-fade";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fmtBytes, fmtDateTime } from "@/lib/format";

interface SharedDoc {
  id: string; employeeName: string; title: string; filename: string;
  mime: string; size: number; passwordProtected: boolean; createdAt: string;
  /** Managers only — the server never sends it to a client login. */
  sharedWith?: string[];
}

export default function DocumentSharePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const { data, error, loading, refresh } = useApi<{ documents: SharedDoc[]; canShare?: boolean }>(
    `/api/projects/${slug}/shared-documents`
  );
  const [passwords, setPasswords] = useState<Record<string, string>>({});
  const [opening, setOpening] = useState<string | null>(null);
  const [preview, setPreview] = useState<
    | { title: string; kind: "file"; url: string }
    | { title: string; kind: "image"; url: string }
    | { title: string; kind: "table"; rows: (string | number | null)[][] }
    | null
  >(null);

  useEffect(() => {
    // Blob URLs only make sense for this tab's lifetime — release on close/unmount.
    return () => { if (preview?.kind === "file" || preview?.kind === "image") URL.revokeObjectURL(preview.url); };
  }, [preview]);

  async function open(doc: SharedDoc) {
    setOpening(doc.id);
    try {
      const res = await fetch(`/api/projects/${slug}/shared-documents/${doc.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: passwords[doc.id] || undefined }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error((body as { error?: string }).error ?? "Failed to open document");
      }
      if ((res.headers.get("content-type") ?? "").includes("application/json")) {
        const body = (await res.json()) as { rows: (string | number | null)[][] };
        setPreview({ title: doc.title, kind: "table", rows: body.rows });
      } else {
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        setPreview(
          doc.mime.startsWith("image/")
            ? { title: doc.title, kind: "image", url }
            : { title: doc.title, kind: "file", url }
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to open document");
    } finally {
      setOpening(null);
    }
  }

  function closePreview() {
    if (preview?.kind === "file") URL.revokeObjectURL(preview.url);
    setPreview(null);
  }

  if (loading && !data) return <PageSkeleton />;
  if (error) return <LoadError message={error} onRetry={refresh} />;

  return (
    <div>
      <PageHeader
        title="Document Share"
        description="Documents your JSAN account manager has shared with you — view only."
        info={<p>{data?.canShare
          ? "Every file shared with a client login, and who has it. Upload & share picks which client logins see a new file, with an optional access password."
          : "Files a JSAN senior manager has shared with you, newest first — view only. Every open is recorded in the audit log."}</p>}
        actions={data?.canShare ? (
          <Button asChild className="press-scale">
            <Link href={`/p/${slug}/documents?upload=share`}><UploadCloud className="size-4" /> Upload &amp; share</Link>
          </Button>
        ) : undefined}
      />

      {(data?.documents ?? []).length === 0 ? (
        <EmptyState icon={FileText} title="Nothing shared yet"
          description="Documents your account manager shares will appear here." />
      ) : (
        <div className="space-y-2">
          {data!.documents.map((d, i) => (
            <BlurFade key={d.id} delay={Math.min(i * 0.04, 0.3)}>
              <Card className="px-4 py-3">
                <div className="flex flex-wrap items-center gap-3">
                  <UserAvatar name={d.employeeName} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold">{d.title}</span>
                      {d.passwordProtected ? <Lock className="size-3.5 text-muted-foreground" /> : null}
                      <InfoHint title={d.title}>
                        <p>Who the document is about (or &quot;Company-wide&quot;), its size and upload time.{d.passwordProtected ? " The padlock means it has its own access password, sent to you separately." : null}</p>
                      </InfoHint>
                    </div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      {d.employeeName} · {fmtBytes(d.size)} · {fmtDateTime(d.createdAt)}
                      {d.sharedWith ? <> · <span className="font-medium text-foreground/80">Shared with {d.sharedWith.join(", ")}</span></> : null}
                    </div>
                  </div>
                  {d.passwordProtected ? (
                    <div className="flex items-center gap-1">
                      <Input type="password" placeholder="Password" className="h-8 w-32" autoComplete="one-time-code" data-1p-ignore data-lpignore="true"
                        value={passwords[d.id] ?? ""}
                        onChange={(e) => setPasswords((p) => ({ ...p, [d.id]: e.target.value }))}
                        onKeyDown={(e) => e.key === "Enter" && open(d)} />
                      <InfoHint title="Password">
                        <p>This file&apos;s own access password, not your login — your JSAN account manager sends it separately and can reset it if needed.</p>
                      </InfoHint>
                    </div>
                  ) : null}
                  <Button size="sm" disabled={opening === d.id} className="press-scale" onClick={() => open(d)}>
                    {opening === d.id ? <Loader2 className="size-3.5 animate-spin" /> : <Eye className="size-3.5" />}
                    View
                  </Button>
                </div>
              </Card>
            </BlurFade>
          ))}
        </div>
      )}

      <Dialog open={!!preview} onOpenChange={(o) => !o && closePreview()}>
        <DialogContent className="flex h-[85vh] max-w-4xl flex-col sm:max-w-4xl" showCloseButton={false}>
          <DialogHeader className="flex-row items-center justify-between space-y-0">
            <DialogTitle>{preview?.title}</DialogTitle>
            <Button variant="ghost" size="icon" className="size-7" onClick={closePreview}>
              <X className="size-4" />
            </Button>
          </DialogHeader>
          {preview?.kind === "file" ? (
            <iframe src={preview.url} title={preview.title} className="min-h-0 flex-1 rounded-md border" />
          ) : null}
          {preview?.kind === "image" ? (
            // Whole-image-at-once, no scroll/zoom needed regardless of native
            // resolution: the flex parent (min-h-0 + centered) constrains the
            // box, object-contain scales the image down to fit inside it
            // while keeping its aspect ratio — this is resolution-independent,
            // so it holds for a 1MP scan or a 40MP photo alike.
            <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-md border bg-muted/20">
              <img src={preview.url} alt={preview.title} className="max-h-full max-w-full object-contain" />
            </div>
          ) : null}
          {preview?.kind === "table" ? (
            <div className="min-h-0 flex-1 overflow-auto rounded-md border">
              <table className="w-full border-collapse text-xs">
                <tbody>
                  {preview.rows.map((row, ri) => (
                    <tr key={ri} className={ri === 0 ? "sticky top-0 bg-muted font-semibold" : "odd:bg-muted/30"}>
                      {row.map((cell, ci) => (
                        <td key={ci} className="whitespace-nowrap border px-2 py-1">{String(cell ?? "")}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
