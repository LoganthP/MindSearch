import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BrainCircuit, Check, Copy, ExternalLink, FolderSync, Gauge, Globe, HardDrive, Info, Monitor, Moon, Palette, RefreshCw, RotateCcw, Search as SearchIcon, ShieldCheck, SlidersHorizontal, Sun, Trash2, Wrench, type LucideIcon } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ModelProgress, useModels } from "@/components/Setup";
import { useFileActions } from "@/components/actions";
import { FirstLaunchTour } from "@/components/FirstLaunchTour";
import { Logo } from "@/components/Shell";
import { Backups } from "@/components/IndexCare";
import { LANGUAGE_CODES, languageName, REGION_CODES, regionName } from "@/components/Web";
import { useWebStatus, type Scope, type WebProvider } from "@/lib/web";
import { Confirm, EASE, Failed, Rows, Segmented, Switch } from "@/components/ui";
import { api } from "@/lib/api";
import { bytes, count, duration } from "@/lib/format";
import { useApp, useCrumb, useGet, useStats } from "@/lib/hooks";
import { problem, toast, useUI } from "@/lib/store";
import type { FileCard, LlmStatus, Settings } from "@/lib/types";

const SECTIONS: [string, string, LucideIcon, string][] = [["general", "General", SlidersHorizontal, "time zone library shortcuts"], ["appearance", "Appearance", Palette, "theme dark light density compact motion animation graph 3d"], ["search", "Search", SearchIcon, "results second reading similarity history"], ["web", "Web search", Globe, "internet searxng brave tavily key provider safe language region suggestions icons"], ["models", "AI models", BrainCircuit, "meaning picture ollama language model assistant download"], ["indexing", "Indexing", FolderSync, "ocr languages limits zip exclude folders types watch"], ["storage", "Storage", HardDrive, "disk thumbnails database vectors data folder"], ["privacy", "Privacy", ShieldCheck, "delete history activity hidden conversations"], ["performance", "Performance", Gauge, "cores memory speed workers"], ["advanced", "Advanced", Wrench, "archives links reset defaults diagnostics rebuild"], ["about", "About", Info, "version file types"]];

export /** Tesseract's codes, in words. */
const CODES: Record<string, string> = { chi_sim: "Chinese (simplified)", chi_tra: "Chinese (traditional)", jpn_vert: "Japanese (vertical)", eng: "English", hin: "Hindi", tam: "Tamil", tel: "Telugu", kan: "Kannada" };
function language(code: string): string {
  try { return CODES[code] ?? new Intl.DisplayNames(["en"], { type: "language" }).of(code.split("_")[0]!) ?? code; } catch { return code; }
}

import { useSaveSettings as useSave } from "@/lib/hooks";

export default function SettingsPage() {
  const { section: raw = "general" } = useParams();
  const section = raw === "assistant" ? "models" : raw; // the assistant moved in with the models
  const go = useNavigate();
  const q = useQuery({ queryKey: ["settings"], queryFn: () => api.get<Settings>("/settings"), staleTime: Infinity });
  const s = q.data;
  const cur = SECTIONS.find(([k]) => k === section) ?? SECTIONS[0];
  const [find, setFind] = useState("");
  useCrumb(cur[1]);
  useEffect(() => { if (raw === "assistant" && s) setTimeout(() => document.getElementById("assistant")?.scrollIntoView({ block: "start" }), 350); }, [raw, !!s]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!s) return <div className="page">{q.error ? <Failed error={q.error} retry={q.refetch} /> : <Rows />}</div>;
  const list = SECTIONS.filter(([k, l, , w]) => `${k} ${l} ${w}`.toLowerCase().includes(find.trim().toLowerCase()));
  const body = { general: <General s={s} />, appearance: <Appearance s={s} />, search: <SearchSettings s={s} />, web: <WebSettings s={s} />, models: <><Models s={s} /><div id="assistant" className="scroll-mt-3"><AssistantSettings s={s} /></div></>, indexing: <Indexing s={s} />, storage: <Storage />, privacy: <Privacy s={s} />, performance: <Performance s={s} />, advanced: <Advanced s={s} />, about: <About /> }[cur[0]];
  return (
    <div className="page grid gap-2.5 md:grid-cols-[208px_minmax(0,1fr)]">
      <nav aria-label="Settings" className="panel sticky top-0 self-start p-1.5 max-md:static max-md:flex max-md:gap-0.5 max-md:overflow-x-auto"><input className="field mb-1.5 w-full max-md:hidden" aria-label="Find a setting" placeholder="Find a setting" value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && list[0]) { go(`/settings/${list[0][0]}`); setFind(""); } }} />{list.map(([k, l, I]) => <button key={k} aria-current={cur[0] === k ? "page" : undefined} onClick={() => go(`/settings/${k}`)} className={`relative flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left font-medium whitespace-nowrap max-md:w-auto ${cur[0] === k ? "text-ink" : "text-ink-2 hover:bg-ink/5 hover:text-ink"}`}>{cur[0] === k && <motion.span layoutId="set" className="absolute inset-0 rounded-lg bg-blue-soft" transition={{ duration: 0.2, ease: EASE }} />}<I size={15} className={`relative ${cur[0] === k ? "text-blue" : ""}`} /><span className="relative">{l}</span></button>)}{!list.length && <p className="faint px-2.5 py-1 text-xs">No setting with that name</p>}</nav>
      <motion.div key={cur[0]} initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18, ease: EASE }} className="flex min-w-0 max-w-[980px] flex-col gap-2.5 pb-6">{body}</motion.div>
    </div>
  );
}

