/** Reads a compliance evidence file (image or PDF) with a vision LLM via
 *  OpenRouter and returns the structured fields we need to file a
 *  ComplianceRecord. Configuration is env-only:
 *    OPENROUTER_API_KEY   required
 *    OPENROUTER_MODELS    comma-separated priority list; free-tier models
 *                         rate-limit unpredictably, so we fall through the
 *                         list on 429/5xx instead of failing on the first.
 *    OPENROUTER_PDF_ENGINE "pdf-text" (free, text-layer PDFs only — the
 *                         default) or "mistral-ocr" (paid, also handles
 *                         scanned PDFs; needs OpenRouter credits).
 *  ponytail: one fetch call is the whole SDK; no openai/openrouter package. */

import { extractPdfText, renderPdfToImages } from "./pdf-render";
import { aiProvider, type AiProvider } from "./ai-provider";

/** Free-tier VISION models, in preference order. Document reading needs a
 *  model that can see an image — a driving licence is a photo, a drug test a
 *  scan — so the text-only Ling model that powers the analyst is no use here.
 *  Free tiers rate-limit unpredictably; the chain falls through on 429/5xx
 *  rather than failing a whole batch on the first busy model. Override with
 *  OPENROUTER_MODELS when credits are available for a paid model. */
const DEFAULT_MODELS = [
  // Probed 8 Sep 2026 against a synthetic EU licence. Qwen3.7 Flash reads
  // fields 4a/4b, the name and the licence number correctly in ~17s at
  // $0.03/M tokens — a 100-file batch is a few cents. The free models below
  // are the fallback if the account runs dry: Nemotron also read it
  // correctly (slower); the Gemma pair was rate-limited at probe time.
  "qwen/qwen3.7-flash",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
  "google/gemma-4-31b-it:free",
  "google/gemma-4-26b-a4b-it:free",
];
/** Generous: a real read takes 5-12s, so this only ever fires on a hung
 *  connection. It exists to fail fast enough that the caller can retry
 *  inside the route's own 300s ceiling, not to cut short a slow document. */
const PER_REQUEST_TIMEOUT_MS = 120_000;
/** Total budget for one document across ALL model attempts. Must stay safely
 *  under the calling route's maxDuration, otherwise a slow free-tier model
 *  chain gets the whole function killed and the caller sees nothing at all. */
const OVERALL_BUDGET_MS = 280_000;

export interface OcrExtraction {
  /** >0 when the PDF had no text layer and we rasterised it ourselves. */
  rasterisedPages?: number;
  documentType: string | null;
  subjectName: string | null;
  performedAt: string | null; // YYYY-MM-DD — when the test/check actually happened
  issuedAt: string | null; // YYYY-MM-DD — when the certificate/report was issued
  /** YYYY-MM-DD — when the document stops being valid (licences, permits,
   *  certificates with a "valid until"). Null for documents that never expire. */
  expiresAt: string | null;
  result: "pass" | "fail" | "pending" | null;
  referenceNumber: string | null;
  confidence: "high" | "medium" | "low";
  notes: string | null;
  /** Present only when the control has a custom rule. passed=null means the
   *  document didn't contain what was needed to judge it. */
  rule?: { passed: boolean | null; evidence: string | null; comment: string | null };
  model: string;
}

export class OcrError extends Error {
  constructor(message: string, public status = 502) {
    super(message);
  }
}

function models(provider: AiProvider): string[] {
  if (provider.visionModels) return provider.visionModels;
  const env = process.env.OPENROUTER_MODELS?.split(",").map((m) => m.trim()).filter(Boolean);
  return env?.length ? env : DEFAULT_MODELS;
}

