import type { Analytics } from "./analytics";
import { aiProvider, chatModelName } from "./ai-provider";

/** Ask-anything analytics, backed by the configured LLM (lib/ai-provider.ts).
 *
 *  The model NEVER emits code or HTML. It answers with a small JSON object:
 *  a prose answer plus an optional chart described as {type, series, rows}.
 *  The app renders that spec with its own components, so a hallucinated
 *  function, a bad import or a syntax error simply cannot reach the browser —
 *  the worst case is a spec that fails validation and is dropped, leaving the
 *  written answer intact.
 *
 *  It also never sees the database. It sees the same aggregated analytics
 *  payload the page already shows, which keeps personal data exposure to the
 *  handful of names that are already on screen and makes every answer
 *  reproducible from what the user can see. */

const TIMEOUT_MS = 60_000;

export class AiAnalystError extends Error {
  constructor(message: string, public status = 502) {
    super(message);
  }
}

export const CHART_TYPES = ["bar", "line", "donut", "table", "none"] as const;
export type ChartType = (typeof CHART_TYPES)[number];

export interface ChartSpec {
  type: ChartType;
  title: string;
  /** Axis/category label for the first column. */
  xLabel?: string;
  yLabel?: string;
  /** Row labels plus one numeric value per series. */
  series: string[];
  rows: { label: string; values: number[] }[];
  /** Rendered under the chart — how the figure was derived. */
  note?: string;
}

export interface AnalystAnswer {
  answer: string;
  chart: ChartSpec | null;
  followUps: string[];
  model: string;
}

const SYSTEM = `You are the analytics assistant inside JSAN OpsDesk, an operations platform for driver fleets.
You answer questions about ONE project's operations using ONLY the JSON metrics supplied in the user message.

RULES
- Never invent numbers. Every figure you state must be derivable from the supplied JSON. If the JSON cannot answer the question, say exactly what is missing and suggest the closest question you CAN answer.
- Be concise and concrete: lead with the number, then one or two sentences of context. Use British English.
- "Productive hours" = hours typed by the manager for each day; training is recorded separately and NOT included, other duties are NOT counted. Overtime = productive + training over 8h in a day. Never describe it otherwise.
- Compliance figures come from senior-approved records only.
- When the data contains zeros because nothing was recorded (e.g. no check-in times), say that explicitly rather than reporting 0 as a finding.

OUTPUT
Reply with ONE JSON object and nothing else. No markdown, no code fences.
{
  "answer": "string, 1-4 short sentences",
  "chart": null OR {
    "type": "bar" | "line" | "donut" | "table",
    "title": "string",
    "xLabel": "string, optional",
    "yLabel": "string, optional",
    "series": ["Series name", ...],        // 1-4 entries
    "rows": [{"label": "Mon", "values": [12]}, ...],   // 1-30 rows; values.length MUST equal series.length
    "note": "string, optional"
  },
  "followUps": ["a natural next question", ...]   // 0-3 entries
}
Choose "bar" for comparing categories, "line" for change over time, "donut" for parts of one whole (<=6 slices), "table" for anything with several columns worth reading precisely. Use null when a chart would add nothing to a one-number answer.`;

/** Trimmed view of the analytics payload — the full object includes long
 *  per-person lists that waste tokens and widen the personal-data surface for
 *  no analytical gain beyond the top few. */
function context(a: Analytics) {
  return {
    period: a.range,
    summary: a.summary,
    productivity: a.productivity,
    punctuality: a.punctuality,
    complianceTotals: a.complianceBreakdown,
    complianceByCheck: a.complianceByControl.map((c) => ({
      check: c.name, valid: c.valid, dueSoon: c.due_soon, overdue: c.overdue,
      missing: c.missing, tracked: c.applicable, pctValid: c.pct,
    })),
    attendanceByRole: a.attendanceByRole,
    attendanceByWeekday: a.weekdayPattern,
    attendanceTrend: a.attendanceTrend.map((t) => ({ date: t.date, ratePct: t.rate, present: t.present, of: t.total })),
    headcountByRole: a.headcountByRole,
    headcountByStatus: a.employeeStatusCounts,
    cohorts: a.cohortBreakdown,
    leave: {
      byType: a.leaveBreakdown, byStatus: a.leaveStatusCounts,
      plannedVsUnplanned: a.plannedSplit, daysByMonth: a.leaveTrend,
    },
    topAbsence: a.topAbsence.slice(0, 10),
    topProductive: a.topProductive.slice(0, 10),
  };
}

/** Structural validation. A spec that fails ANY check is dropped rather than
 *  half-rendered — the prose answer still stands on its own. */