const Block = ({ title, children, note }: { title: string; children: ReactNode; note?: ReactNode }) => <section className="panel overflow-hidden"><header className="px-3.5 pt-2.5 pb-2"><h2 className="text-[14.5px] font-semibold">{title}</h2>{note && <p className="muted text-[12.5px]">{note}</p>}</header><div>{children}</div></section>;
const Row = ({ label, note, children }: { label: string; note?: ReactNode; children: ReactNode }) => <div className="flex items-center justify-between gap-6 border-t border-line/70 px-3.5 py-2 max-sm:flex-wrap max-sm:gap-2"><div className="min-w-0"><div className="font-medium">{label}</div>{note && <div className="muted text-[12.5px]">{note}</div>}</div><div className="shrink-0 max-sm:max-w-full max-sm:shrink">{children}</div></div>;
function Num({ k, s, min, max, unit }: { k: string; s: Settings; min: number; max: number; unit?: string }) {
  const save = useSave();
  const [v, set] = useState(String(s[k]));
  useEffect(() => set(String(s[k])), [s, k]);
  const commit = async () => { const n = Math.round(Number(v)); if (!Number.isFinite(n) || n === s[k]) return set(String(s[k])); if (!(await save({ [k]: n }))) set(String(s[k])); };
  return <span className="flex items-center gap-2"><input type="number" aria-label={k} min={min} max={max} className="field tnum w-24 text-right" value={v} onChange={(e) => set(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} />{unit && <span className="faint w-10 text-xs">{unit}</span>}</span>;
}
function Tick({ k, s, label, note }: { k: string; s: Settings; label: string; note?: ReactNode }) { const save = useSave(); return <Row label={label} note={note}><Switch on={!!s[k]} label={label} onChange={(v) => save({ [k]: v })} /></Row>; }
function Lines({ k, s, placeholder }: { k: string; s: Settings; placeholder: string }) {
  const save = useSave();
  const [v, set] = useState((s[k] as string[]).join("\n"));
  useEffect(() => set((s[k] as string[]).join("\n")), [s, k]);
  const list = v.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);
  const dirty = list.join() !== (s[k] as string[]).join();
  return <div className="border-t border-line/70 px-3.5 py-2.5"><textarea className="field !h-24 w-full py-2 font-mono !text-xs" aria-label={k} placeholder={placeholder} value={v} onChange={(e) => set(e.target.value)} />{dirty && <button className="btn mt-2" onClick={async () => { if (await save({ [k]: list })) toast("Saved. Folders are being checked again."); }}>Save list</button>}</div>;
}

function General({ s }: { s: Settings }) {
  const save = useSave();
  const go = useNavigate();
  const stats = useStats();
  const setShortcuts = useUI((x) => x.setShortcuts);
  const zones = (Intl as any).supportedValuesOf?.("timeZone") as string[] | undefined;
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (
    <><Block title="Library"><Row label="Folders" note={stats ? `${count(stats.folders, "folder")}, ${count(stats.status.indexed ?? 0, "file")} searchable` : undefined}><button className="btn" onClick={() => go("/indexing")}>Manage folders</button></Row></Block>
      <Block title="Dates"><Row label="Time zone" note={s.timezone !== here ? <>Used for “last week” and for the timeline. <button className="link" onClick={() => save({ timezone: here })}>Use {here}</button></> : "Used for “last week” and for the timeline."}><select className="field w-56" aria-label="Time zone" value={s.timezone} onChange={(e) => save({ timezone: e.target.value })}>{[...new Set([s.timezone, here, "UTC", ...(zones ?? [])])].map((z) => <option key={z}>{z}</option>)}</select></Row></Block>
      <Block title="Keyboard"><Row label="Shortcuts" note="Press ? on any page to see them all."><button className="btn" onClick={() => setShortcuts(true)}>Show shortcuts</button></Row></Block></>
  );
}

function Appearance({ s }: { s: Settings }) {
  const save = useSave();
  const tiles = [["system", "System", Monitor], ["light", "Light", Sun], ["dark", "Dark", Moon]] as const;
  const Mini = ({ dark }: { dark: boolean }) => <span className="flex h-full flex-1 gap-1 p-1.5" style={{ background: dark ? "#090d17" : "#e9edf5" }}><span className="w-3 rounded-[3px]" style={{ background: dark ? "#141c2d" : "#fff" }} /><span className="flex flex-1 flex-col gap-1"><span className="h-2.5 rounded-[3px]" style={{ background: dark ? "#192234" : "#fff" }} /><span className="flex flex-1 gap-1"><span className="flex-[2] rounded-[3px]" style={{ background: dark ? "#141c2d" : "#fff" }} /><span className="flex-1 rounded-[3px]" style={{ background: dark ? "#14264d" : "#dce6fd" }} /></span></span></span>;
  return (
    <><Block title="Theme"><div role="radiogroup" aria-label="Theme" className="grid grid-cols-3 gap-2.5 border-t border-line/70 p-3.5">{tiles.map(([k, l, I]) => <button key={k} role="radio" aria-checked={s.theme === k} onClick={() => save({ theme: k })} className={`overflow-hidden rounded-xl border text-left transition-colors ${s.theme === k ? "border-blue ring-2 ring-blue/30" : "border-line hover:border-line-strong"}`}><span className="flex h-[74px]">{k !== "dark" && <Mini dark={false} />}{k !== "light" && <Mini dark />}</span><span className="flex items-center gap-2 border-t border-line px-2.5 py-1.5 font-medium"><I size={14} />{l}{s.theme === k && <Check size={14} className="ml-auto text-blue" />}</span></button>)}</div></Block>
      <Block title="Layout and movement"><Row label="Spacing" note="Compact shows more at once."><Segmented label="Spacing" value={s.density ?? "compact"} onChange={(density) => save({ density })} options={[{ value: "compact", label: "Compact" }, { value: "comfortable", label: "Comfortable" }]} /></Row><Row label="Animation" note="Reduced leaves out movement, also where the system does not ask for it."><Segmented label="Animation" value={s.motion ?? "system"} onChange={(motion) => save({ motion })} options={[{ value: "system", label: "Like the system" }, { value: "reduced", label: "Reduced" }]} /></Row></Block>
      <Block title="Knowledge graph"><Row label="Opens in" note="You can switch on the page at any time."><Segmented label="Graph opens in" value={s.graph_mode ?? "3d"} onChange={(graph_mode) => save({ graph_mode })} options={[{ value: "3d", label: "3D" }, { value: "2d", label: "2D" }]} /></Row></Block></>
  );
}