function prompt(controlName: string, aiRule?: string): string {
  return [
    `You are reading an evidence document uploaded to a driver-operations compliance system for the control "${controlName}".`,
    `Read every page. Return ONLY a JSON object (no prose, no markdown fences) with exactly these keys:`,
    `- documentType: short name of what this document is (e.g. "Drug & Alcohol Screening Report", "Motor Vehicle Record", "Background Check Certificate", "Training Certificate"), or null.`,
    `- subjectName: the full name of the person the document is about (the donor / driver / candidate / trainee — NOT the doctor, signatory, or company), or null if none is printed.`,
    `- performedAt: the date the test, check, screening or training actually took place (specimen collected, record pulled, course completed), as YYYY-MM-DD, or null.`,
    `- issuedAt: the date the report/certificate/licence was issued or signed, as YYYY-MM-DD, or null.`,
    `- expiresAt: the date the document stops being valid ("valid until", "expiry", "válido hasta", "fecha de caducidad"), as YYYY-MM-DD, or null if the document has no expiry.`,
    `- result: "pass" if the document states a negative/clear/passed/satisfactory/compliant outcome, "fail" if positive/failed/unsatisfactory/adverse, "pending" if it says results are pending, or null if the document has no outcome (e.g. a plain certificate of completion).`,
    `- referenceNumber: any report, case, certificate or specimen reference number, or null.`,
    `- confidence: "high" if the document is clearly legible and unambiguous, "medium" if mostly, "low" if blurry, partial, or you had to guess.`,
    `- notes: one short sentence a compliance officer would want (provider, panel, caveats), or null.`,
    ...(aiRule
      ? [
          `- rule: an object {"passed": true|false|null, "evidence": string|null, "comment": string} judging this compliance rule against the document: "${aiRule.replace(/"/g, "'")}".`,
          `  Work it out in this order: find the value the rule is about, put it verbatim in evidence, compare it to the rule, THEN set passed. passed=true means the document SATISFIES the rule; passed=false means it VIOLATES it; null only when the value genuinely is not on the document.`,
          `  comment must agree with passed — never say a value meets the requirement while setting passed=false. If the rule says a balance must be over 8 and you found 11, that is passed=true.`,
        ]
      : []),
    `For a DRIVING LICENCE (permiso de conducción / carnet de conducir, EU card format): the name is fields 1 and 2 (surname, then given names); issuedAt is field 4a (fecha de expedición); expiresAt is field 4b (fecha de caducidad / válido hasta) — read 4b from the FRONT of the card, never the per-category dates on the back; referenceNumber is field 5 (the licence number); put the licence categories (B, C1, C, D…) and any codes into notes. result is "pass" for a valid licence. A licence is a certificate, so performedAt = issuedAt.`,
    `For a Spanish DGT driving-record report ("INFORME DATOS REG. CONDUCTORES"), performedAt is the date the report itself was produced — the "Fecha informe" or "FECHA Y HORA DEL DOCUMENTO" in the footer. NEVER take a date from the exam history ("HISTORIAL DE EXÁMENES"), the licence-transaction history, or the licence expiry: those are old events, not when the record was pulled.`,
    `Dates are Spanish day-first: "01-06-2026" and "01/06/2026" both mean 1 June 2026 (2026-06-01), never 6 January. A date labelled only "Date:" on a cover page is the issue date.`,
    `Never invent values — use null when something is not on the document.`,
  ].join("\n");
}

