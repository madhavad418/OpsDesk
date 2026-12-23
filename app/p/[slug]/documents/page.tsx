"use client";

import { use, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import {
  FileText, Download, Check, X, UploadCloud, Loader2, Share2, Lock, Search, Pencil, Trash2,
  Clock3, ShieldCheck, XCircle,
} from "lucide-react";
import { SummaryStrip } from "@/components/shared/summary-strip";
import { useApi, apiSend, apiUpload } from "@/hooks/use-api";
import { PageHeader } from "@/components/shared/page-header";
import { InfoHint } from "@/components/shared/info-hint";
import { StatusBadge } from "@/components/shared/status-badge";
import { UserAvatar } from "@/components/shared/user-avatar";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BlurFade } from "@/components/ui/blur-fade";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { fmtBytes, fmtDateTime } from "@/lib/format";
import { SAVED_ACCEPT } from "@/lib/constants";

interface DocRow {
  id: string; employeeId?: string; employeeName: string; title: string;
  filename: string; mime: string; size: number; status: string; attachedTo?: "leave" | "record";
  uploadedByName: string; verifiedByName?: string; verifiedAt?: string;
  note?: string; createdAt: string;
  sharedWithClient: boolean; passwordProtected: boolean;
  /** Empty while shared = every client login (files shared before per-client picking). */
  sharedWithUserIds: string[]; sharedWithNames: string[];
}

interface ClientLogin { id: string; name: string; email: string }

/** "Share with": tick which client logins see the file. At least one is
 *  required whenever the project has any (the server enforces it too). */
function ClientPicker({ clients, value, onChange }: { clients: ClientLogin[]; value: string[]; onChange: (v: string[]) => void }) {
  if (!clients.length) {
    return <p className="text-xs text-muted-foreground">No client logins on this project yet — any client login added later will see it.</p>;
  }
  return (
    <div className="space-y-1">
      {clients.map((c) => (
        <label key={c.id} className="flex cursor-pointer items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-primary" checked={value.includes(c.id)}
            aria-label={`Share with ${c.name}`}
            onChange={(e) => onChange(e.target.checked ? [...value, c.id] : value.filter((x) => x !== c.id))} />
          <span>{c.name}</span>
          <span className="truncate text-xs text-muted-foreground">{c.email}</span>
        </label>
      ))}
      {!value.length ? <p className="text-xs font-medium text-[#d03b3b]">Pick at least one client.</p> : null}
    </div>
  );
}