function SearchSettings({ s }: { s: Settings }) {
  const save = useSave();
  const [v, set] = useState(s.graph_similarity as number);
  useEffect(() => set(s.graph_similarity as number), [s.graph_similarity]);
  return (
    <><Block title="Results"><Tick k="rerank_enabled" s={s} label="Second reading" note="Another small model re-reads the best passages to put the most relevant first. Adds a few hundredths of a second." /><Row label="Most results to show"><Num k="results_limit" s={s} min={20} max={1000} /></Row><Tick k="save_search_history" s={s} label="Remember searches" note="Used for suggestions, the visual history and the timeline." /></Block>
      <Block title="Relationships between files"><Row label="Link files that are at least this similar" note={v ? `Files need a similarity of ${v.toFixed(2)} or more. The links are worked out again after a change.` : "Automatic: the value measured to work best for the model in use."}><span className="flex items-center gap-2"><input type="range" aria-label="Least similarity for a link" min={0} max={0.95} step={0.05} value={v} onChange={(e) => set(Number(e.target.value))} onPointerUp={() => v !== s.graph_similarity && save({ graph_similarity: v })} onKeyUp={() => v !== s.graph_similarity && save({ graph_similarity: v })} className="w-40 accent-(--blue)" /><span className="tnum w-16 text-right text-xs">{v ? v.toFixed(2) : "Automatic"}</span></span></Row></Block></>
  );
}

function Indexing({ s }: { s: Settings }) {
  const app = useApp();
  const save = useSave();
  const langs = s.ocr_languages.split("+") as string[];
  return (
    <><Block title="Text in images and scans" note={app?.ocr.available ? undefined : "Tesseract is not installed, so text in images cannot be read. The Docker version includes it."}><Tick k="ocr_enabled" s={s} label="Read text in images" note="Screenshots, photos of documents and scanned PDF pages." />
      {app?.ocr.available && <Row label="Languages" note="Choose only those you need; each one makes reading slower."><span className="flex max-w-[300px] flex-wrap justify-end gap-1.5">{app.ocr.languages.map((l) => <button key={l} className="chip" aria-pressed={langs.includes(l)} onClick={() => { const n = langs.includes(l) ? langs.filter((x) => x !== l) : [...langs, l]; if (n.length) save({ ocr_languages: n.join("+") }); }}>{language(l)}</button>)}</span></Row>}<Row label="Scanned pages per PDF" note="Pages beyond this are listed as not read."><Num k="ocr_max_pages" s={s} min={0} max={1000} /></Row></Block>
      <Block title="Limits"><Row label="Largest file"><Num k="max_file_mb" s={s} min={1} max={2048} unit="MB" /></Row><Row label="Largest image"><Num k="max_image_megapixels" s={s} min={1} max={400} unit="MP" /></Row></Block>
      <Block title="What to include"><Tick k="index_archives" s={s} label="Look inside ZIP files" note="Contents are read in memory with strict size limits. Nothing is unpacked or run." /><Tick k="index_hidden" s={s} label="Hidden and system files" /></Block>
      <div className="grid gap-2.5 md:grid-cols-2"><Block title="Folders to leave out everywhere"><Lines k="excluded_dirs" s={s} placeholder="node_modules" /></Block><Block title="File types to leave out"><Lines k="excluded_extensions" s={s} placeholder=".log" /></Block></div>
      <Block title="Keeping up to date"><Tick k="watch_enabled" s={s} label="Notice changes as they happen" /><Row label="Also check every" note="Catches changes on drives and Docker mounts that do not report them."><Num k="rescan_seconds" s={s} min={15} max={86400} unit="sec" /></Row></Block></>
  );
}

