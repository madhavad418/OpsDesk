"use client";

import { use, useMemo, useState } from "react";
import { toast } from "sonner";
import { Archive, CalendarCheck, Download, Eye, FileText, Loader2, Mail, Search, UploadCloud } from "lucide-react";
import { useApi, apiUpload } from "@/hooks/use-api";
import { PageHeader } from "@/components/shared/page-header";
import { InfoHint } from "@/components/shared/info-hint";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BlurFade } from "@/components/ui/blur-fade";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { fmtBytes, fmtDate, fmtDateTime } from "@/lib/format";
import { MAX_UPLOAD_BYTES, MOM_PREFIX, SAVED_ACCEPT, SAVED_FILE_TYPES } from "@/lib/constants";

type Category = "mom" | "email" | "document";
interface Item {
  id: string; title: string; filename: string; mime: string; size: number; note?: string;
  createdAt: string; uploadedByName: string; category: Category;
}

const ICON = { mom: CalendarCheck, email: Mail, document: FileText } as const;
const LABEL = { mom: "MOM", email: "Email", document: "Document" } as const;
const TABS = [["all", "All"], ["mom", "MOM"], ["email", "Emails"], ["document", "Documents"]] as const;

function todayLocal() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
}
function momLabel(title: string) {
  const d = title.slice(MOM_PREFIX.length);
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? fmtDate(d) : d;
}

