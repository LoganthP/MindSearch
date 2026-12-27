import { Download, FolderOpen, Save } from "lucide-react";
import { useEffect, useState } from "react";
import { Dialog } from "@/components/ui";
import { problem, toast } from "@/lib/store";

export type ExportFormat = "md" | "txt" | "json" | "jsonl" | "csv" | "xlsx" | "pdf" | "docx" | "png" | "svg";
export type ExportKind = "conversation" | "index_files" | "rows" | "text" | "binary_base64";

export interface ExportFormatOption {
  id: ExportFormat;
  label: string;
  description: string;
  filterName: string;
}

export const FORMAT_META: Record<ExportFormat, ExportFormatOption> = {
  md: { id: "md", label: "Markdown (.md)", description: "Formatted headings, lists, and citations", filterName: "Markdown document" },
  txt: { id: "txt", label: "Plain text (.txt)", description: "Universal unformatted text", filterName: "Text file" },
  pdf: { id: "pdf", label: "PDF (.pdf)", description: "Printable paginated document", filterName: "PDF document" },
  docx: { id: "docx", label: "Word (.docx)", description: "Editable Microsoft Word document", filterName: "Word document" },
  csv: { id: "csv", label: "CSV (.csv)", description: "Spreadsheet-compatible comma-separated values", filterName: "CSV spreadsheet" },
  xlsx: { id: "xlsx", label: "Excel (.xlsx)", description: "Native Excel workbook", filterName: "Excel workbook" },
  json: { id: "json", label: "JSON (.json)", description: "Structured machine-readable data", filterName: "JSON file" },
  jsonl: { id: "jsonl", label: "JSON Lines (.jsonl)", description: "One JSON record per line", filterName: "JSON Lines file" },
  png: { id: "png", label: "PNG Image (.png)", description: "High-resolution raster snapshot", filterName: "PNG image" },
  svg: { id: "svg", label: "SVG Vector (.svg)", description: "Scalable vector graphic", filterName: "SVG graphic" },
};

const LAST_DIR_KEY = "ms-last-export-dir";

export interface ExportRequest {
  title: string;
  defaultName: string;
  kind: ExportKind;
  formats: ExportFormat[];
  params?: Record<string, unknown>;
  /** Optional lazy builder used for snapshots (PNG/SVG) or client-side data. */
  buildParams?: (fmt: ExportFormat) => Promise<Record<string, unknown>> | Record<string, unknown>;
}