function WebSettings({ s }: { s: Settings }) {
  const save = useSave();
  const qc = useQueryClient();
  const st = useWebStatus();
  const [busy, setBusy] = useState(false);
  const check = async () => { setBusy(true); try { qc.setQueryData(["web-status"], await api.get("/web/status?fresh=true")); } catch (e) { problem(e); } finally { setBusy(false); } };
  const put = async (p: Partial<Settings>) => { if (await save(p)) check(); };
  return (
    <><div className="rounded-xl border border-out/30 bg-out-soft/50 px-3.5 py-3"><p className="font-medium">A web search sends the words you type to a search service.</p><p className="muted mt-1">Your files, their names and what is in them are never part of it. Pages you read here are fetched by MindSearch without scripts, cookies or a sign-in.</p></div>
      <Block title="Searching the web"><Tick k="web_enabled" s={s} label="Allow web search" note="Off means that MindSearch never contacts a search service or a website." />
        <Row label="Search in by default" note="You can choose on the search page each time."><Segmented<Scope> label="Search in by default" value={(s.search_scope as Scope) ?? "local"} onChange={(search_scope) => save({ search_scope })} options={[{ value: "local", label: "My files" }, { value: "web", label: "The web" }, { value: "both", label: "Both" }]} /></Row>
        <Row label="Safe search"><Segmented label="Safe search" value={String(s.web_safe)} onChange={(v) => save({ web_safe: Number(v) })} options={[{ value: "0", label: "Off" }, { value: "1", label: "Moderate" }, { value: "2", label: "Strict" }]} /></Row>
        <Row label="Language"><select className="field w-48" aria-label="Language of web results" value={s.web_language} onChange={(e) => save({ web_language: e.target.value })}><option value="">Any language</option>{LANGUAGE_CODES.map((c) => <option key={c} value={c}>{languageName(c)}</option>)}</select></Row>
        <Row label="Region"><select className="field w-48" aria-label="Region of web results" value={s.web_region} onChange={(e) => save({ web_region: e.target.value })}><option value="">Any region</option>{REGION_CODES.map((c) => <option key={c} value={c}>{regionName(c)}</option>)}</select></Row></Block>
      <section className="panel overflow-hidden"><header className="flex items-start gap-3 px-3.5 pt-2.5 pb-2"><div className="flex-1"><h2 className="text-[14.5px] font-semibold">Search services</h2><p className="muted text-[12.5px]">Automatic search uses the first available service for your category. A preferred service goes first. Others can take over if it fails.</p></div><button className="btn" disabled={busy} onClick={check}><RefreshCw size={14} className={busy ? "animate-spin" : ""} />Check again</button></header>
        <Row label="Automatic best available" note={st ? "Active service / "+(st.providers.find(p=>p.id===st.using)?.name ?? "None available") : undefined}>{s.web_provider === "auto" ? <Check size={16} className="text-good" /> : <button className="btn" onClick={() => put({ web_provider: "auto" })}>Use automatic</button>}</Row>
        {!st ? <div className="p-3.5"><Rows n={3} /></div> : st.providers.map((p) => {
          const order = st.providers.map((x) => x.id);
          const disabled = (s.web_disabled ?? []) as string[];
          const off = disabled.includes(p.id);
          const activeLimits = Object.entries(p.limits).filter(([, until]) => until > Date.now() / 1000);
          const catLabels = p.categories.map((c) => c[0].toUpperCase() + c.slice(1));
          const card = <div className="pb-3">
            <Provider p={p} s={s} put={put} check={check} />
            <div className="px-3.5 flex items-center flex-wrap gap-2 text-xs">
              <button className="btn !h-7 !px-2.5" onClick={() => put({ web_disabled: off ? disabled.filter((x) => x !== p.id) : [...disabled, p.id] })}>{off ? "Enable" : "Disable"} {p.name}</button>
              <label className="flex items-center gap-1.5">Priority <select className="field !h-7 w-16" aria-label={`Priority for ${p.name}`} value={order.indexOf(p.id)} onChange={(e) => {
                const next = order.filter((x) => x !== p.id);
                next.splice(Number(e.target.value), 0, p.id);
                put({ web_priority: next });
              }}>{order.map((id, i) => <option key={id} value={i}>{i + 1}</option>)}</select></label>
              <span className="flex flex-wrap gap-1" aria-label="Supported categories">{catLabels.map((c) => <span key={c} className="rounded bg-sunken px-1.5 py-0.5 text-[11px] text-ink-2">{c}</span>)}</span>
              <span className="faint">Last success: {p.last_success ? new Date(p.last_success * 1000).toLocaleString() : "No searches yet"}</span>
              <span className={activeLimits.length || p.error?.kind === "rate_limited" ? "text-warn" : "faint"}>Rate limit: {activeLimits.length ? activeLimits.map(([n, until]) => `${n} (${Math.max(1, Math.round(until - Date.now() / 1000))}s)`).join(", ") : p.error?.kind === "rate_limited" ? "Paused" : "OK"}</span>
            </div></div>;
          return p.needs_key && !p.has_key ? <details key={p.id}><summary className="cursor-pointer border-t border-line px-4 py-3 text-[13px] font-medium">Connect {p.name} (optional API key)</summary>{card}</details> : <div key={p.id}>{card}</div>;
        })}
        <details><summary className="cursor-pointer border-t border-line px-4 py-3">Optional GitHub access</summary><GithubKey /></details></section>
      <Block title="Details"><Tick k="web_rerank" s={s} label="Put the best matches first" note="The reading model on this computer orders the results by how well they fit your words." /><Tick k="web_icons" s={s} label="Show website icons" note="Fetched once through DuckDuckGo’s icon service and kept here. That service sees the names of the websites, not your words." /><Tick k="web_suggest" s={s} label="Suggestions from the web while typing" note="Off by default, because every few letters you type would be sent to the search service." /></Block></>
  );
}
function Provider({ p, s, put, check }: { p: WebProvider; s: Settings; put: (p: Partial<Settings>) => void; check: () => void }) {
  const [key, setKey] = useState(""), [url, setUrl] = useState(s.web_searxng_url as string);
  useEffect(() => setUrl(s.web_searxng_url as string), [s.web_searxng_url]);
  const store = async (v: string) => { try { await api.put("/web/key", { provider: p.id, key: window.__TAURI__ ? "" : v, prompt: !!v }); setKey(""); toast(v ? (window.__TAURI__?"Saved securely":"Available for this server session") : "Key removed"); check(); } catch (e) { problem(e); } };
  return (
    <div className="border-t border-line/70 px-3.5 py-2.5"><div className="flex items-start gap-4"><div className="min-w-0 flex-1"><div className="flex items-center gap-2 font-medium"><i className={`inline-block h-2 w-2 rounded-full ${p.ready ? "bg-good" : p.error?.kind === "missing_key" || p.error?.kind === "not_set_up" ? "bg-line-strong" : "bg-bad"}`} />{p.name}<span className="text-xs font-normal text-ink-3">{p.ready ? "ready" : p.error?.text}</span></div><p className="muted text-[13px]">{p.about}</p></div>
      {s.web_provider === p.id ? <span className="flex items-center gap-1 text-xs text-good"><Check size={14} />Preferred</span> : <button className="btn" disabled={!p.ready} onClick={() => put({ web_provider: p.id })}>Prefer this service</button>}</div>
      {p.needs_key && (p.key_from_env ? <p className="faint mt-1.5 text-xs">Its key comes from the environment.</p> : window.__TAURI__ ? <div className="flex gap-2 mt-2"><button className="btn" onClick={() => store("prompt")}>Set key securely</button>{p.has_key && <button className="btn" onClick={() => store("")}>Remove</button>}</div> : <form className="mt-2 flex max-w-[460px] gap-1.5" onSubmit={(e) => { e.preventDefault(); if (key.trim()) store(key.trim()); }}><input type="password" autoComplete="off" className="field flex-1" aria-label={`API key for ${p.name}`} placeholder={p.has_key ? "A key is stored. Type to replace it" : "API key"} value={key} onChange={(e) => setKey(e.target.value)} /><button className="btn" disabled={!key.trim()}>Save</button>{p.has_key && <button type="button" className="btn btn-bad" onClick={() => store("")}>Remove</button>}</form>)}
      {p.id === "searxng" && <form className="mt-2 flex max-w-[460px] gap-1.5" onSubmit={(e) => { e.preventDefault(); put({ web_searxng_url: url.trim() }); }}><input className="field flex-1" aria-label="Address of SearXNG" placeholder="Your configured metasearch address" value={url} onChange={(e) => setUrl(e.target.value)} />{url !== s.web_searxng_url && <button className="btn">Save</button>}</form>}</div>
  );
}
function GithubKey() {
  const [key, setKey] = useState("");
  const store = async (v: string) => { try { await api.put("/web/key", { provider: "github", key: window.__TAURI__ ? "" : v, prompt: !!v }); setKey(""); toast(v ? "Token kept on this computer" : "Token removed"); } catch (e) { problem(e); } };
  if (window.__TAURI__) return <div className="flex gap-2 p-3"><button className="btn" onClick={() => store("prompt")}>Set GitHub token securely</button><button className="btn" onClick={() => store("")}>Remove token</button></div>;
  return <details className="border-t border-line/70 px-3.5 py-2.5 text-[13px]"><summary className="muted cursor-pointer">Token for GitHub, optional</summary><p className="muted mt-1">Without one, “Open sources” may ask GitHub ten times a minute. A token without any permissions raises that to thirty.</p><form className="mt-2 flex max-w-[460px] gap-1.5" onSubmit={(e) => { e.preventDefault(); store(key.trim()); }}><input type="password" autoComplete="off" className="field flex-1" aria-label="GitHub token" value={key} onChange={(e) => setKey(e.target.value)} /><button className="btn">{key.trim() ? "Save" : "Remove"}</button></form></details>;
}

