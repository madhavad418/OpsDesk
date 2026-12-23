"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { DriverAttendance, type Mark, type Crew } from "@/components/driver-attendance";
import type { DriverDay } from "@/lib/driver-day";
import { shrinkToFit } from "@/lib/shrink";
import { RefreshCw, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useApi, apiSend, apiUpload } from "@/hooks/use-api";
import { broadcast, rosterChange, topics, type Topic } from "@/lib/daily-rules";

type Row = {
  id: string;
  version: number;
  employeeId?: string;
  kind: Topic;
  date: string;
  text: string;
  minutes?: number;
  endDate?: string;
  selected?: boolean;
  volunteers?: { id: string; selected: boolean }[];
  shift?: string;
  stage: string;
  assigned?: string;
  mine: boolean;
  archived: boolean;
  vote?: string;
  yes: number;
  no: number;
  review: boolean;
  history: { actor: string; action: string; note: string; at: string }[];
};
type Desk = {
  date: string;
  native: boolean;
  fenced: boolean;
  depot?: { lat: number; lng: number; radius: number };
  rights: Record<string, boolean>;
  staff: {
    _id: string;
    name: string;
    ldap?: string;
    cohort?: string;
    jobRole: string;
    shiftTiming?: string;
  }[];
  marks: Mark[];
  team: Crew;
  confirmations: { employeeId: string; shift: string }[];
  schedule: DriverDay[];
  items: Row[];
  leaves: {
    _id: string;
    employeeId: string;
    startDate: string;
    endDate: string;
    categoryName: string;
    documentId?: string;
    cleared: boolean;
  }[];
};
const field = "w-full rounded-md border bg-background p-2 text-sm";
const panel = "rounded-xl border bg-card p-4 shadow-sm space-y-3";
const line = "flex flex-wrap items-center gap-2";
const message = (e: unknown) => (e instanceof Error ? e.message : "Unable to save");
export function DailyDesk({
  slug,
  employeeId,
  onChange,
  portal = false,
}: {
  slug: string;
  employeeId?: string;
  onChange?: () => Promise<void>;
  /** Shown in the driver portal (/checkin): hide links to /me, which needs a staff login. */
  portal?: boolean;
}) {
  const worker = !!employeeId;
  const url = "/api/projects/" + slug + "/daily" + (worker ? "?employee=" + employeeId : "");
  const base = "/p/" + slug + "/";
  const { data, refresh, error } = useApi<Desk>(url);
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState<Topic>("Shift change");
  const [tab, setTab] = useState(worker ? "Today" : "Requests");
  const [query, setQuery] = useState("");
  const [stage, setStage] = useState("Active");
  const [draft, setDraft] = useState<Record<string, string>>({});
  if (error)
    return (
      <div role="alert" className={panel}>
        {error} <Button onClick={refresh}>Retry</Button>
      </div>
    );
  if (!data) return <p className="animate-pulse p-4">Loading Daily Check…</p>;
  const { rights: r, staff, marks, items, date, leaves, depot } = data;
  const name = (id?: string) =>
    staff.find((s) => s._id === id)?.name || (worker ? "My request" : "Team member");
  async function send(action: string, body: Record<string, unknown> = {}, form?: HTMLFormElement) {
    if (busy) return;
    setBusy(true);
    try {
      if (data?.fenced && ["in", "out"].includes(action)) {
        if (!navigator.geolocation) throw new Error("This device cannot share location.");
        const { coords } = await new Promise<GeolocationPosition>((ok, fail) =>
          navigator.geolocation.getCurrentPosition(
            ok,
            () => fail(new Error("Allow location access at the depot and try again.")),
            { enableHighAccuracy: true, timeout: 15000 },
          ),
        );
        body.position = { lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy };
      }
      if (action === "alertProof" && employeeId && body.file instanceof File) {
        const small = await shrinkToFit(body.file, 10 * 1024 * 1024);
        if (!small) throw new Error("Choose a smaller image.");
        const upload = new FormData();
        upload.set("file", small);
        upload.set("employeeId", employeeId);
        upload.set("title", "Alertmeter · " + body.date);
        const doc = await apiUpload("/api/me/documents", upload);
        body = { date: body.date, documentId: doc.id };
      }
      await apiSend(url, "POST", { action, ...body });
      if (form && action === "create") {
        form.reset();
        setKind("Shift change");
        setTab(broadcast(kind) ? "Team updates" : "Requests");
        setStage("Active");
        setQuery("");
      }
      if (body.id) setDraft((prev) => ({ ...prev, [String(body.id)]: "" }));
      await Promise.all([refresh(), onChange?.()]);
      toast.success(action === "in" ? "Checked in" : action === "out" ? "Checked out" : "Saved");
    } catch (e) {
      toast.error(message(e));
    } finally {
      setBusy(false);
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(e.currentTarget));
    void send(
      "create",
      {
        ...values,
        endDate: values.endDate || undefined,
        kind,
        minutes: values.minutes ? Number(values.minutes) : undefined,
      },
      e.currentTarget,
    );
  }
  const search = (s: string) => s.toLowerCase().includes(query.trim().toLowerCase());
  const active = (i: Row) => !i.archived && i.stage !== "Closed";
  const rows = items.filter(
    (i) =>
      (tab === "Today"
        ? i.kind === "Poll" && i.stage === "Open"
        : broadcast(i.kind) === (tab === "Team updates")) &&
      (stage === "Archived"
        ? i.archived
        : stage === "Active"
          ? active(i)
          : !i.archived && (stage === "All" || i.stage === stage)) &&
      search([name(i.employeeId), i.text, i.kind, i.assigned, i.date].join(" ")),
  );
  const tabs = [
    ...(worker ? ["Today", "Schedule"] : []),
    "Requests",
    "Team updates",
    ...(worker ? ["History", "More"] : []),
    ...(!worker && (r.manage || r.ops || r.hr) ? ["Staff"] : []),
    ...(!worker && r.leave && (r.hr || r.ops) ? ["Leave review"] : []),
    ...(r.settings ? ["Depot"] : []),
  ];
  const note = (id: string) => (
    <Input
      aria-label="Message or decision reason"
      placeholder="Message or decision reason"
      value={draft[id] ?? ""}
      onChange={(e) => setDraft({ ...draft, [id]: e.target.value })}
    />
  );
  return (
    <section className="min-w-0 space-y-4 text-sm">
      <div className="rounded-xl border bg-primary/5 p-4 space-y-4">
        <header className="flex flex-wrap justify-between items-center gap-3">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {date} · {data.native ? "OpsDesk" : "External sync"}
            </div>
            <h2 className="text-xl font-bold">{worker ? "My shift" : "Daily Check"}</h2>
          </div>
          <div className={line}>
            <Button size="sm" variant="outline" onClick={refresh} disabled={busy}>
              <RefreshCw /> Refresh
            </Button>
            {(worker || r.manage) && (
              <Button size="sm" onClick={() => setTab("New")}>
                <Plus /> New {worker ? "request" : "entry"}
              </Button>
            )}
          </div>
        </header>
        {!worker && (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                ["Open requests", items.filter((i) => active(i) && !broadcast(i.kind)).length],
                ["My reviews", items.filter((i) => active(i) && i.review).length],
                ["Pending leave", r.leave && (r.hr || r.ops) ? leaves.length : "—"],
                ["Clocked in", r.attendance ? marks.filter((m) => m.checkIn && !m.checkOut).length : "—"],
              ].map(([label, n]) => (
                <div key={label} className="rounded-lg border bg-card p-3">
                  <p className="text-xs text-muted-foreground">{label}</p>
                  <strong className="text-2xl">{n}</strong>
                </div>
              ))}
            </div>
            <div className={line}>
              {[
                ["attendance", "Attendance"],
                ["shift-plan", "Shift Roster Plan"],
                ["leave", "Leave"],
                ["safety", "Safety"],
                ["audit", "Audit log"],
              ]
                .filter(([path]) => r[["shift-plan", "safety"].includes(path) ? "viewRoster" : path])
                .map(([path, title]) => (
                  <Link
                    key={path}
                    className="mr-2 inline-block py-1.5 text-primary underline underline-offset-4"
                    href={base + path}
                  >
                    {title}
                  </Link>
                ))}
            </div>
          </>
        )}
      </div>
      <nav className={line}>
        {tabs.map((t) => (
          <Button
            key={t}
            size="sm"
            variant={tab === t ? "default" : "outline"}
            onClick={() => {
              setTab(t);
              setQuery("");
              setStage("Active");
            }}
          >
            {t}
            {t === "Leave review" ? " (" + leaves.length + ")" : ""}
          </Button>
        ))}
      </nav>
      {worker && (
        <DriverAttendance
          portal={portal}
          tab={tab}
          schedule={data.schedule}
          marks={marks}
          team={data.team}
          send={send}
          busy={busy}
          native={data.native}
          fenced={data.fenced}
          issue={() => {
            setKind("Issue");
            setTab("New");
          }}
        />
      )}
      {worker && !portal && tab === "Requests" && (
        <Link className="block text-primary underline" href="/me">
          My vacation balance and leave requests
        </Link>
      )}
      {tab === "New" && (
        <form className={panel} onSubmit={submit}>
          <h3 className="font-semibold">New entry</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              Topic
              <select className={field} value={kind} onChange={(e) => setKind(e.target.value as Topic)}>
                {topics
                  .filter((k) => !worker || (!broadcast(k) && k !== "Document"))
                  .map((k) => (
                    <option key={k}>{k}</option>
                  ))}
              </select>
            </label>
            <label>
              Date
              <Input name="date" type="date" defaultValue={date} required />
            </label>
            {!broadcast(kind) && !rosterChange(kind) && (
              <label>
                Last day (optional)
                <Input type="date" name="endDate" />
              </label>
            )}
            {!worker && !broadcast(kind) && (
              <label>
                Worker
                <select name="employeeId" required className={field}>
                  <option value="">Choose a worker</option>
                  {staff.map((s) => (
                    <option key={s._id} value={s._id}>
                      {s.name} · {s.ldap}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {["Shift change", "Overtime"].includes(kind) && (
              <label>
                Requested shift
                <Input name="shift" placeholder="08:00-17:00" required />
              </label>
            )}
            {["Partial shift", "Overtime"].includes(kind) && (
              <label>
                Minutes
                <Input name="minutes" type="number" required min={1} max={1440} />
              </label>
            )}
          </div>
          <label className="block">
            {broadcast(kind)
              ? "Visible to everyone in this project"
              : "Details shared with the worker and reviewers"}
            <Textarea name="text" maxLength={1500} required />
          </label>
          <Button disabled={busy}>{broadcast(kind) ? "Publish to team" : "Submit"}</Button>
          {worker && !portal && (
            <Link className="block text-primary underline" href="/me">
              Request vacation and attach evidence on my profile
            </Link>
          )}
        </form>
      )}
      {["Staff", "Requests", "Team updates"].includes(tab) && (
        <div className={line}>
          <Input
            className="min-w-40 flex-1"
            placeholder="Search by name, topic or details"
            aria-label="Search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {tab !== "Staff" && (
            <select
              className={field + " max-w-44"}
              aria-label="Status"
              value={stage}
              onChange={(e) => setStage(e.target.value)}
            >
              {[
                "Active",
                "All",
                "HR",
                "Operations",
                "Approved",
                "Denied",
                "Applied",
                "Closed",
                ...(r.archive ? ["Archived"] : []),
              ].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          )}
        </div>
      )}
      {tab === "Staff" && (
        <div className={panel}>
          {staff
            .filter((s) => search([s.name, s.ldap, s.cohort, s.jobRole].join(" ")))
            .map((s) => {
              const mark =
                marks.find(
                  (m) =>
                    m.employeeId === s._id &&
                    m.source === "portal" &&
                    !m.checkOut &&
                    m.approvalStatus === "pending",
                ) ?? marks.find((m) => m.employeeId === s._id && m.date === date);
              return (
                <div key={s._id} className="flex flex-wrap justify-between gap-2 border-b pb-2">
                  <div>
                    {data.confirmations
                      .filter((c) => c.employeeId === s._id)
                      .map((c) => (
                        <p key={c.employeeId}>Confirmed · {c.shift}</p>
                      ))}
                    {mark?.driverProofAt && (
                      <p>
                        {mark.driverProof && r.documents ? (
                          <a
                            target="_blank"
                            rel="noreferrer"
                            className="underline"
                            href={base.replace("/p/", "/api/projects/") + "documents/" + mark.driverProof}
                          >
                            Alertmeter image
                          </a>
                        ) : (
                          "Alertmeter image submitted"
                        )}{" "}
                        · {mark.alertMeter || "Awaiting review"}
                      </p>
                    )}
                    {mark?.breathRequestedAt && (
                      <p className={mark.breathResult === "positive" ? "font-semibold text-red-600" : undefined}>
                        {mark.breathResult
                          ? `Breathalyzer ${mark.breathResult === "positive" ? "POSITIVE" : "negative"}${mark.breathBy ? ` · by ${mark.breathBy} (depot)` : ""}${mark.breathAt ? ` · ${new Date(mark.breathAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : ""}`
                          : mark.breathalyzerValue != null ? "Breathalyzer recorded" : "Waiting for the depot breathalyzer"}
                      </p>
                    )}
                    {mark?.breathRequestedAt &&
                      mark.source === "portal" &&
                      mark.approvalStatus === "pending" &&
                      mark.breathalyzerValue == null &&
                      !mark.breathResult &&
                      !mark.alertMeter &&
                      r.markSafety && (
                        <form
                          className="flex flex-wrap gap-2 py-2"
                          onSubmit={(e) => {
                            e.preventDefault();
                            const values = new FormData(e.currentTarget);
                            void send("reviewSafety", {
                              date: mark.date,
                              employeeId: s._id,
                              alertMeter: values.get("result"),
                              breathalyzerValue: Number(values.get("reading")),
                            });
                          }}
                        >
                          <label>
                            Alertmeter
                            <select required className={field} name="result" defaultValue="">
                              <option value="">Choose</option>
                              <option value="pass">Pass</option>
                              <option value="fail">Fail</option>
                            </select>
                          </label>
                          <label>
                            Breathalyzer reading
                            <Input required type="number" min={0} max={5} step="any" name="reading" />
                          </label>
                          <Button disabled={busy} className="self-end">
                            Record checks for {s.name}
                          </Button>
                        </form>
                      )}
                    <b>{s.name}</b> · {s.ldap}
                    <p className="text-muted-foreground">
                      {[s.jobRole, s.cohort, s.shiftTiming].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  {r.attendance && (
                    <span>
                      {mark
                        ? [mark.status, mark.checkIn, mark.checkOut, mark.approvalStatus]
                            .filter(Boolean)
                            .join(" · ")
                        : "Unmarked"}
                    </span>
                  )}
                </div>
              );
            })}
        </div>
      )}
      {tab === "Depot" && (
        <form
          className={panel}
          onSubmit={(e) => {
            e.preventDefault();
            const values = new FormData(e.currentTarget);
            void send("depot", {
              site: {
                lat: Number(values.get("lat")),
                lng: Number(values.get("lng")),
                radius: Number(values.get("radius")),
              },
            });
          }}
        >
          <h3 className="font-semibold">Depot boundary · {depot ? "Active" : "Unconfigured"}</h3>
          <p>
            Saving a boundary requires workers to share location at arrival and departure. Coordinates from
            their phones are checked without being stored.
          </p>
          <div className="grid gap-3 sm:grid-cols-3">
            <label>
              Latitude
              <Input
                type="number"
                step="any"
                min={-90}
                max={90}
                name="lat"
                required
                defaultValue={depot?.lat}
              />
            </label>
            <label>
              Longitude
              <Input
                type="number"
                step="any"
                min={-180}
                max={180}
                name="lng"
                required
                defaultValue={depot?.lng}
              />
            </label>
            <label>
              Radius in metres
              <Input type="number" name="radius" min={10} max={5000} required defaultValue={depot?.radius} />
            </label>
          </div>
          <Button disabled={busy}>Save boundary</Button>
        </form>
      )}
      {tab === "Leave review" && (
        <>
          <p>HR checks evidence first. A different Operations reviewer completes the decision in Leave.</p>
          {!leaves.length && <p className={panel}>No new leave requests awaiting review.</p>}
          {leaves.map((l) => (
            <article key={l._id} className={panel}>
              <b>
                {name(l.employeeId)} · {l.categoryName}
              </b>
              <p>
                {l.startDate} – {l.endDate} · {l.cleared ? "Operations review" : "HR review"}
              </p>
              {l.documentId && (
                <a
                  className="underline"
                  target="_blank"
                  rel="noreferrer"
                  href={"/api/projects/" + slug + "/documents/" + l.documentId}
                >
                  View evidence
                </a>
              )}
              {!l.cleared && r.hr && (
                <>
                  {note(l._id)}
                  <div className={line}>
                    <Button disabled={busy} onClick={() => send("clearLeave", { id: l._id })}>
                      Clear for Operations
                    </Button>
                    <Button
                      disabled={busy || !draft[l._id]?.trim()}
                      variant="outline"
                      onClick={() => send("rejectLeave", { id: l._id, text: draft[l._id] })}
                    >
                      Decline
                    </Button>
                  </div>
                </>
              )}
              {l.cleared && (
                <Link className="block underline" href={base + "leave"}>
                  Open leave decisions
                </Link>
              )}
            </article>
          ))}
        </>
      )}
      {(tab === "Requests" || tab === "Team updates" || (worker && tab === "Today" && rows.length > 0)) && (
        <>
          {!rows.length && <p className={panel}>No matching entries.</p>}
          {rows.map((i) => {
            const shared = broadcast(i.kind);
            const text = draft[i.id]?.trim() || "";
            const action = (key: string, label: string, needsText = false, value?: string) => (
              <Button
                size="sm"
                variant={key === "approve" ? "default" : "outline"}
                disabled={busy || (needsText && !text)}
                onClick={() =>
                  send(key, {
                    id: i.id,
                    version: i.version,
                    text: value ?? (needsText || key === "approve" ? text : ""),
                  })
                }
              >
                {label}
              </Button>
            );
            return (
              <article key={i.id} className={panel}>
                <header className="flex flex-wrap items-center justify-between gap-2">
                  <strong>{shared ? i.kind : name(i.employeeId) + " · " + i.kind}</strong>
                  <span className="rounded-full bg-muted px-3 py-1 text-xs font-medium">
                    {i.archived ? "Archived" : i.stage}
                  </span>
                </header>
                <div className="text-xs text-muted-foreground">
                  {[
                    i.endDate ? i.date + " – " + i.endDate : i.date,
                    i.shift,
                    i.minutes && i.minutes + " min",
                    i.assigned && "Assigned to " + i.assigned,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
                <p className="whitespace-pre-wrap break-words">{i.text}</p>
                {i.stage === "Approved" && rosterChange(i.kind) && (
                  <p className="text-xs font-medium">
                    Approved. Check the roster separately. Existing shifts must be changed in Shift Roster
                    Plan.
                  </p>
                )}
                {i.kind === "Partial shift" && i.stage === "Approved" && (
                  <p>
                    Approved minutes are recorded here. A lead must confirm the actual hours in Attendance.
                  </p>
                )}
                {i.kind === "Poll" && (
                  <div className={line}>
                    {i.selected && <strong>Selected to volunteer · Check your schedule</strong>}
                    {i.volunteers?.map((v) => (
                      <Button
                        key={v.id}
                        disabled={busy}
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          send("selectVolunteer", { id: i.id, version: i.version, employeeId: v.id })
                        }
                      >
                        {v.selected ? "Deselect" : "Select"} {name(v.id)}
                      </Button>
                    ))}
                    Yes {i.yes} · No {i.no} {i.vote && " · Your vote " + i.vote}
                    {worker && i.stage === "Open" && (
                      <>
                        {action("vote", "Yes", false, "Yes")}
                        {action("vote", i.selected ? "I can’t volunteer anymore" : "No", false, "No")}
                      </>
                    )}
                  </div>
                )}
                {i.kind === "Document" && worker && (
                  <p>Use Upload document in your profile, then reply here.</p>
                )}
                <details>
                  <summary className="cursor-pointer text-primary">
                    Activity and replies ({i.history.length})
                  </summary>
                  {i.history.map((h, n) => (
                    <p key={n} className="mt-2 break-words border-l-2 pl-3">
                      <b>{h.actor}</b> · {h.action} · {new Date(h.at).toLocaleString()} {h.note}
                    </p>
                  ))}
                </details>
                {!i.archived && i.stage !== "Closed" && (!shared || r.manage) && note(i.id)}
                <div className={line}>
                  {r.archive &&
                    action(i.archived ? "restore" : "archive", i.archived ? "Restore" : "Archive")}
                  {!i.archived && i.stage !== "Closed" && (
                    <>
                      {!shared && (worker || r.manage) && action("reply", "Reply", true)}
                      {!shared &&
                        r.manage &&
                        ["HR", "Operations", "Open"].includes(i.stage) &&
                        action("claim", "Assign to me")}
                      {((r.manage && ["HR", "Operations", "Open"].includes(i.stage)) ||
                        (worker && i.mine && i.stage === "HR")) &&
                        !(i.kind === "Poll" && i.yes + i.no > 0) && (
                          <>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setDraft({ ...draft, [i.id]: i.text })}
                            >
                              Edit details
                            </Button>
                            {text && text !== i.text && action("edit", "Save edited details", true)}
                          </>
                        )}
                      {worker &&
                        !shared &&
                        ["HR", "Operations", "Approved"].includes(i.stage) &&
                        action("changeRequest", "Ask to change or cancel", true)}
                      {i.review && (
                        <>
                          {action("approve", i.stage === "HR" ? "Clear for Operations" : "Approve")}
                          {action("deny", "Deny with reason", true)}
                        </>
                      )}
                      {i.stage === "Approved" &&
                        r.ops &&
                        r.roster &&
                        rosterChange(i.kind) &&
                        action("apply", "Apply to empty roster day")}
                      {r.manage &&
                        ["Approved", "Applied", "Denied", "Open"].includes(i.stage) &&
                        action("close", "Close")}
                    </>
                  )}
                </div>
              </article>
            );
          })}
        </>
      )}
    </section>
  );
}