export default function SavedPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const { data, error, loading, refresh } = useApi<{ items: Item[] }>(`/api/projects/${slug}/saved-documents`);
  const { data: summary } = useApi<{ role: string; permissions: string[] }>(`/api/projects/${slug}/summary`);
  const canSave = !!summary && (summary.role === "ADMIN" || summary.permissions.includes("manage:compliance"));

  const [tab, setTab] = useState<"all" | Category>("all");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [asMom, setAsMom] = useState(false);
  const [momDate, setMomDate] = useState(todayLocal);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const counts = useMemo(() => {
    const c = { all: 0, mom: 0, email: 0, document: 0 };
    for (const i of data?.items ?? []) { c.all++; c[i.category]++; }
    return c;
  }, [data]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = (data?.items ?? []).filter((i) =>
      (tab === "all" || i.category === tab) &&
      (!needle || `${i.title} ${i.filename} ${i.note ?? ""}`.toLowerCase().includes(needle)));
    // MOM reads date-wise: newest MOM date first, whatever day it was uploaded.
    return tab === "mom" ? [...list].sort((a, b) => (a.title < b.title ? 1 : a.title > b.title ? -1 : 0)) : list;
  }, [data, tab, q]);

  function pick(input: HTMLInputElement) {
    const f = input.files?.[0] ?? null;
    const ext = f?.name.split(".").pop()?.toLowerCase() ?? "";
    if (f && !SAVED_FILE_TYPES[ext]) toast.error(`.${ext} files aren't accepted`);
    else if (f && f.size > MAX_UPLOAD_BYTES) toast.error("File exceeds 10 MB limit");
    else return setFile(f);
    input.value = "";
    setFile(null);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return;
    setSaving(true);
    try {
      const form = new FormData();
      form.set("file", file);
      if (asMom) { form.set("category", "mom"); form.set("momDate", momDate); }
      else if (title.trim()) form.set("title", title.trim());
      if (note.trim()) form.set("note", note.trim());
      await apiUpload(`/api/projects/${slug}/saved-documents`, form);
      toast.success(asMom ? `MOM for ${fmtDate(momDate)} saved` : "Saved");
      setOpen(false); setFile(null); setTitle(""); setNote("");
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't save");
    } finally {
      setSaving(false);
    }
  }

  if (loading && !data) return <PageSkeleton />;
  if (error) return <LoadError message={error} onRetry={refresh} />;

  return (
    <div>
      <PageHeader
        title="Saved Docs, Emails, MOM"
        description="File away documents, emails (.eml / .msg) and the daily MOM sent to the client. Private, encrypted and audited on every download — nothing saved here is ever deleted."
        info={<p>The project&apos;s shared filing cabinet: files saved here plus every MOM from Documents. Saved as already checked, so they never wait in Approvals.</p>}
        actions={canSave ? (
          <Button className="press-scale" onClick={() => { setAsMom(tab === "mom"); setOpen(true); }}>
            <UploadCloud className="size-4" /> Save
          </Button>
        ) : undefined}
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
          <TabsList>
            {TABS.map(([value, label]) => (
              <TabsTrigger key={value} value={value}>
                {label}<span className="ml-1.5 tabular-nums text-muted-foreground">{counts[value]}</span>
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <InfoHint title="Tabs and counts">
          <p>Saved items per type (newest 1,000). MOM = files titled &quot;MOM — date&quot;, Emails = .eml/.msg, Documents = everything else.</p>
        </InfoHint>
      </div>

      <div className="mb-4 flex items-center gap-1.5">
        <div className="relative min-w-52 flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input placeholder="Search title, file name or email…" className="pl-9" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <InfoHint title="Search">
          <p>Matches title, file name and note within the open tab. For .eml emails the note holds From, To and Date, so sender and recipient work too.</p>
        </InfoHint>
      </div>

      {rows.length === 0 ? (
        <EmptyState icon={Archive} title={q ? "Nothing matches" : "Nothing saved yet"}
          description={q
            ? "No saved item matches your search."
            : tab === "mom"
              ? "Save the daily MOM email sent to the client — one per day, newest date first."
              : "Save documents, emails and MOM here so the whole team can find them."} />
      ) : (
        <div className="space-y-2">
          {rows.map((i, n) => {
            const Icon = ICON[i.category];
            const inline = i.mime === "application/pdf" || i.mime.startsWith("image/");
            return (
              <BlurFade key={i.id} delay={Math.min(n * 0.04, 0.3)}>
                <Card className="flex-row flex-wrap items-center gap-3 px-4 py-3">
                  <Icon className="size-5 shrink-0 text-primary" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">{i.category === "mom" ? `MOM · ${momLabel(i.title)}` : i.title}</span>
                      {tab === "all" ? <Badge variant="secondary" className="font-normal">{LABEL[i.category]}</Badge> : null}
                      <InfoHint title={LABEL[i.category]}>
                        {i.category === "mom"
                          ? <p>Minutes of Meeting for the date shown (picked when saved, not the upload time).</p>
                          : i.category === "email"
                            ? <p>A saved email (.eml or .msg). For .eml the title is the subject and the grey note shows From, To and Date.</p>
                            : <p>A saved file that is not an email or MOM, titled as typed when saving or by its file name.</p>}
                      </InfoHint>
                    </div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      {i.filename} · {fmtBytes(i.size)} · saved by {i.uploadedByName} · {fmtDateTime(i.createdAt)}
                    </div>
                    {i.note ? <div className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{i.note}</div> : null}
                  </div>
                  <Button asChild variant="outline" size="sm">
                    <a href={`/api/projects/${slug}/documents/${i.id}`} target="_blank" rel="noreferrer">
                      {inline ? <Eye className="size-3.5" /> : <Download className="size-3.5" />}
                      {inline ? "View" : "Download"}
                    </a>
                  </Button>
                </Card>
              </BlurFade>
            );
          })}
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Save to Docs, Emails, MOM</DialogTitle>
            <DialogDescription>
              .eml, .msg, PDF, Word, Excel, PowerPoint, images, CSV, TXT · up to 10 MB · private. Saved items can&apos;t be deleted.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={save} className="space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>File *</Label>
                <InfoHint title="File">
                  <p>Emails, PDF, Office files, images, CSV or TXT — 10 MB max. Saved items cannot be deleted afterwards.</p>
                </InfoHint>
              </div>
              <Input type="file" required accept={SAVED_ACCEPT} onChange={(e) => pick(e.target)} />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>Save as</Label>
                <InfoHint title="Save as">
                  <p>Document or email is filed by file type. MOM files it as that date&apos;s Minutes of Meeting, also shown in Documents&apos; MOM tab.</p>
                </InfoHint>
              </div>
              <Select value={asMom ? "mom" : "auto"} onValueChange={(v) => setAsMom(v === "mom")}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">Document or email (by file type)</SelectItem>
                  <SelectItem value="mom">MOM — daily minutes sent to the client</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {asMom ? (
              <div className="space-y-1.5">
                <div className="flex items-center gap-1">
                  <Label>MOM date *</Label>
                  <InfoHint title="MOM date">
                    <p>The day the minutes cover (today by default). It becomes the title &quot;MOM — date&quot; and decides the order in the MOM tab.</p>
                  </InfoHint>
                </div>
                <Input type="date" required value={momDate} onChange={(e) => setMomDate(e.target.value)} />
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="flex items-center gap-1">
                  <Label>Title</Label>
                  <InfoHint title="Title">
                    <p>Optional name shown in the list. Left blank, an .eml email uses its subject line; anything else uses the file name.</p>
                  </InfoHint>
                </div>
                <Input placeholder="Defaults to the email subject or file name" value={title} onChange={(e) => setTitle(e.target.value)} />
              </div>
            )}
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>Note</Label>
                <InfoHint title="Note">
                  <p>Optional context shown in grey under the item and found by search. For .eml emails, From, To and Date are added automatically.</p>
                </InfoHint>
              </div>
              <Input placeholder="Optional" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={saving || !file} className="press-scale">
                {saving ? <Loader2 className="size-4 animate-spin" /> : null} Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