function Models({ s }: { s: Settings }) {
  const models = useModels();
  const save = useSave();
  const qc = useQueryClient();
  const [ask, setAsk] = useState<string | null>(null);
  if (!models) return <Rows />;
  const get = async (id: string) => { try { await api.post("/models/download", { ids: [id], consent: true }); qc.invalidateQueries({ queryKey: ["models"] }); } catch (e) { problem(e); } };
  const groups = [["text", "Meaning", "Only one is used at a time. Changing it re-reads the stored text, not your files."], ["image", "Pictures", ""], ["rerank", "Second reading", ""], ["ner", "People, organisations and places", ""]] as const;
  return (
    <><p className="muted px-1">Models are downloaded from huggingface.co when you ask, checked against a published checksum, and run on this computer.</p>
      {groups.map(([k, title, note]) => <Block key={k} title={title} note={note}>{models.filter((m) => m.kind === k).map((m) => { const on = m.id === s.text_model || m.id === s.image_model; return (
        <div key={m.id} className="border-t border-line/70 px-3.5 py-2.5"><div className="flex items-start gap-4"><div className="min-w-0 flex-1"><div className="flex items-center gap-2 font-medium">{m.name}{m.installed && (k === "text" ? on : true) && <span className="flex items-center gap-1 text-xs text-good"><Check size={13} />Preferred</span>}</div><p className="muted text-[13px]">{m.purpose}</p><p className="faint mt-0.5 text-xs">{bytes(m.size)}, {m.license}, <a className="link" href={m.source} target="_blank" rel="noreferrer">about this model</a></p></div>
          <div className="flex shrink-0 gap-1.5">{m.installed ? <>{k === "text" && !on && <button className="btn" onClick={async () => { if (await save({ text_model: m.id })) toast("Switched. Passages are being processed again."); }}>Use this</button>}<button className="btn btn-quiet btn-icon" aria-label={`Remove ${m.name}`} onClick={() => setAsk(m.id)}><Trash2 size={15} /></button></> : !["queued", "downloading", "verifying"].includes(m.download?.state ?? "") && <button className="btn" onClick={() => get(m.id)}>Download</button>}</div></div><div className="mt-2"><ModelProgress m={m} /></div></div>); })}</Block>)}
      <Confirm open={!!ask} onClose={() => setAsk(null)} title="Remove this model?" body="The feature it powers stops until you download it again. Your index of words and files stays." action="Remove model" onConfirm={async () => { try { await api.del(`/models/${ask}`); toast("Model removed"); qc.invalidateQueries({ queryKey: ["models"] }); qc.invalidateQueries({ queryKey: ["stats"] }); } catch (e) { problem(e); } setAsk(null); }} /></>
  );
}