/** Some models wrap JSON in fences or add a sentence despite instructions. */
function parseJsonLoose(text: string): Record<string, unknown> {
  const cleaned = text.replace(/```(?:json)?/gi, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) throw new OcrError("AI returned no JSON");
  return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() && v.trim().toLowerCase() !== "null" ? v.trim() : null;
}

/** Models answer this as "high"/"medium"/"low" OR as a 0-1 number OR 0-100.
 *  Treating an unrecognised value as "low" raised a bogus "AI confidence is
 *  low" anomaly on documents the model was actually 95% sure about. */
function confidence(v: unknown): "high" | "medium" | "low" {
  if (typeof v === "number") return v >= 0.8 || v >= 80 ? "high" : v >= 0.5 || v >= 50 ? "medium" : "low";
  const s = str(v)?.toLowerCase();
  if (!s) return "low";
  const asNum = Number(s.replace("%", ""));
  if (!Number.isNaN(asNum) && s !== "") {
    return asNum >= 0.8 || asNum >= 80 ? "high" : asNum >= 0.5 || asNum >= 50 ? "medium" : "low";
  }
  if (s.startsWith("high") || s === "certain") return "high";
  if (s.startsWith("med") || s.startsWith("mod")) return "medium";
  return "low";
}
function date(v: unknown): string | null {
  const s = str(v);
  if (!s) return null;
  if (DATE_RE.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z"))) return s;
  return null;
}

/** The rule verdict. Tolerant of models that answer "true"/"false" as
 *  strings, or reply with a bare sentence instead of the object (kept as the
 *  comment, but it proves nothing — passed stays null). */
function parseRule(v: unknown): NonNullable<OcrExtraction["rule"]> {
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    const p = typeof o.passed === "string" ? o.passed.trim().toLowerCase() : o.passed;
    const passed = p === true || p === "true" ? true : p === false || p === "false" ? false : null;
    return { passed, evidence: str(o.evidence), comment: str(o.comment) };
  }
  return { passed: null, evidence: null, comment: str(v) };
}

async function callModel(
  model: string,
  content: unknown[],
  plugins: unknown[] | undefined,
  provider: AiProvider
): Promise<{ ok: true; text: string } | { ok: false; status: number; message: string; retryable: boolean }> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), PER_REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(provider.url, {
      method: "POST",
      signal: ctl.signal,
      headers: {
        Authorization: `Bearer ${provider.apiKey}`,
        "Content-Type": "application/json",
        ...provider.headers,
        "X-Title": "JSAN OpsDesk",
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        // Qwen and the free fallbacks think before answering and the thinking
        // counts against the cap — 800 ran dry mid-reasoning and returned
        // nothing. Low effort keeps that short; 3000 leaves room for the JSON.
        max_tokens: 3000,
        ...(provider.openRouterExtras ? { reasoning: { effort: "low" } } : {}),
        ...provider.extraBody,
        messages: [{ role: "user", content }],
        ...(plugins && provider.openRouterExtras ? { plugins } : {}),
      }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      choices?: { message?: { content?: string } }[];
      error?: { message?: string; code?: number };
    };
    const text = body.choices?.[0]?.message?.content?.trim() ?? "";
    // OpenRouter sometimes returns HTTP 200 with an error object inside (upstream 5xx).
    if (res.ok && text) return { ok: true, text };
    const status = body.error?.code ?? res.status;
    return {
      ok: false,
      status,
      message: body.error?.message ?? `HTTP ${res.status}`,
      retryable: status === 429 || status >= 500 || (res.ok && !text),
    };
  } catch (err) {
    return { ok: false, status: 0, message: err instanceof Error ? err.message : "network error", retryable: true };
  } finally {
    clearTimeout(timer);
  }
}

export async function extractComplianceDocument(params: {
  buffer: Buffer;
  mime: string;
  filename: string;
  controlName: string;
  /** The control's custom rule, if any — see IComplianceControl.aiRule. */
  aiRule?: string;
}): Promise<OcrExtraction> {
  const provider = aiProvider();
  if (!provider) throw new OcrError("AI document reading is not configured (NVIDIA_API_KEY or OPENROUTER_API_KEY missing)", 503);

  const isPdf = params.mime === "application/pdf";
  let content: unknown[] = [];
  let plugins: unknown[] | undefined;
  let rasterisedPages = 0;

  if (isPdf) {
    // Read the PDF ourselves. A normal report (DGT record, lab result) has
    // a text layer — hand the model that text directly, no remote parser
    // needed and nothing lost to encryption or compression. A scan has no
    // text, so rasterise it and let the model actually look at the pages.
    let extracted: { text: string; pages: number } | null = null;
    try {
      extracted = await extractPdfText(params.buffer);
    } catch (err) {
      console.error("[ocr] pdfjs could not open the PDF, falling back to remote parser:", err);
    }

    if (extracted?.text) {
      content = [{
        type: "text",
        text: `${prompt(params.controlName, params.aiRule)}\n\nDocument text, extracted from the PDF (${extracted.pages} page(s)):\n${extracted.text}`,
      }];
    } else if (extracted) {
      try {
        const pages = await renderPdfToImages(params.buffer);
        if (!pages.length) throw new Error("no pages rendered");
        rasterisedPages = pages.length;
        content = [
          { type: "text", text: `${prompt(params.controlName, params.aiRule)}\nThis document is supplied as one image per page (${pages.length} page(s)); read all of them.` },
          ...pages.map((p) => ({ type: "image_url", image_url: { url: `data:image/jpeg;base64,${p.jpeg.toString("base64")}` } })),
        ];
      } catch (err) {
        console.error("[ocr] pdf rasterise failed, falling back to remote parser:", err);
        extracted = null;
      }
    }

    if (!content.length) {
      // Last resort: OpenRouter's own parser (text-layer PDFs only on the
      // free engine).
      content = [
        { type: "text", text: prompt(params.controlName, params.aiRule) },
        { type: "file", file: { filename: params.filename, file_data: `data:application/pdf;base64,${params.buffer.toString("base64")}` } },
      ];
      plugins = [{ id: "file-parser", pdf: { engine: process.env.OPENROUTER_PDF_ENGINE || "pdf-text" } }];
    }
  } else {
    // image first, then instructions — matches what worked in live probing
    content = [
      { type: "image_url", image_url: { url: `data:${params.mime};base64,${params.buffer.toString("base64")}` } },
      { type: "text", text: prompt(params.controlName, params.aiRule) },
    ];
  }

  const failures: string[] = [];
  const deadline = Date.now() + OVERALL_BUDGET_MS;
  if (plugins && !provider.openRouterExtras) {
    throw new OcrError("This PDF has no readable text and could not be turned into images. Upload a photo or a text PDF instead.", 422);
  }
  for (const model of models(provider)) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      if (Date.now() > deadline) {
        console.error("[ocr] budget exhausted:", failures);
        throw new OcrError(
          "The AI readers were all busy or too slow for this document. Nothing was saved — press Retry.",
          503
        );
      }
      const r = await callModel(model, content, plugins, provider);
      if (r.ok) {
        let raw: Record<string, unknown>;
        try {
          raw = parseJsonLoose(r.text);
        } catch {
          failures.push(`${model}: unreadable reply`);
          break; // don't retry the same model on a parse failure — try the next one
        }
        const result = str(raw.result)?.toLowerCase();
        return {
          documentType: str(raw.documentType),
          subjectName: str(raw.subjectName),
          performedAt: date(raw.performedAt),
          issuedAt: date(raw.issuedAt),
          expiresAt: date(raw.expiresAt),
          result: result === "pass" || result === "fail" || result === "pending" ? result : null,
          referenceNumber: str(raw.referenceNumber),
          confidence: confidence(raw.confidence),
          notes: str(raw.notes),
          rule: params.aiRule ? parseRule(raw.rule) : undefined,
          model,
          rasterisedPages,
        };
      }
      failures.push(`${model}: ${r.message}`);
      if (r.status === 402) throw new OcrError(`${provider.name} account has no credits for this model — add credits or change the model list`, 502);
      if (!r.retryable) break;
      if (attempt === 1) await new Promise((res) => setTimeout(res, 1500));
    }
  }
  console.error("[ocr] all models failed:", failures);
  throw new OcrError("The AI document reader is busy right now — please try again in a minute. Nothing was saved.", 503);
}

/* ------------------------------ matching -------------------------------- */

/** Latin letters that do NOT decompose to ASCII + combining mark under NFD
 *  (Polish ł, Nordic ø/å-ligatures, German ß …), so scanners that drop the
 *  diacritic still line up with the roster spelling. */
const TRANSLIT: Record<string, string> = {
  ł: "l", ø: "o", đ: "d", ð: "d", þ: "th", ß: "ss", æ: "ae", œ: "oe", ħ: "h", ı: "i", ŧ: "t",
};

function nameTokens(s: string): string[] {
  return s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[łøđðþßæœħıŧ]/g, (c) => TRANSLIT[c] ?? c)
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

/** True when the name printed on the document plausibly is this employee:
 *  every token of the shorter name appears in the longer one (handles
 *  "CARMONA CARDENAS, JUAN CARLOS", missing middle names, initials dropped). */
export function nameMatches(expected: string, found: string): boolean {
  const a = nameTokens(expected);
  const b = nameTokens(found);
  if (!a.length || !b.length) return false;
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  const longerSet = new Set(longer);
  const hits = shorter.filter((t) => longerSet.has(t)).length;
  return hits === shorter.length || (hits >= 2 && hits / shorter.length >= 0.6);
}

function bigrams(s: string): Set<string> {
  const t = s.replace(/\s+/g, "");
  const out = new Set<string>();
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2));
  return out;
}

/** Sørensen–Dice on character bigrams — cheap typo tolerance ("Cardenaz" ≈ "Cardenas"). */
function dice(a: string, b: string): number {
  const A = bigrams(a), B = bigrams(b);
  if (!A.size || !B.size) return 0;
  let hit = 0;
  for (const g of A) if (B.has(g)) hit++;
  return (2 * hit) / (A.size + B.size);
}

/** 0..1 similarity between a name read off a document and a roster name.
 *  Token-based (order-free, handles "SURNAME, Given" and dropped middle
 *  names) with fuzzy token hits for OCR typos, blended with whole-string
 *  bigram similarity so "Demo Driver One" vs "Demo Driver Two" don't tie. */
export function nameSimilarity(a: string, b: string): number {
  const ta = nameTokens(a), tb = nameTokens(b);
  if (!ta.length || !tb.length) return 0;
  const [shorter, longer] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  let hits = 0;
  for (const t of shorter) {
    if (longer.includes(t)) { hits++; continue; }
    if (t.length >= 4 && longer.some((u) => u.length >= 4 && dice(t, u) >= 0.75)) hits += 0.85;
  }
  const tokenScore = hits / shorter.length;
  const whole = dice(ta.join(" "), tb.join(" "));
  return Math.min(1, 0.75 * tokenScore + 0.25 * whole);
}

export interface EmployeeCandidate { id: string; name: string; score: number }
export interface EmployeeMatch {
  status: "matched" | "ambiguous" | "none";
  best?: EmployeeCandidate;
  candidates: EmployeeCandidate[];
}

/** Picks the roster member a document belongs to. "matched" needs a clear
 *  winner; two close candidates → "ambiguous" so a human chooses. */
export function matchEmployee(
  subjectName: string | null,
  employees: { id: string; name: string }[]
): EmployeeMatch {
  if (!subjectName) return { status: "none", candidates: [] };
  const scored = employees
    .map((e) => ({ id: e.id, name: e.name, score: Math.round(nameSimilarity(subjectName, e.name) * 100) / 100 }))
    .sort((a, b) => b.score - a.score);
  const candidates = scored.filter((c) => c.score >= 0.45).slice(0, 3);
  const [best, second] = scored;
  if (!best || best.score < 0.6) return { status: "none", candidates };
  if (second && second.score >= 0.6 && best.score - second.score < 0.15) return { status: "ambiguous", best, candidates };
  return { status: "matched", best, candidates };
}

const NOISE = new Set(["the", "and", "for", "of", "report", "certificate", "check", "document"]);

/** True when the document type the model saw shares a meaningful word with
 *  the control it was uploaded against (e.g. "Background Check" ↔ "Background
 *  Verification (BGV)"). Deliberately loose: it only raises a review flag. */
export function documentTypeMatches(controlName: string, documentType: string): boolean {
  const control = nameTokens(controlName).filter((t) => t.length >= 3 && !NOISE.has(t));
  const doc = new Set(nameTokens(documentType));
  if (!control.length) return true;
  return control.some((t) => doc.has(t));
}
