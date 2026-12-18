"use client";

import { useState } from "react";
import Papa from "papaparse";
import { toast } from "sonner";
import { Upload, Download, Loader2, AlertTriangle, CheckCircle2 } from "lucide-react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { downloadCsv } from "@/lib/csv";

export interface ImportResult {
  created?: number;
  updated?: number;
  imported?: number;
  errors: { row: number; message: string }[];
}

/** Generic CSV import flow: download template → pick file → preview parsed
 *  rows → submit to a bulk endpoint → show a created/updated/skipped summary.
 *  Parsing is client-side (papaparse handles quoting/escaping correctly);
 *  all real validation happens server-side and comes back in `errors`. */
export function CsvImportDialog({
  triggerLabel = "Import CSV",
  title,
  description,
  templateHeaders,
  templateSample,
  normalizeRow,
  onSubmit,
  onSuccess,
  extra,
  disabled,
}: {
  triggerLabel?: string;
  title: string;
  description: string;
  templateHeaders: string[];
  templateSample: Record<string, string>;
  normalizeRow: (raw: Record<string, string>) => Record<string, string>;
  onSubmit: (rows: Record<string, string>[]) => Promise<ImportResult>;
  onSuccess?: () => void;
  extra?: React.ReactNode;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [fileName, setFileName] = useState("");
  const [parseErrors, setParseErrors] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);

  function reset() {
    setRows([]);
    setFileName("");
    setParseErrors([]);
    setResult(null);
  }

  function onFile(file: File) {
    setFileName(file.name);
    setResult(null);
    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (h) => h.trim().toLowerCase(),
      complete: (res) => {
        const normalized = res.data.map((r) => normalizeRow(r));
        setRows(normalized);
        setParseErrors(res.errors.slice(0, 5).map((e) => `Row ${e.row ?? "?"}: ${e.message}`));
      },
      error: (err) => setParseErrors([err.message]),
    });
  }

  async function submit() {
    setSubmitting(true);
    try {
      const res = await onSubmit(rows);
      setResult(res);
      const total = (res.created ?? 0) + (res.updated ?? 0) + (res.imported ?? 0);
      if (total > 0) {
        toast.success(`Imported ${total} row${total === 1 ? "" : "s"}${res.errors.length ? `, ${res.errors.length} skipped` : ""}`);
        onSuccess?.();
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Import failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) reset(); }}>
      <DialogTrigger asChild>
        <Button variant="outline" disabled={disabled}>
          <Upload className="size-4" /> <span className="hidden sm:inline">{triggerLabel}</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <Button
            type="button" variant="ghost" size="sm"
            onClick={() => downloadCsv("template.csv", [templateSample])}
          >
            <Download className="size-3.5" /> Download CSV template
          </Button>

          {extra}

          <div>
            <input
              type="file" accept=".csv,text/csv"
              onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])}
              className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-primary file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-primary-foreground hover:file:bg-primary/90"
            />
            {templateHeaders.length ? (
              <p className="mt-1.5 text-[11px] text-muted-foreground">
                Expected columns: {templateHeaders.join(", ")}
              </p>
            ) : null}
          </div>

          {parseErrors.length > 0 ? (
            <div className="rounded-md border border-destructive/30 bg-destructive/5 p-2.5 text-xs text-destructive">
              {parseErrors.map((e, i) => <div key={i}>{e}</div>)}
            </div>
          ) : null}

          {rows.length > 0 && !result ? (
            <Card className="overflow-hidden py-0">
              <div className="border-b bg-muted/40 px-3 py-1.5 text-xs font-semibold">
                {fileName} — {rows.length} row{rows.length === 1 ? "" : "s"} parsed
              </div>
              <div className="max-h-56 overflow-auto">
                <table className="w-full text-[11px]">
                  <thead>
                    <tr className="border-b bg-muted/20">
                      {Object.keys(rows[0]!).map((k) => (
                        <th key={k} className="px-2 py-1 text-left font-semibold">{k}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.slice(0, 8).map((r, i) => (
                      <tr key={i} className="border-b last:border-0">
                        {Object.values(r).map((v, j) => (
                          <td key={j} className="truncate px-2 py-1">{v || "—"}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {rows.length > 8 ? (
                <div className="border-t px-3 py-1 text-[11px] text-muted-foreground">
                  + {rows.length - 8} more row{rows.length - 8 === 1 ? "" : "s"}
                </div>
              ) : null}
            </Card>
          ) : null}

          {result ? (
            <div className="space-y-2">
              <div className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 p-2.5 text-sm text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
                <CheckCircle2 className="size-4 shrink-0" />
                {result.created !== undefined ? <span>{result.created} created</span> : null}
                {result.updated !== undefined ? <span>{result.created !== undefined ? " · " : ""}{result.updated} updated</span> : null}
                {result.imported !== undefined ? <span>{result.imported} imported</span> : null}
              </div>
              {result.errors.length > 0 ? (
                <div className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
                  <div className="mb-1 flex items-center gap-1.5 font-semibold">
                    <AlertTriangle className="size-3.5" /> {result.errors.length} row(s) skipped
                  </div>
                  <ul className="max-h-32 list-disc space-y-0.5 overflow-y-auto pl-4">
                    {result.errors.map((e, i) => <li key={i}>Row {e.row}: {e.message}</li>)}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>
            {result ? "Close" : "Cancel"}
          </Button>
          {!result ? (
            <Button type="button" disabled={!rows.length || submitting} className="press-scale" onClick={submit}>
              {submitting ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
              Import {rows.length || ""} row{rows.length === 1 ? "" : "s"}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