function sanitizeBase(name: string): string {
  return name.replace(/[<>:"/\\|?*\x00-\x1f]+/g, "_").replace(/^[.\s]+|[.\s]+$/g, "").slice(0, 120) || "mindsearch-export";
}

function ensureExt(name: string, ext: ExportFormat): string {
  const clean = sanitizeBase(name.replace(/\.(md|txt|json|jsonl|csv|xlsx|pdf|docx|png|svg)$/i, ""));
  return `${clean}.${ext}`;
}

function dirOf(fullPath: string): string {
  const idx = Math.max(fullPath.lastIndexOf("\\"), fullPath.lastIndexOf("/"));
  return idx > 0 ? fullPath.slice(0, idx) : "";
}

export function ExportDialog({ request, onClose }: { request: ExportRequest | null; onClose: () => void }) {
  const [fmt, setFmt] = useState<ExportFormat>("md");
  const [filename, setFilename] = useState("mindsearch-export");
  const [busy, setBusy] = useState(false);
  const [rememberDir, setRememberDir] = useState(true);
  const native = typeof window !== "undefined" ? (window as any).__TAURI__?.core : null;

  useEffect(() => {
    if (!request) return;
    const first = request.formats[0] ?? "md";
    setFmt(first);
    setFilename(sanitizeBase(request.defaultName));
  }, [request]);

  if (!request) return null;

  const fullFilename = ensureExt(filename, fmt);
  const meta = FORMAT_META[fmt];

  async function runExport() {
    if (!request) return;
    setBusy(true);
    try {
      const resolvedParams = request.buildParams ? await request.buildParams(fmt) : (request.params ?? {});
      if (native) {
        let defaultDir: string | undefined;
        try {
          defaultDir = localStorage.getItem(LAST_DIR_KEY) || undefined;
        } catch {
          defaultDir = undefined;
        }
        const chosen = await native.invoke("save_file", {
          defaultName: fullFilename,
          filterName: meta.filterName,
          extensions: [fmt],
          defaultDir: defaultDir ?? null,
        }) as string | null;
        if (!chosen) {
          // User cancelled native Save As dialog — create no file and keep no error.
          setBusy(false);
          return;
        }
        const res = await fetch("/api/export/save", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-MindSearch": "1" },
          body: JSON.stringify({
            kind: request.kind,
            format: fmt,
            params: resolvedParams,
            path: chosen,
            overwrite: true,
            filename: fullFilename,
          }),
        });
        if (!res.ok) {
          const msg = await res.json().catch(() => ({ detail: `Export failed (${res.status})` }));
          throw new Error(msg.detail || `Export failed (${res.status})`);
        }
        const saved = await res.json();
        const savedPath = String(saved.path || chosen);
        if (rememberDir) {
          try {
            const parent = dirOf(savedPath);
            if (parent) localStorage.setItem(LAST_DIR_KEY, parent);
          } catch {
            // ignore storage failure
          }
        }
        toast(`Saved ${savedPath}`);
        onClose();
        return;
      }

      // Web/browser fallback (uses POST /api/export/download with Content-Disposition)
      const res = await fetch("/api/export/download", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-MindSearch": "1" },
        body: JSON.stringify({
          kind: request.kind,
          format: fmt,
          params: resolvedParams,
          filename: fullFilename,
        }),
      });
      if (!res.ok) {
        const msg = await res.json().catch(() => ({ detail: `Export failed (${res.status})` }));
        throw new Error(msg.detail || `Export failed (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fullFilename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast(`Exported ${fullFilename}`);
      onClose();
    } catch (e) {
      problem(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={!!request}
      onClose={busy ? () => {} : onClose}
      title={request.title}
      width={460}
      footer={
        <>
          <button className="btn" disabled={busy} onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy || !filename.trim()} onClick={() => void runExport()}>
            {native ? <FolderOpen size={14} /> : <Download size={14} />}
            {busy ? "Preparing..." : native ? "Choose destination..." : `Download .${fmt}`}
          </button>
        </>
      }
    >
      <div className="space-y-4 text-[13px]">
        <label className="block">
          <span className="font-medium">File name</span>
          <div className="mt-1 flex items-center gap-2">
            <input
              data-autofocus
              className="field flex-1"
              value={filename}
              onChange={(e) => setFilename(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && filename.trim() && !busy) void runExport(); }}
              aria-label="Export file name"
            />
            <span className="chip font-mono text-xs">.{fmt}</span>
          </div>
          <span className="faint mt-1 block text-xs">Will save as <span className="font-mono text-ink-2">{fullFilename}</span></span>
        </label>

        <fieldset>
          <legend className="mb-1.5 font-medium">Format</legend>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {request.formats.map((f) => {
              const info = FORMAT_META[f];
              const on = fmt === f;
              return (
                <button
                  key={f}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setFmt(f)}
                  className={`rounded-lg border px-2.5 py-2 text-left transition-colors ${on ? "border-cyan bg-cyan-soft/70 text-ink" : "border-line bg-surface hover:border-line-strong text-ink-2"}`}
                >
                  <div className="flex items-center gap-1.5 font-medium text-[12.5px] text-ink">
                    <Save size={12} className={on ? "text-cyan" : "text-ink-3"} />
                    {info.label}
                  </div>
                  <p className="faint mt-0.5 text-[11px] leading-snug">{info.description}</p>
                </button>
              );
            })}
          </div>
        </fieldset>

        {native && (
          <label className="flex items-center gap-2 text-xs text-ink-2">
            <input type="checkbox" checked={rememberDir} onChange={(e) => setRememberDir(e.target.checked)} />
            Remember the chosen destination folder for next time
          </label>
        )}
        <p className="faint text-xs">
          {native
            ? "MindSearch opens your operating system Save As dialog so you choose the exact folder, filename, and overwrite confirmation."
            : "Running in a browser preview — click Download to save through your browser."}
        </p>
      </div>
    </Dialog>
  );
}