function AssistantSettings({ s }: { s: Settings }) {
  const { data: llm, refetch, isFetching } = useGet<LlmStatus>(["llm"], "/llm");
  const save = useSave();
  const app = useApp();
  const [url, setUrl] = useState(s.ollama_url);
  useEffect(() => setUrl(s.ollama_url), [s.ollama_url]);
  return (
    <div className="flex flex-col gap-2.5"><h2 className="px-1 pt-2 text-[15px] font-semibold">Language model for answers</h2><p className="muted px-1">Ask works without a language model by quoting your documents. With Ollama, a model on your own computer writes the answer from those same passages.</p>
      <Block title="Connection"><Row label={llm?.connected ? `Connected to Ollama ${llm.version ?? ""}` : "Not connected"} note={llm?.connected ? llm.url : llm?.error}><button className="btn" disabled={isFetching} onClick={() => refetch()}><RefreshCw size={14} className={isFetching ? "animate-spin" : ""} />Check again</button></Row>
        <Row label="Address" note="Only addresses on this computer or your private network are accepted."><form className="flex gap-1.5" onSubmit={async (e) => { e.preventDefault(); if (await save({ ollama_url: url.trim() })) refetch(); }}><input className="field w-56" aria-label="Ollama address" placeholder={llm?.url ?? "http://127.0.0.1:11434"} value={url} onChange={(e) => setUrl(e.target.value)} />{url !== s.ollama_url && <button className="btn">Save</button>}</form></Row><Row label="Give up after"><Num k="ollama_timeout" s={s} min={5} max={900} unit="sec" /></Row></Block>
      <Block title="Model" note={llm?.remote_hidden ? `${count(llm.remote_hidden, "cloud model")} hidden, because using one would send your text to the internet.` : undefined}>
        <Row label="None" note="Answers are quotes from your files">{!s.ollama_model ? <Check size={16} className="text-good" /> : <button className="btn" onClick={() => save({ ollama_model: "" }).then(() => refetch())}>Use</button>}</Row>
        {llm?.models.map((m) => <Row key={m.name} label={m.name} note={[m.parameters, m.quantisation, bytes(m.size), s.ollama_model === m.name && llm.context_length ? `reads up to ${llm.context_length.toLocaleString()} tokens` : ""].filter(Boolean).join(", ")}>{s.ollama_model === m.name ? <Check size={16} className="text-good" /> : <button className="btn" onClick={() => save({ ollama_model: m.name }).then(() => refetch())}>Use</button>}</Row>)}
        {s.ollama_model && llm?.connected && !llm.ready && <p className="border-t border-line/70 px-3.5 py-2.5 text-[13px] text-warn">{s.ollama_model} is not available in Ollama any more. Answers fall back to quotes.</p>}</Block>
      {!llm?.models.length && <Block title="Set it up"><ol className="muted list-decimal space-y-1 border-t border-line/70 py-2.5 pr-3.5 pl-8 text-[13.5px]"><li>Install Ollama from <a className="link inline-flex items-center gap-1" href="https://ollama.com/download" target="_blank" rel="noreferrer">ollama.com<ExternalLink size={12} /></a> and start it.</li><li>Get a small model: <code className="rounded bg-sunken px-1.5 py-0.5 font-mono text-xs">ollama pull qwen2.5:3b</code></li>{app?.mode === "docker" && <li>Let the container reach it: set the environment variable <code className="rounded bg-sunken px-1.5 py-0.5 font-mono text-xs">OLLAMA_HOST=0.0.0.0</code> for Ollama and restart it. This also lets other devices on your network reach Ollama, so keep your firewall on.</li>}<li>Come back and choose Check again.</li></ol></Block>}</div>
  );
}

function Privacy({ s }: { s: Settings }) {
  const [ask, setAsk] = useState<{ what: string; title: string; body: ReactNode; action: string; done: string } | null>(null);
  const qc = useQueryClient();
  const go = useNavigate();
  const { data: hidden } = useGet<FileCard[]>(["hidden"], "/hidden");
  const run = async () => { try { await api.post("/privacy/clear", { what: ask!.what }); toast(ask!.done); qc.invalidateQueries(); } catch (e) { problem(e); } setAsk(null); };
  const Clear = ({ label, note, ...a }: { label: string; note: string; what: string; title: string; body: ReactNode; action: string; done: string }) => <Row label={label} note={note}><button className="btn btn-bad" onClick={() => setAsk(a)}>Delete</button></Row>;
  return (
    <><div className="rounded-xl border border-cyan/25 bg-cyan-soft/50 px-3.5 py-3"><p className="font-medium">Your files are read on this computer and nowhere else.</p><p className="muted mt-1">There is no account, no telemetry and no cloud service. MindSearch uses the internet when you search the web, open or save a page, watch a topic, or download a model. A web search sends the words you typed, never your files. If you connect Ollama, passages go to that address only. <button className="link" onClick={() => go("/settings/web")}>Web search settings</button></p></div>
      <Block title="What is remembered"><Tick k="save_search_history" s={s} label="Search history" note="Used for suggestions and the timeline." /><Tick k="record_activity" s={s} label="Files and pages you open here" /><Tick k="mask_previews" s={s} label="Cover private details" note="Files that seem to contain card or identity numbers, passwords or keys are covered in small previews, and ask before they are shown. Finding them happens on this computer and can miss some." /><Tick k="keep_text_history" s={s} label="Text of earlier versions" note="Keeps the readable text of each version of your files so you can compare them. Off by default because it stores text you may have deleted. Turning it off erases what was kept." /><Row label="Keep example images for" note="Pictures you add in Visual search."><Num k="upload_retention_minutes" s={s} min={1} max={10080} unit="min" /></Row></Block>
      {!!hidden?.length && <Block title="Hidden files" note="These are left out of results.">{hidden.map((f) => <Row key={f.file_id} label={f.name}><button className="btn" onClick={async () => { await api.del(`/files/${f.file_id}/hidden`).catch(problem); qc.invalidateQueries({ queryKey: ["hidden"] }); }}>Show again</button></Row>)}</Block>}
      <Block title="Delete data" note={<>None of these touch your original files. To stop indexing one folder, <button className="link" onClick={() => go("/indexing")}>remove it from the library</button>: MindSearch forgets it, and the folder stays on disk.</>}>
        <Clear label="Search history" note="Everything you have searched for" what="history" title="Delete your search history?" body="Suggestions from earlier searches will disappear. Saved searches are kept." action="Delete history" done="Search history deleted" />
        <Clear label="Activity log" note="Indexing, opening and preview events" what="activity" title="Delete the activity log?" body="The timeline will only show file dates from now on." action="Delete log" done="Activity log deleted" />
        <Clear label="Conversations" note="Questions and answers in Ask" what="conversations" title="Delete all conversations?" body="All questions and answers will be deleted. This cannot be undone." action="Delete conversations" done="Conversations deleted" />
        <Row label="Thumbnails and models" note="Files MindSearch can make or download again"><button className="btn" onClick={() => go("/settings/storage")}>Open storage</button></Row>
        <Clear label="The entire index" note="All indexed text, folders, collections and history" what="index" title="Delete the entire index?" body={<>MindSearch will forget every folder, collection, conversation and search, and start empty. <strong className="text-ink">Your files on disk are not touched.</strong> This cannot be undone.</>} action="Delete the index" done="The index was deleted" /></Block>
      <Confirm open={!!ask} onClose={() => setAsk(null)} title={ask?.title ?? ""} body={ask?.body} action={ask?.action ?? ""} onConfirm={run} /></>
  );
}