export function validateChart(raw: unknown): ChartSpec | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Record<string, unknown>;
  const type = c.type as ChartType;
  if (!CHART_TYPES.includes(type) || type === "none") return null;

  const series = Array.isArray(c.series) ? c.series.filter((s): s is string => typeof s === "string") : [];
  if (!series.length || series.length > 4) return null;

  const rawRows = Array.isArray(c.rows) ? c.rows : [];
  const rows: ChartSpec["rows"] = [];
  for (const r of rawRows.slice(0, 30)) {
    if (!r || typeof r !== "object") continue;
    const row = r as Record<string, unknown>;
    if (typeof row.label !== "string") continue;
    const values = Array.isArray(row.values)
      ? row.values.map((v) => (typeof v === "number" && Number.isFinite(v) ? v : Number.NaN))
      : [];
    // A row whose value count doesn't match the series count would silently
    // mis-align the chart — drop the row rather than guess.
    if (values.length !== series.length || values.some(Number.isNaN)) continue;
    rows.push({ label: row.label.slice(0, 60), values });
  }
  if (!rows.length) return null;
  // A donut of negatives or of a single slice isn't a donut.
  if (type === "donut" && (rows.length < 2 || rows.some((r) => r.values[0]! < 0))) return null;

  return {
    type,
    title: typeof c.title === "string" && c.title.trim() ? c.title.slice(0, 90) : "Result",
    xLabel: typeof c.xLabel === "string" ? c.xLabel.slice(0, 40) : undefined,
    yLabel: typeof c.yLabel === "string" ? c.yLabel.slice(0, 40) : undefined,
    series: series.map((s) => s.slice(0, 40)),
    rows,
    note: typeof c.note === "string" ? c.note.slice(0, 200) : undefined,
  };
}

/** Models sometimes wrap JSON in prose or a fence despite instructions —
 *  recover the object rather than failing the whole request over formatting. */
function parseJson(text: string): Record<string, unknown> {
  const cleaned = text.replace(/^\s*```(?:json)?/i, "").replace(/```\s*$/, "").trim();
  try {
    return JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start === -1 || end <= start) throw new AiAnalystError("The assistant returned an unreadable answer.");
    try {
      return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
    } catch {
      throw new AiAnalystError("The assistant returned an unreadable answer.");
    }
  }
}

export async function askAnalyst(
  question: string,
  analytics: Analytics,
  history: { role: "user" | "assistant"; content: string }[] = []
): Promise<AnalystAnswer> {
  const parsed = await chatJson("JSAN OpsDesk Analytics", [
    { role: "system", content: SYSTEM },
    // Prior turns carry only the text, never a second copy of the data.
    ...history.slice(-6),
    { role: "user", content: `METRICS (JSON):\n${JSON.stringify(context(analytics))}\n\nQUESTION: ${question}` },
  ]);
  const answer = typeof parsed.answer === "string" ? parsed.answer.trim() : "";
  if (!answer) throw new AiAnalystError("The assistant returned no answer text.");

  const followUps = Array.isArray(parsed.followUps)
    ? parsed.followUps.filter((f): f is string => typeof f === "string").slice(0, 3)
    : [];

  return { answer, chart: validateChart(parsed.chart), followUps, model: chatModelName() };
}

/** One OpenRouter chat call that must come back as a JSON object. Shared by
 *  every AI feature so they all have the same model, timeout and errors. */
export async function chatJson(
  title: string,
  messages: { role: "system" | "user" | "assistant"; content: string }[],
  maxTokens = 4000
): Promise<Record<string, unknown>> {
  const provider = aiProvider();
  if (!provider) throw new AiAnalystError("No AI key is set on the server (NVIDIA_API_KEY or OPENROUTER_API_KEY).", 500);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(provider.url, {
      method: "POST",
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${provider.apiKey}`,
        "Content-Type": "application/json",
        "X-Title": title,
        ...provider.headers,
      },
      body: JSON.stringify({
        model: provider.chatModel,
        temperature: 0.2,
        // The reasoning counts against the cap — at the provider default it
        // ran dry mid-thought and returned an empty answer. Low effort keeps
        // the thinking short; 4000 leaves room for it AND the JSON.
        max_tokens: maxTokens,
        ...(provider.openRouterExtras ? { reasoning: { effort: "low" } } : {}),
        ...provider.extraBody,
        messages,
      }),
    });
  } catch (err) {
    throw new AiAnalystError(
      (err as Error)?.name === "AbortError"
        ? "The assistant took too long to answer — try a narrower question."
        : `Could not reach the assistant: ${(err as Error).message}`
    );
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    if (res.status === 401 || res.status === 403) throw new AiAnalystError(`${provider.name} rejected the API key.`, 502);
    if (res.status === 402) throw new AiAnalystError(`The ${provider.name} account is out of credit.`, 502);
    if (res.status === 429) throw new AiAnalystError(`Rate limited by ${provider.name} — try again in a moment.`, 502);
    throw new AiAnalystError(`Assistant error ${res.status}: ${body.slice(0, 200)}`);
  }

  const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const text = json.choices?.[0]?.message?.content ?? "";
  if (!text.trim()) throw new AiAnalystError("The assistant returned an empty answer.");
  return parseJson(text);
}