export default function DocumentsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  // "All", not "pending": with nothing awaiting verification the page used to open on an empty list.
  const [tab, setTab] = useState("all");
  // "shared" isn't a server-side status — fetch everything and filter client-side.
  const apiStatus = tab === "shared" ? "all" : tab;
  const { data, error, loading, refresh } = useApi<{ documents: DocRow[] }>(
    `/api/projects/${slug}/documents?status=${apiStatus}`
  );
  const { data: roster } = useApi<{ employees: { id: string; name: string; status: string }[] }>(
    `/api/projects/${slug}/employees`
  );
  // The main list is scoped to the open tab, so the summary needs its own
  // unfiltered fetch — otherwise every figure would just restate the tab.
  const { data: allDocs } = useApi<{ documents: DocRow[] }>(`/api/projects/${slug}/documents?status=all`);
  const docStats = useMemo(() => {
    const docs = allDocs?.documents ?? [];
    return {
      total: docs.length,
      bytes: docs.reduce((sum, d) => sum + (d.size ?? 0), 0),
      pending: docs.filter((d) => d.status === "pending" && !d.attachedTo).length,
      verified: docs.filter((d) => d.status === "verified").length,
      rejected: docs.filter((d) => d.status === "rejected").length,
      shared: docs.filter((d) => d.sharedWithClient).length,
      locked: docs.filter((d) => d.sharedWithClient && d.passwordProtected).length,
    };
  }, [allDocs]);
  const [q, setQ] = useState("");
  const [employeeFilter, setEmployeeFilter] = useState("all");

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data?.documents ?? []).filter((d) => {
      if (tab === "shared" && !d.sharedWithClient) return false;
      if (employeeFilter !== "all" && d.employeeId !== employeeFilter) return false;
      if (needle && !`${d.employeeName} ${d.title}`.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [data, tab, employeeFilter, q]);
  // MOM (Minutes of Meeting) — the daily record of what was emailed to the
  // client, filed by title convention like the leave/licence attachments
  // elsewhere in this app, so it needed no schema change. Always drawn from
  // the unfiltered list — this tab has its own date-wise view, not a status.
  const momRows = useMemo(
    () => (allDocs?.documents ?? [])
      .filter((d) => d.title.startsWith("MOM — "))
      .sort((a, b) => (a.title < b.title ? 1 : -1)),
    [allDocs]
  );
  const { data: summary } = useApi<{ role: string; permissions?: string[] }>(`/api/projects/${slug}/summary`);
  // Final verification (and sharing with the client) is senior-only by
  // default — HR uploads and records checks (manage:compliance) but doesn't
  // hold manage:documents unless a Program Head grants it via RBAC. Gate on
  // the effective permission, not a hardcoded role list, so an RBAC grant
  // actually takes effect here instead of being silently ignored.
  const canVerify = summary ? (summary.permissions ? summary.permissions.includes("manage:documents") : ["ADMIN", "PROGRAM_HEAD"].includes(summary.role)) : false;

  const [editDoc, setEditDoc] = useState<DocRow | null>(null);
  const [editForm, setEditForm] = useState({ title: "", employeeId: "" });
  async function saveEdit() {
    if (!editDoc || !editForm.title.trim()) return;
    setDeciding(editDoc.id);
    try {
      await apiSend(`/api/projects/${slug}/documents/${editDoc.id}`, "PUT", { title: editForm.title.trim(), employeeId: editForm.employeeId || null });
      toast.success("Document updated");
      setEditDoc(null);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save");
    } finally { setDeciding(null); }
  }
  async function deleteDoc(doc: DocRow) {
    if (!confirm(`Delete "${doc.title}"?\n\nIt disappears from OpsDesk for everyone straight away${doc.sharedWithClient ? ", including the client" : ""}. A copy is kept in the audit trail.`)) return;
    setDeciding(doc.id);
    try {
      await apiSend(`/api/projects/${slug}/documents/${doc.id}`, "DELETE");
      toast.success(`"${doc.title}" deleted`);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to delete");
    } finally { setDeciding(null); }
  }

  const [deciding, setDeciding] = useState<string | null>(null);
  // ?upload=share (the Document Share page's button) opens the dialog ready to share.
  const shareLink = useSearchParams().get("upload") === "share";
  const [uploadOpen, setUploadOpen] = useState(shareLink);
  const [upForm, setUpForm] = useState<{ employeeId: string; title: string; share: boolean; password: string; to: string[] }>(
    { employeeId: "", title: "", share: shareLink, password: "", to: [] }
  );
  const { data: clientData } = useApi<{ clients: ClientLogin[] }>(canVerify ? `/api/projects/${slug}/client-logins` : null);
  const clients = clientData?.clients ?? [];
  const needsPick = (on: boolean, to: string[]) => on && clients.length > 0 && to.length === 0;
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [momOpen, setMomOpen] = useState(false);
  const [momDate, setMomDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [momFile, setMomFile] = useState<File | null>(null);
  const [momUploading, setMomUploading] = useState(false);

  const [shareDoc, setShareDoc] = useState<DocRow | null>(null);
  const [shareForm, setShareForm] = useState<{ shared: boolean; password: string; to: string[] }>({ shared: false, password: "", to: [] });
  const [saving, setSaving] = useState(false);

  function openShare(doc: DocRow) {
    setShareDoc(doc);
    // A file shared before per-client picking is visible to every client — show them all ticked.
    const to = !doc.sharedWithClient ? [] : doc.sharedWithUserIds.length ? doc.sharedWithUserIds : clients.map((c) => c.id);
    setShareForm({ shared: doc.sharedWithClient, password: "", to });
  }

  async function saveShare() {
    if (!shareDoc || needsPick(shareForm.shared, shareForm.to)) return;
    setSaving(true);
    try {
      await apiSend(`/api/projects/${slug}/documents/${shareDoc.id}/share`, "PATCH", {
        shared: shareForm.shared,
        password: shareForm.password ? shareForm.password : undefined,
        userIds: shareForm.shared ? shareForm.to : undefined,
      });
      const names = clients.filter((c) => shareForm.to.includes(c.id)).map((c) => c.name).join(", ");
      toast.success(shareForm.shared ? `Shared with ${names || "client"}` : "Removed from client view");
      setShareDoc(null);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally {
      setSaving(false);
    }
  }

  async function removePassword() {
    if (!shareDoc) return;
    setSaving(true);
    try {
      await apiSend(`/api/projects/${slug}/documents/${shareDoc.id}/share`, "PATCH", {
        shared: shareForm.shared, password: null,
        userIds: shareForm.shared && shareForm.to.length ? shareForm.to : undefined,
      });
      toast.success("Password protection removed");
      setShareDoc(null);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally {
      setSaving(false);
    }
  }

  async function decide(doc: DocRow, action: "verify" | "reject") {
    const note = action === "reject"
      ? prompt("Reason for rejection? (shown to the employee)") ?? undefined
      : undefined;
    if (action === "reject" && note === undefined) return;
    setDeciding(doc.id);
    try {
      await apiSend(`/api/projects/${slug}/documents/${doc.id}`, "PATCH", { action, note });
      toast.success(`"${doc.title}" ${action === "verify" ? "verified" : "rejected"}`);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally {
      setDeciding(null);
    }
  }

  async function upload(e: React.FormEvent) {
    e.preventDefault();
    if (!file || needsPick(upForm.share, upForm.to)) return;
    setUploading(true);
    try {
      const form = new FormData();
      form.set("file", file);
      form.set("employeeId", upForm.employeeId);
      form.set("title", upForm.title);
      if (upForm.share) {
        form.set("shareWithClient", "1");
        form.set("shareWith", JSON.stringify(upForm.to));
        if (upForm.password) form.set("sharePassword", upForm.password);
      }
      await apiUpload(`/api/projects/${slug}/documents`, form);
      const names = clients.filter((c) => upForm.to.includes(c.id)).map((c) => c.name).join(", ");
      toast.success(upForm.share ? `Uploaded and shared with ${names || "the client"}` : "Document uploaded for verification");
      setUploadOpen(false);
      setUpForm({ employeeId: "", title: "", share: false, password: "", to: [] });
      setFile(null);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  }

  async function uploadMom(e: React.FormEvent) {
    e.preventDefault();
    if (!momFile) return;
    setMomUploading(true);
    try {
      const form = new FormData();
      form.set("file", momFile);
      form.set("category", "mom");
      form.set("momDate", momDate);
      await apiUpload(`/api/projects/${slug}/saved-documents`, form);
      toast.success(`MOM for ${momDate} uploaded`);
      setMomOpen(false);
      setMomFile(null);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setMomUploading(false);
    }
  }

  if (loading && !data) return <PageSkeleton />;
  if (error) return <LoadError message={error} onRetry={refresh} />;

  return (
    <div>
      <PageHeader
        title="Documents"
        description="Private compliance evidence — uploads stay encrypted in the database and are audited on every download."
        info={<p>Every file uploaded in this project — by drivers, managers, or attached to leave and compliance checks. New uploads stay pending until a senior manager verifies or rejects them.</p>}
        actions={
          tab === "mom"
            ? (canVerify ? <Button className="press-scale" onClick={() => setMomOpen(true)}><UploadCloud className="size-4" /> Upload MOM</Button> : undefined)
            : canVerify ? (
              <Button className="press-scale" onClick={() => setUploadOpen(true)}>
                <UploadCloud className="size-4" /> Upload
              </Button>
            ) : undefined
        }
      />

      {/* Whole-library figures, independent of the tab being viewed. */}
      <SummaryStrip
        stats={[
          { label: "documents", value: docStats.total, icon: FileText,
            hint: docStats.bytes ? fmtBytes(docStats.bytes) + " stored" : undefined,
            info: <p>Every file on this page (newest 300 at most), whatever tab is open. The line underneath is their total size.</p> },
          { label: "awaiting verification", value: docStats.pending, icon: Clock3,
            tone: docStats.pending ? "warning" : "success",
            onClick: () => setTab("pending"), active: tab === "pending",
            info: <p>Pending files that need their own Verify/Reject. Attachments of leave or compliance checks are left out — they are settled with that item.</p> },
          { label: "verified", value: docStats.verified, icon: ShieldCheck, tone: "success",
            onClick: () => setTab("verified"), active: tab === "verified",
            info: <p>Files a senior manager has verified, including attachments approved with their leave or compliance check, and MOM (saved as already checked).</p> },
          { label: "rejected", value: docStats.rejected, icon: XCircle,
            tone: docStats.rejected ? "danger" : "default",
            onClick: () => setTab("rejected"), active: tab === "rejected",
            info: <p>Files a senior manager has rejected, including attachments rejected with their leave or compliance check. The reason shows after &quot;Note:&quot; on each row.</p> },
          { label: "shared with client", value: docStats.shared, icon: Share2,
            hint: docStats.locked ? `${docStats.locked} password-protected` : undefined,
            info: <p>Files visible in the client logins&apos; Document Share tab. The line underneath counts those that also need an access password.</p> },
        ]}
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList>
            <TabsTrigger value="pending">Awaiting verification</TabsTrigger>
            <TabsTrigger value="verified">Verified</TabsTrigger>
            <TabsTrigger value="rejected">Rejected</TabsTrigger>
            <TabsTrigger value="all">All</TabsTrigger>
            {canVerify ? <TabsTrigger value="shared">Shared with client</TabsTrigger> : null}
            <TabsTrigger value="mom">MOM</TabsTrigger>
          </TabsList>
        </Tabs>
        <InfoHint title="Tabs">
          <p>Filter the list by status, by what is shared with clients, or to MOM — the daily Minutes of Meeting sent to the client. All includes attachments.</p>
        </InfoHint>
      </div>

      {tab === "mom" ? (
        momRows.length === 0 ? (
          <EmptyState icon={FileText} title="No MOM on file"
            description="Upload the daily Minutes-of-Meeting email sent to the client — one per day, newest first." />
        ) : (
          <div className="space-y-2">
            {momRows.map((d, i) => (
              <BlurFade key={d.id} delay={Math.min(i * 0.04, 0.3)}>
                <Card className="flex-row flex-wrap items-center gap-3 px-4 py-3">
                  <FileText className="size-5 shrink-0 text-primary" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1 text-sm font-semibold">
                      {d.title.replace("MOM — ", "")}
                      <InfoHint title="MOM date">
                        <p>The day these minutes cover, picked at upload (not the upload time). MOM is saved as already checked, so it never waits in Approvals.</p>
                      </InfoHint>
                    </div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      {d.filename} · {fmtBytes(d.size)} · sent by {d.uploadedByName} · uploaded {fmtDateTime(d.createdAt)}
                    </div>
                  </div>
                  <Button asChild variant="outline" size="sm">
                    <a href={`/api/projects/${slug}/documents/${d.id}`} target="_blank" rel="noreferrer">
                      <Download className="size-3.5" /> View
                    </a>
                  </Button>
                </Card>
              </BlurFade>
            ))}
          </div>
        )
      ) : (
        <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-52 flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input placeholder="Search by name or document title…" className="pl-9"
            value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Select value={employeeFilter} onValueChange={setEmployeeFilter}>
          <SelectTrigger className="w-48"><SelectValue placeholder="All team members" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All team members</SelectItem>
            {(roster?.employees ?? []).map((e) => (
              <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <InfoHint title="Search and team member filter">
          <p>Search matches team member name or document title; the drop-down narrows to one person. Both filter only the open tab, not the figures above.</p>
        </InfoHint>
      </div>

      {rows.length === 0 ? (
        <EmptyState icon={FileText} title="Nothing here"
          description={
            q || employeeFilter !== "all"
              ? "No documents match your search."
              : tab === "shared"
                ? "Nothing shared with the client yet — hit Share on any document below."
                : tab === "pending"
                  ? "New driver uploads appear here for HR verification."
                  : "No documents with this status."
          } />
      ) : (
        <div className="space-y-2">
          {rows.map((d, i) => (
            <BlurFade key={d.id} delay={Math.min(i * 0.04, 0.3)}>
              <Card className="px-4 py-3">
                <div className="flex flex-wrap items-center gap-3">
                  <UserAvatar name={d.employeeName} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">{d.title}</span>
                      <span className="inline-flex items-center gap-1">
                        <StatusBadge status={d.status} />
                        <InfoHint title="Status">
                          <p>Pending — not yet checked. Verified — accepted by a senior manager. Rejected — not accepted; the reason follows &quot;Note:&quot; below.</p>
                        </InfoHint>
                      </span>
                      {d.sharedWithClient ? (
                        <span className="inline-flex items-center gap-1">
                          <Badge variant="outline" className="gap-1 text-xs">
                            <Share2 className="size-3" /> Shared with client
                            {d.passwordProtected ? <Lock className="size-3" /> : null}
                          </Badge>
                          <span className="text-[11px] text-muted-foreground">
                            {d.sharedWithNames.length ? d.sharedWithNames.join(", ") : "all clients"}
                          </span>
                          <InfoHint title="Shared with client">
                            <p>Only the client logins named beside the badge can view this file (no download). A padlock means they must also type an access password.</p>
                          </InfoHint>
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      {d.employeeName} · {d.filename} · {fmtBytes(d.size)} · uploaded by {d.uploadedByName} · {fmtDateTime(d.createdAt)}
                      {d.verifiedByName ? <> · {d.status} by {d.verifiedByName}</> : null}
                      {d.note ? <> · Note: {d.note}</> : null}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button asChild variant="outline" size="sm">
                      <a href={`/api/projects/${slug}/documents/${d.id}`} target="_blank" rel="noreferrer">
                        <Download className="size-3.5" /> View
                      </a>
                    </Button>
                    {canVerify ? (
                      <Button size="sm" variant="outline" onClick={() => openShare(d)} title="Share with clients, change who has it, add or remove its password">
                        <Share2 className="size-3.5" /> Share &amp; password
                      </Button>
                    ) : null}
                    {canVerify ? (
                      <Button size="sm" variant="outline" onClick={() => { setEditDoc(d); setEditForm({ title: d.title, employeeId: d.employeeId ?? "" }); }}>
                        <Pencil className="size-3.5" /> Edit
                      </Button>
                    ) : null}
                    {canVerify && d.attachedTo !== "leave" && d.attachedTo !== "record" ? (
                      <Button size="sm" variant="ghost" className="text-destructive" disabled={deciding === d.id} onClick={() => deleteDoc(d)}>
                        <Trash2 className="size-3.5" /> Delete
                      </Button>
                    ) : null}
                    {d.status === "pending" && d.attachedTo ? (
                      <span className="inline-flex items-center gap-1">
                        <span className="text-[11px] text-muted-foreground">Decided with the {d.attachedTo === "leave" ? "leave request" : "compliance check"}</span>
                        <InfoHint title="Decided with the parent item">
                          <p>Evidence for a {d.attachedTo === "leave" ? "leave request" : "compliance check"}, so it is verified or rejected together with that item, not on its own.</p>
                        </InfoHint>
                      </span>
                    ) : null}
                    {canVerify && d.status === "pending" && !d.attachedTo ? (
                      <>
                        <Button size="sm" disabled={deciding === d.id}
                          className="press-scale bg-emerald-600 text-white hover:bg-emerald-700"
                          onClick={() => decide(d, "verify")}>
                          {deciding === d.id ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
                          Verify
                        </Button>
                        <Button size="sm" variant="outline" disabled={deciding === d.id}
                          className="press-scale text-destructive hover:bg-destructive/10"
                          onClick={() => decide(d, "reject")}>
                          <X className="size-3.5" /> Reject
                        </Button>
                      </>
                    ) : null}
                  </div>
                </div>
              </Card>
            </BlurFade>
          ))}
        </div>
      )}
        </>
      )}

      <Dialog open={uploadOpen && canVerify} onOpenChange={setUploadOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Upload document</DialogTitle>
            <DialogDescription>PDF, JPG, PNG, XLSX · up to 10 MB · private unless you share it with the client.</DialogDescription>
          </DialogHeader>
          <form onSubmit={upload} className="space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>Team member (optional)</Label>
                <InfoHint title="Team member">
                  <p>Only needed when the document is about one driver; otherwise leave it on &quot;Company-wide&quot;. Lists active roster members.</p>
                </InfoHint>
              </div>
              <Select value={upForm.employeeId || "__company__"}
                onValueChange={(v) => setUpForm((f) => ({ ...f, employeeId: v === "__company__" ? "" : v }))}>
                <SelectTrigger><SelectValue placeholder="Select member" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__company__">Company-wide (no specific team member)</SelectItem>
                  {(roster?.employees ?? []).filter((e) => e.status !== "inactive").map((e) => (
                    <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>Title *</Label>
                <InfoHint title="Title">
                  <p>The name shown in the list and used by the search box. Say what the document is and when, e.g. &quot;July drug test result&quot;.</p>
                </InfoHint>
              </div>
              {/* Browsers took this for a login form and filled the uploader's email here
                  and their account password as the share password — so no autofill anywhere in it. */}
              <Input required placeholder="July drug test result" value={upForm.title} autoComplete="off" data-1p-ignore data-lpignore="true"
                onChange={(e) => setUpForm((f) => ({ ...f, title: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>File *</Label>
                <InfoHint title="File">
                  <p>PDF, JPG, PNG, WEBP or Excel (.xlsx), 10 MB max. It stays pending until verified — unless shared with a client below, which files it as verified.</p>
                </InfoHint>
              </div>
              <Input type="file" required accept=".pdf,.jpg,.jpeg,.png,.webp,.xlsx"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </div>
            <div className="space-y-2 rounded-md border p-2.5">
              <label className="flex cursor-pointer items-start gap-2">
                <input type="checkbox" className="mt-0.5 size-4 accent-primary" checked={upForm.share}
                  onChange={(e) => setUpForm((f) => ({ ...f, share: e.target.checked }))} />
                <span className="text-sm">
                  <b>Share with the client now</b>
                  <span className="block text-xs text-muted-foreground">It appears on the client&apos;s Document Share page as soon as you upload — view only, every open is audited.</span>
                </span>
              </label>
              {upForm.share ? (
                <div className="space-y-1 pl-6">
                  <div className="flex items-center gap-1">
                    <Label className="text-xs">Share with *</Label>
                    <InfoHint title="Share with">
                      <p>Only the client logins you tick can see and open this file — others never see it, not even by link.</p>
                    </InfoHint>
                  </div>
                  <ClientPicker clients={clients} value={upForm.to} onChange={(to) => setUpForm((f) => ({ ...f, to }))} />
                </div>
              ) : null}
              {upForm.share ? (
                <div className="space-y-1 pl-6">
                  <div className="flex items-center gap-1">
                    <Label className="text-xs">Access password (optional)</Label>
                    <InfoHint title="Access password">
                      <p>Optional (4+ characters): the client must type it to open this file. Send it to them separately.</p>
                    </InfoHint>
                  </div>
                  <Input type="password" minLength={4} maxLength={100} placeholder="No password" value={upForm.password}
                    autoComplete="new-password" data-1p-ignore data-lpignore="true"
                    onChange={(e) => setUpForm((f) => ({ ...f, password: e.target.value }))} />
                </div>
              ) : null}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setUploadOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={uploading || !file || needsPick(upForm.share, upForm.to)} className="press-scale">
                {uploading ? <Loader2 className="size-4 animate-spin" /> : null} {upForm.share ? "Upload & share" : "Upload"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={momOpen} onOpenChange={setMomOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Upload MOM</DialogTitle>
            <DialogDescription>The Minutes-of-Meeting email sent to the client that day (.eml, .msg, PDF…). Also listed under Saved Docs, Emails, MOM.</DialogDescription>
          </DialogHeader>
          <form onSubmit={uploadMom} className="space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>Date *</Label>
                <InfoHint title="Date">
                  <p>The day the minutes cover. The file is saved with the title &quot;MOM — &lt;this date&gt;&quot;, and the MOM list is sorted by it, newest first.</p>
                </InfoHint>
              </div>
              <Input type="date" required value={momDate} onChange={(e) => setMomDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>File *</Label>
                <InfoHint title="File">
                  <p>Usually the email (.eml or .msg); PDF, Office, images, CSV and TXT also work, 10 MB max. Filed as already checked, not sent to Approvals.</p>
                </InfoHint>
              </div>
              <Input type="file" required accept={SAVED_ACCEPT}
                onChange={(e) => setMomFile(e.target.files?.[0] ?? null)} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setMomOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={momUploading || !momFile} className="press-scale">
                {momUploading ? <Loader2 className="size-4 animate-spin" /> : null} Upload
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={!!editDoc} onOpenChange={(o) => !o && setEditDoc(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Edit document</DialogTitle>
            <DialogDescription>Change its title or who it is about. The file itself stays the same — upload a new one to replace it.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>Title *</Label>
              <Input value={editForm.title} maxLength={200} onChange={(e) => setEditForm((f) => ({ ...f, title: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label>Team member (optional)</Label>
              <Select value={editForm.employeeId || "__company__"}
                onValueChange={(v) => setEditForm((f) => ({ ...f, employeeId: v === "__company__" ? "" : v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__company__">Company-wide (no specific team member)</SelectItem>
                  {(roster?.employees ?? []).filter((e) => e.status !== "inactive" || e.id === editForm.employeeId).map((e) => (
                    <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setEditDoc(null)}>Cancel</Button>
            <Button type="button" className="press-scale" disabled={!editForm.title.trim() || deciding === editDoc?.id} onClick={saveEdit}>
              {deciding === editDoc?.id ? <Loader2 className="size-4 animate-spin" /> : null} Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!shareDoc} onOpenChange={(o) => !o && setShareDoc(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Share &ldquo;{shareDoc?.title}&rdquo;</DialogTitle>
            <DialogDescription>
              Visible only in the client login&apos;s Document Share tab, view-only. An access
              password is optional and separate from their account password.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1">
                <Label htmlFor="share-toggle">Shared with client</Label>
                <InfoHint title="Shared with client">
                  <p>On: the ticked client logins can read this file in Document Share (no download). Off: it disappears from every client straight away.</p>
                </InfoHint>
              </div>
              <Switch id="share-toggle" checked={shareForm.shared}
                onCheckedChange={(v) => setShareForm((f) => ({ ...f, shared: v }))} />
            </div>
            {shareForm.shared ? (
              <div className="space-y-1.5">
                <div className="flex items-center gap-1">
                  <Label>Share with *</Label>
                  <InfoHint title="Share with">
                    <p>Only the client logins ticked here can see and open this file; untick someone to take it away from them straight away.</p>
                  </InfoHint>
                </div>
                <ClientPicker clients={clients} value={shareForm.to} onChange={(to) => setShareForm((f) => ({ ...f, to }))} />
              </div>
            ) : null}
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>
                  {shareDoc?.passwordProtected ? "Reset access password" : "Set access password (optional)"}
                </Label>
                <InfoHint title={shareDoc?.passwordProtected ? "Reset access password" : "Set access password (optional)"}>
                  <p>An extra password for this file only (4+ characters), not the client&apos;s login. Send it separately; leave blank to keep the current setting.</p>
                </InfoHint>
              </div>
              <Input type="password" autoComplete="new-password" data-1p-ignore data-lpignore="true"
                placeholder={shareDoc?.passwordProtected ? "Leave blank to keep current password" : "Leave blank for no password · min 4 characters"}
                value={shareForm.password}
                onChange={(e) => setShareForm((f) => ({ ...f, password: e.target.value }))}
                onKeyDown={(e) => e.key === "Enter" && !saving && saveShare()} />
              {shareDoc?.passwordProtected ? (
                <Button type="button" variant="outline" size="sm" className="h-7 text-xs"
                  onClick={removePassword} disabled={saving}>
                  <Lock className="size-3" /> Remove password
                </Button>
              ) : null}
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setShareDoc(null)}>Cancel</Button>
            <Button type="button" disabled={saving || needsPick(shareForm.shared, shareForm.to)} className="press-scale" onClick={saveShare}>
              {saving ? <Loader2 className="size-4 animate-spin" /> : null} Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