function Storage() {
  const { data: d, error, refetch } = useGet<Diag>(["diagnostics"], "/diagnostics");
  const app = useApp();
  const go = useNavigate();
  const qc = useQueryClient();
  const [ask, setAsk] = useState<"thumbnails" | "uploads" | null>(null);
  const parts = [["database", "Database", "Text, relationships, collections and settings", "--blue"], ["vectors", "Vectors", "What search by meaning and by picture uses", "--violet"], ["thumbnails", "Thumbnails", "Small pictures of files", "--cyan"], ["models", "Models", "Downloaded once, used offline", "--c-presentation"]] as const;
  const sum = d ? parts.reduce((a, [k]) => a + (d.disk[k] ?? 0), 0) : 0;
  const run = async () => { try { await api.post("/privacy/clear", { what: ask }); toast(ask === "thumbnails" ? "Thumbnails deleted" : "Example images deleted"); refetch(); qc.invalidateQueries({ queryKey: ["stats"] }); } catch (e) { problem(e); } setAsk(null); };
  return (
    <><Block title="Space used" note={d ? `${bytes(sum)} in total. Your own files are not counted, because they are never copied.` : undefined}>{error ? <Failed error={error} retry={refetch} /> : !d ? <div className="p-3.5"><Rows n={3} h={28} /></div> : <><div className="mx-3.5 mb-2 flex h-3 gap-[2px] overflow-hidden rounded-full">{parts.map(([k, l, , c]) => d.disk[k] > 0 && <span key={k} title={`${l}: ${bytes(d.disk[k])}`} style={{ flex: Math.max(d.disk[k], sum * 0.006), background: `var(${c})` }} />)}</div>{parts.map(([k, l, n, c]) => <Row key={k} label={l} note={n}><span className="flex items-center gap-2.5"><i className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: `var(${c})` }} /><span className="tnum w-16 text-right">{bytes(d.disk[k])}</span>{k === "thumbnails" ? <button className="btn btn-bad" onClick={() => setAsk("thumbnails")}>Delete</button> : k === "models" ? <button className="btn" onClick={() => go("/settings/models")}>Manage</button> : <span className="w-[62px]" />}</span></Row>)}</>}</Block>
      <Backups row={Row} block={Block} />
      <Block title="Where it is kept"><Row label="Data folder" note={app?.mode === "docker" ? "Inside the container, on a Docker volume that survives updates." : "Everything MindSearch stores is in this folder."}><code className="rounded bg-sunken px-2 py-1 font-mono text-xs break-all">{app?.data_dir}</code></Row><Row label="Example images" note="Pictures you added in Visual search. They are also deleted by themselves."><button className="btn btn-bad" onClick={() => setAsk("uploads")}>Delete now</button></Row></Block>
      <Confirm open={!!ask} onClose={() => setAsk(null)} title={ask === "uploads" ? "Delete the example images?" : "Delete all thumbnails?"} body={ask === "uploads" ? "Searches that use them will need the picture again." : "They are made again as you browse, so pages will load more slowly at first. Your files are not touched."} action={ask === "uploads" ? "Delete examples" : "Delete thumbnails"} onConfirm={run} /></>
  );
}

function Advanced({ s }: { s: Settings }) {
  const qc = useQueryClient();
  const a = useFileActions();
  const [ask, setAsk] = useState<"reset" | "rebuild" | null>(null);
  const run = async () => { try { if (ask === "reset") { qc.setQueryData(["settings"], await api.post("/settings/reset")); toast("Settings are back to how they started"); } else { await api.post("/index/rebuild"); toast("Rebuilding the index"); qc.invalidateQueries({ queryKey: ["stats"] }); } } catch (e) { problem(e); } setAsk(null); };
  return (
    <><Block title="ZIP files" note="Limits that keep a malicious or broken archive from filling the memory."><Row label="Largest archive"><Num k="archive_max_mb" s={s} min={1} max={4096} unit="MB" /></Row><Row label="Most files read from one archive"><Num k="archive_max_entries" s={s} min={1} max={50000} /></Row><Row label="Time per archive entry" note="Skip a stalled member and continue with the next one."><Num k="archive_entry_seconds" s={s} min={10} max={600} unit="s" /></Row><Row label="Archives inside archives" note="How many levels deep to look."><Num k="archive_max_depth" s={s} min={0} max={4} /></Row></Block>
      <Block title="File system"><Tick k="follow_symlinks" s={s} label="Follow links" note="Only to places inside the same library folder." /></Block>
      <Block title="Help with a problem"><Row label="Copy a technical report" note="Versions, counts, memory and timings. It contains no file names and no text from your files."><button className="btn" onClick={async () => { try { const [app, d, st] = await Promise.all([api.get<Record<string, unknown>>("/app"), api.get("/diagnostics"), api.get("/stats")]); a.copyText(JSON.stringify({ version: app.version, mode: app.mode, ocr: app.ocr, diagnostics: d, stats: st }, null, 2)); } catch (e) { problem(e); } }}><Copy size={14} />Copy report</button></Row></Block>
      <Block title="Start over"><Row label="Rebuild the whole index" note="Reads every file again. Collections, favourites and tags are kept."><button className="btn btn-bad" onClick={() => setAsk("rebuild")}>Rebuild</button></Row><Row label="Restore default settings" note="Keeps your library, time zone and models."><button className="btn btn-bad" onClick={() => setAsk("reset")}><RotateCcw size={14} />Restore</button></Row></Block>
      <Confirm open={!!ask} onClose={() => setAsk(null)} title={ask === "reset" ? "Restore the default settings?" : "Rebuild the whole index?"} body={ask === "reset" ? "Theme, limits, exclusions and privacy choices go back to how they started. Nothing in your library changes." : "Every file is read again. Until it finishes, some files will be missing from search. Your files are not touched."} action={ask === "reset" ? "Restore defaults" : "Rebuild index"} onConfirm={run} /></>
  );
}

interface Diag { memory: { server: number; workers: number; worker_count: number; system_total: number; system_available: number }; cpu: { cores: number; server_percent: number }; models_loaded: string[]; disk: Record<string, number>; search_ms: { count: number; median: number | null; p95: number | null }; indexing: { files: number; seconds: number; files_per_second: number }[]; uptime: number }
function Performance({ s }: { s: Settings }) {
  const { data: d, error, refetch, isFetching } = useGet<Diag>(["diagnostics"], "/diagnostics");
  const stats = useStats();
  const facts: [string, ReactNode][] = d && stats ? [["Memory, main process", bytes(d.memory.server)], [`Memory, ${count(d.memory.worker_count, "reader")}`, bytes(d.memory.workers)], ["Processor, main process", `${Math.round(d.cpu.server_percent)}%`], ["Typical search", d.search_ms.median !== null ? `${d.search_ms.median} ms` : "No searches yet"], ["Slowest 5 percent", d.search_ms.p95 !== null ? `${d.search_ms.p95} ms or more` : "No searches yet"], ["Last large run", d.indexing[0] ? `${d.indexing[0].files_per_second} files/s` : "None yet"],
    ["Running for", duration(d.uptime)], ["Passages", stats.passages.toLocaleString()], ["Text vectors", stats.text_vectors.toLocaleString()], ["Picture vectors", stats.image_vectors.toLocaleString()], ["Models in memory", d.models_loaded.length ? String(d.models_loaded.length) : "None"], ["Free memory", `${bytes(d.memory.system_available)} of ${bytes(d.memory.system_total)}`]] : [];
  return (
    <><Block title="How much of the computer to use" note={d ? `This computer has ${count(d.cpu.cores, "processor core")}. Lower numbers keep it more responsive while indexing.` : undefined}><Row label="Files read at the same time"><Num k="workers" s={s} min={1} max={8} /></Row><Row label="Cores for the models"><Num k="inference_threads" s={s} min={1} max={16} /></Row></Block>
      <section className="panel overflow-hidden"><div className="flex items-center justify-between px-3.5 py-2"><h2 className="text-[14.5px] font-semibold">Measured right now</h2><button className="btn" disabled={isFetching} onClick={() => refetch()}><RefreshCw size={14} className={isFetching ? "animate-spin" : ""} />Measure again</button></div>
        {error ? <Failed error={error} retry={refetch} /> : !d ? <div className="p-3.5"><Rows n={4} h={28} /></div> : <dl className="grid gap-px border-t border-line bg-line sm:grid-cols-3">{facts.map(([k, v]) => <div key={k} className="bg-surface px-3.5 py-2"><dt className="faint text-xs">{k}</dt><dd className="tnum text-[15px] font-semibold">{v}</dd></div>)}</dl>}</section></>
  );
}

function About() {
  const app = useApp();
  const [tour, setTour] = useState(false);
  return <>
    <section className="panel flex flex-wrap items-center gap-4 px-4 py-4">
      <div className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl border border-line bg-sunken/70"><Logo size={38} /></div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[18px] font-bold tracking-[-0.015em]">MindSearch</h2>
          <span className="chip !h-5 font-mono text-[11px]">v{app?.version ?? "1.2.2"}</span>
        </div>
        <p className="muted mt-0.5 text-[13px]">Local AI knowledge discovery and universal desktop search. Running {app?.mode === "docker" ? "in Docker" : "on this computer"}, with no account and no telemetry.</p>
        <div className="mt-2 flex flex-wrap gap-1.5 text-[11.5px]">
          <span className="chip !h-5">Private by default</span>
          <span className="chip !h-5">SQLite FTS5 &amp; LanceDB</span>
          <span className="chip !h-5">Windows &amp; macOS</span>
        </div>
      </div>
      <button className="btn shrink-0" onClick={() => setTour(true)}>Quick tour</button>
    </section>
    <Block title="File types it reads">{Object.entries(app?.categories ?? {}).map(([k, v]) => <Row key={k} label={k[0].toUpperCase() + k.slice(1)}><span className="muted block max-w-[460px] text-right text-[13px]">{v.map((x) => x.slice(1)).join(", ")}</span></Row>)}</Block>
    <FirstLaunchTour open={tour} onClose={() => setTour(false)} />
  </>;
}
