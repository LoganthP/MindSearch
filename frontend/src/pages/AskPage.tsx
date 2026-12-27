import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowUp, Copy, Download, BookOpenText, Bookmark, ExternalLink, FileText, FolderClosed, Globe, HardDrive, History as HistoryIcon, Layers, Library, MessageSquarePlus, MoreHorizontal, PanelRight, Pencil, RotateCcw, Scale, ShieldAlert, Square, Trash2, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ExportDialog, type ExportRequest } from "@/components/ExportDialog";
import { useFileActions } from "@/components/actions";
import { Markdown } from "@/components/Markdown";
import { CategoryIcon, Confirm, EASE, IconButton, Menu, MenuItem, MenuLabel, Rows, Segmented, Spinner } from "@/components/ui";
import { api, stream } from "@/lib/api";
import { ago, count, where } from "@/lib/format";
import { useCrumb, useGet, useStats } from "@/lib/hooks";
import { PageActions } from "@/components/Shell";
import { toast, problem, scopeOf, useUI } from "@/lib/store";
import { SiteIcon } from "@/components/Web";
import { published, usePages, useWebStatus } from "@/lib/web";
import type { AskSource, Conversation, ConversationItem, FileCard, Folder, LlmStatus, Message, Scope, Source } from "@/lib/types";

type Live = { question: string; text: string; status: string; sources: Source[] } | null;
const SOURCES: { value: AskSource; label: string; icon: typeof Globe }[] = [{ value: "files", label: "My files", icon: HardDrive }, { value: "web", label: "The web", icon: Globe }, { value: "all", label: "Both", icon: Layers }];

export default function AskPage() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const cid = id ? Number(id) : null;
  const go = useNavigate();
  const qc = useQueryClient();
  const { data: list } = useGet<ConversationItem[]>(["conversations"], "/conversations");
  const { data: conv, error } = useGet<Conversation>(["conversation", cid], cid ? `/conversations/${cid}` : null);
  const { data: llm } = useGet<LlmStatus>(["llm"], "/llm", { stale: 15_000 });
  const files = sp.get("files");
  const focus = useUI((s) => s.focus);
  const [find, setFind] = useState("");
  const initial: Omit<Scope, "label" | "files"> = files ? { file_ids: files.split(",").map(Number) } : sp.get("collection") ? { collection_id: Number(sp.get("collection")) } : sp.get("folder") ? { folder_id: Number(sp.get("folder")) } : scopeOf(focus) ?? {};
  const [draftScope, setDraftScope] = useState(initial);
  useEffect(() => { if (!cid) setDraftScope(initial); }, [sp, cid, focus?.id, focus?.kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const { setLast, setReader } = useUI();
  useEffect(() => { setLast({ ask: cid ? `/ask/${cid}` : "" }); }, [cid, setLast]);
  const on = sp.get("on");
  const [hosted, setHosted] = useState("");
  const [picked, setSource] = useState<AskSource | null>(on === "web" || on === "all" ? on : null);
  useEffect(() => { setSource(on === "web" || on === "all" ? on : null); }, [cid, on]);
  const source: AskSource = picked ?? conv?.source ?? "files";
  const openPreview = useUI((s) => s.openPreview);
  const showSource = (s: Source) => { if (s.url) setReader({ page: { url: s.url, title: s.file_name, site: s.site ?? "", published: s.published ?? null }, query: s.passage.slice(0, 60) }); else if (s.file_id) openPreview({ fileId: s.file_id, passage: s.chunk_id ? { chunk_id: s.chunk_id, page: s.page, line: s.line } : undefined }); };
  const [live, setLive] = useState<Live>(null);
  const [active, setActive] = useState<{ message: number; marker: number } | null>(null);
  const [panel, setPanel] = useState(true);
  const [exportReq, setExportReq] = useState<ExportRequest | null>(null);
  const abort = useRef<AbortController | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useEffect(() => { if (stick.current) scroll.current?.scrollTo({ top: scroll.current.scrollHeight, behavior: live?.text ? "auto" : "smooth" }); }, [conv?.messages.length, live?.text, live?.status, live?.question]);
  // Leaving only stops listening. The server finishes the answer and keeps it.
  useEffect(() => () => { abort.current?.abort(); abort.current = null; setLive(null); }, [cid]);
  useEffect(() => { setActive(null); }, [cid]);

  const heard = useCallback((e: any) => {
    if (e.type === "status") setLive((l) => l && { ...l, status: e.text });
    else if (e.type === "sources") setLive((l) => l && { ...l, sources: e.sources });
    else if (e.type === "token") setLive((l) => l && { ...l, text: l.text + e.text });
    else if (e.type === "reset") setLive((l) => l && { ...l, text: "" });
  }, []);
  const settle = useCallback(async (target: number | null, signal: AbortSignal) => {
    if (signal.aborted) return;
    abort.current = null;
    await qc.invalidateQueries({ queryKey: ["conversation", target] });
    qc.invalidateQueries({ queryKey: ["conversations"] });
    setLive(null);
  }, [qc]);
  // Coming back to an answer that is still being written: listen to it again.
  const writing = conv?.messages[conv.messages.length - 1]?.state === "running";
  useEffect(() => {
    if (!cid || !writing || abort.current) return;
    const c = (abort.current = new AbortController());
    setLive({ question: "", text: "", status: "Still working on it", sources: [] });
    stream(`/conversations/${cid}/live`, null, heard, c.signal).catch(() => {}).finally(() => settle(cid, c.signal));
  }, [cid, writing, heard, settle]);

  const ask = useCallback(async (question: string, regenerate = false) => {
    let target = cid;
    stick.current = true;
    try {
      if (!target) { const c = await api.post<Conversation>("/conversations", { scope: draftScope, source }); target = c.id; qc.setQueryData(["conversation", target], c); pending.current = { question, source }; go(`/ask/${target}`, { replace: true }); return; }
      const c = (abort.current = new AbortController());
      if (hosted && !confirm(`Send this question and retrieved passages, including source names, to ${hosted} for this answer? Prior messages are excluded.`)) return;
      setLive({ question: regenerate ? "" : question, text: "", status: source === "web" ? "Searching the web" : "Searching your files", sources: [] });
      try { await stream(`/conversations/${target}/ask`, { question, regenerate, source, hosted: hosted || null }, heard, c.signal); } catch (e) { if ((e as Error).name !== "AbortError") problem(e); } finally { await settle(target, c.signal); }
    } catch (e) { problem(e); }
  }, [cid, draftScope, source, go, qc, heard, settle, hosted]);
  // The first question of a new conversation is asked once its page is open.
  const pending = useRef<{ question: string; source: AskSource } | null>(null);
  useEffect(() => { const p = pending.current; if (cid && p) { pending.current = null; setSource(p.source); ask(p.question); } }, [cid]); // eslint-disable-line react-hooks/exhaustive-deps
  const stop = () => { if (cid) api.post(`/conversations/${cid}/stop`).catch(() => {}); };
  useCrumb(conv?.title);
  const all = conv?.messages ?? [];
  // While an answer is being written, its place is taken by the live text.
  const lastQ = all.map((m) => m.role).lastIndexOf("user");
  const asked = !!live && (!live.question || (all[lastQ]?.text === live.question && all.slice(lastQ + 1).every((m) => m.state === "running")));
  const messages = asked ? all.slice(0, lastQ + 1) : all.filter((m) => m.state !== "running" || !live);
  const answers = messages.filter((m) => m.role === "assistant" && m.sources.length);
  const shown = active ? messages.find((m) => m.id === active.message) : answers[answers.length - 1];
  const sources = live?.sources.length ? live.sources : shown?.sources ?? [];
  return (
    <div className="absolute inset-0 flex">
      <aside aria-label="Conversations" className="flex w-[216px] shrink-0 flex-col border-r border-line bg-rail/60 max-xl:hidden">
        <div className="flex flex-col gap-1.5 p-2"><button className="btn w-full" onClick={() => { setDraftScope(scopeOf(focus) ?? {}); go("/ask"); }}><MessageSquarePlus size={15} />New conversation</button>{(list?.length ?? 0) > 5 && <input className="field w-full" aria-label="Find a conversation" placeholder="Find a conversation" value={find} onChange={(e) => setFind(e.target.value)} />}</div>
        <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">{list?.filter((c) => `${c.title} ${c.scope.label}`.toLowerCase().includes(find.trim().toLowerCase())).map((c) => <ConversationRow key={c.id} c={c} on={c.id === cid} onExport={() => setExportReq({ title: `Export “${c.title}”`, defaultName: c.title || `conversation-${c.id}`, kind: "conversation", formats: ["md", "txt", "pdf", "docx", "json"], params: { conversation_id: c.id } })} />)}{list && !list.length && <li className="faint px-3 py-2 text-[13px]">Your questions will be kept here, on this computer.</li>}</ul>
      </aside>
      <section className="flex min-w-0 flex-1 flex-col">
        <PageActions>{!!list?.length && <span className="xl:hidden"><Menu align="right" width={290} label="Conversations" trigger={({ props }) => <button className="btn" aria-label="Conversations" {...props}><HistoryIcon size={14} /><span className="max-sm:hidden">Conversations</span></button>}>{list.slice(0, 40).map((c) => <MenuItem key={c.id} checked={c.id === cid} hint={ago(c.updated_at)} onSelect={() => go(`/ask/${c.id}`)}>{c.title}</MenuItem>)}</Menu></span>}{cid && <button className="btn xl:hidden" aria-label="New conversation" onClick={() => go("/ask")}><MessageSquarePlus size={14} /><span className="max-sm:hidden">New</span></button>}</PageActions>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-line px-3 py-1.5">
          {!!window.__TAURI__ && <><select aria-label="Generation provider" className="btn" value={hosted} onChange={e=>setHosted(e.target.value)}><option value="">Local answers</option><option value="openai">OpenAI</option><option value="mistral">Mistral</option></select>
          {hosted && <>{[false,true].map(remove => <button className="btn" key={String(remove)} onClick={() => api.post(`/hosted/${hosted}?remove=${remove}`).then(()=>toast(remove ? "Key removed" : "Key saved securely")).catch(problem)}>{remove ? "Remove key" : "Set key"}</button>)}</>}</>}
          <span className="shrink-0">
          <Segmented<AskSource> label="Answer with" value={source} onChange={setSource} options={SOURCES} /></span>{source !== "web" && <ScopePicker scope={conv?.scope ?? null} draft={draftScope} locked={!!cid} onChange={setDraftScope} />}
          <span className="ml-auto flex items-center gap-1"><ModelPicker llm={llm} />{sources.length > 0 && <span className="max-md:hidden"><IconButton label={panel ? "Hide sources" : "Show sources"} aria-pressed={panel} onClick={() => setPanel(!panel)}><PanelRight size={16} /></IconButton></span>}</span>
        </div>
        <div ref={scroll} className="min-h-0 flex-1 overflow-y-auto" onScroll={(e) => { const t = e.currentTarget; stick.current = t.scrollHeight - t.scrollTop - t.clientHeight < 90; }}>
          <div className="mx-auto max-w-[800px] px-4 py-4">
            {error ? <p className="muted">This conversation no longer exists.</p> : cid && !conv ? <Rows /> : !messages.length && !live ? <Start source={source} scope={conv?.scope ? conv.scope : draftScope} onAsk={ask} compare={sp.get("compare") === "1"} llm={llm} /> : null}
            {messages.map((m, i) => m.role === "user" ? <Question key={m.id} text={m.text} /> : <Answer key={m.id} m={m} active={active?.message === m.id ? active.marker : null} onCite={(marker) => { const s = m.sources.find((x) => x.marker === marker); if (s && matchMedia("(max-width: 767px)").matches) return showSource(s); setActive({ message: m.id, marker }); setPanel(true); }} last={i === messages.length - 1} onAgain={() => ask("", true)} busy={!!live} onExport={() => { const citeText = m.sources.length ? "\n\nSources:\n" + m.sources.map((s) => `[${s.marker}] ${s.file_name}${s.url ? ` — ${s.url}` : where(s, s) ? `, ${where(s, s)}` : ""}`).join("\n") : ""; setExportReq({ title: "Export answer", defaultName: conv?.title || "mindsearch-answer", kind: "text", formats: ["md", "txt", "pdf", "docx", "json"], params: { title: conv?.title || "MindSearch Answer", text: m.text + citeText } }); }} />)}
            {live && <>{live.question && !asked && <Question text={live.question} />}<div aria-live="polite" aria-busy className="mb-8">{live.text ? <Markdown text={live.text} cite={(n, k) => <CiteChip key={k} n={n} web={!!live.sources.find((x) => x.marker === n)?.url} onClick={() => { const s = live.sources.find((x) => x.marker === n); if (s) showSource(s); }} />} /> : <p className="muted flex items-center gap-2.5"><Spinner size={15} />{live.status}{live.sources.length > 0 && <span className="faint">, using {count(live.sources.length, "passage")}</span>}</p>}</div></>}
          </div>
        </div>
        <Composer key={cid ?? "new"} busy={!!live} start={sp.get("q") ?? ""} source={source} onSend={ask} onStop={stop} />
      </section>
      <AnimatePresence>{panel && sources.length > 0 && <motion.aside key="src" aria-label="Sources" initial={{ width: 0, opacity: 0 }} animate={{ width: 316, opacity: 1 }} exit={{ width: 0, opacity: 0 }} transition={{ duration: 0.22, ease: EASE }} className="shrink-0 overflow-hidden border-l border-line bg-surface max-md:hidden"><div className="flex h-full w-[316px] flex-col"><h2 className="h2 px-3.5 pt-2.5 pb-1.5">Sources</h2><ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">{sources.map((s) => <SourceCard key={s.marker} s={s} on={active?.marker === s.marker && active.message === shown?.id} />)}</ul></div></motion.aside>}</AnimatePresence>
      <ExportDialog request={exportReq} onClose={() => setExportReq(null)} />
    </div>
  );
}

function ConversationRow({ c, on, onExport }: { c: ConversationItem; on: boolean; onExport: () => void }) {
  const go = useNavigate();
  const qc = useQueryClient();
  const [edit, setEdit] = useState(false);
  const [name, setName] = useState(c.title);
  const [ask, setAsk] = useState(false);
  const refresh = () => { qc.invalidateQueries({ queryKey: ["conversations"] }); qc.invalidateQueries({ queryKey: ["conversation", c.id] }); };
  const save = async () => { setEdit(false); if (name.trim() && name !== c.title) { await api.patch(`/conversations/${c.id}`, { title: name }).catch(problem); refresh(); } };
  if (edit) return <li className="px-1 py-1"><input autoFocus className="field w-full" aria-label="Conversation name" value={name} onChange={(e) => setName(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") { setName(c.title); setEdit(false); } }} /></li>;
  return (
    <li className={`group flex items-center rounded-lg ${on ? "bg-ink/7" : "row-hover"}`}>
      <button className="min-w-0 flex-1 px-2.5 py-1.5 text-left" aria-current={on ? "page" : undefined} onClick={() => go(`/ask/${c.id}`)}><span className="block truncate text-[13px] font-medium">{c.title}</span><span className="faint block truncate text-xs">{c.source === "web" ? "The web" : c.source === "all" ? `${c.scope.label} and the web` : c.scope.label}, {ago(c.updated_at)}</span></button>
      <span className={`${on ? "" : "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"}`}><Menu align="right" width={190} label="Conversation" trigger={({ props }) => <button className="btn btn-quiet btn-icon !h-7 !w-7" aria-label={`Options for ${c.title}`} {...props}><MoreHorizontal size={14} /></button>}>
        <MenuItem icon={Pencil} onSelect={() => setEdit(true)}>Rename</MenuItem><MenuItem icon={Download} onSelect={onExport}>Export…</MenuItem>
        <MenuItem icon={RotateCcw} onSelect={async () => { await api.del(`/conversations/${c.id}/messages`).catch(problem); refresh(); }}>Clear messages</MenuItem><MenuItem icon={Trash2} danger onSelect={() => setAsk(true)}>Delete</MenuItem></Menu></span>
      <Confirm open={ask} onClose={() => setAsk(false)} title="Delete this conversation?" body={<>“{c.title}” and its answers will be deleted. Your files are not affected.</>} action="Delete conversation" onConfirm={async () => { await api.del(`/conversations/${c.id}`).catch(problem); setAsk(false); if (on) go("/ask"); refresh(); }} />
    </li>
  );
}

function ScopePicker({ scope, draft, locked, onChange }: { scope: Scope | null; draft: Partial<Scope>; locked: boolean; onChange: (s: Omit<Scope, "label" | "files">) => void }) {
  const { data: cols } = useGet<{ id: number; name: string; files: number }[]>(["collections"], "/collections");
  const { data: folders } = useGet<Folder[]>(["folders"], "/folders");
  const ids = draft.file_ids;
  const focus = useUI((s) => s.focus);
  const names = useQueryNames(locked ? undefined : ids);
  const label = locked ? scope?.label : ids?.length ? (ids.length === 1 ? names[0]?.name ?? "1 file" : `${ids.length} files`) : draft.collection_id ? cols?.find((c) => c.id === draft.collection_id)?.name : draft.folder_id ? folders?.find((f) => f.id === draft.folder_id)?.label : draft.node_id ? focus?.name ?? "One topic" : "Entire library";
  const list = locked ? scope?.files ?? [] : names;
  const Icon = ids?.length || scope?.file_ids?.length ? FileText : draft.collection_id || scope?.collection_id ? Library : FolderClosed;
  if (locked) return <span className="flex min-w-0 items-center gap-2 text-[13px]"><Icon size={14} className="shrink-0 text-ink-3" /><span className="truncate"><span className="faint">Answering from </span><span className="font-medium">{label}</span>{list.length > 1 && <span className="faint"> ({list.map((f) => f.name).join(", ")})</span>}</span></span>;
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <Menu width={260} label="Answer from" trigger={({ props }) => <button className="btn max-w-[320px]" {...props}><Icon size={14} className="text-ink-3" /><span className="faint">Answer from</span><span className="truncate">{label}</span></button>}>
        <MenuItem checked={!ids?.length && !draft.collection_id && !draft.folder_id && !draft.node_id} onSelect={() => onChange({})}>Entire library</MenuItem>{focus && <MenuItem checked={!!draft.node_id || (draft.collection_id === focus.id && focus.kind === "collection")} onSelect={() => onChange(scopeOf(focus)!)}>{focus.name}, your focus</MenuItem>}{!!cols?.length && <MenuLabel>Collections</MenuLabel>}{cols?.map((c) => <MenuItem key={c.id} checked={draft.collection_id === c.id} hint={String(c.files)} onSelect={() => onChange({ collection_id: c.id })}>{c.name}</MenuItem>)}
        {!!folders?.length && <MenuLabel>Folders</MenuLabel>}{folders?.map((f) => <MenuItem key={f.id} checked={draft.folder_id === f.id} onSelect={() => onChange({ folder_id: f.id })}>{f.label}</MenuItem>)}<MenuLabel>To ask about certain files, select them in Search.</MenuLabel>
      </Menu>
      {!!ids?.length && <button className="btn btn-quiet btn-icon" aria-label="Use the entire library" onClick={() => onChange({})}><X size={14} /></button>}
    </span>
  );
}
function useQueryNames(ids?: number[]) {
  const [names, set] = useState<FileCard[]>([]);
  useEffect(() => { if (ids?.length) api.post<{ results: FileCard[] }>("/search", { query: "", filters: { file_ids: ids }, record: false }).then((r) => set(r.results)).catch(() => {}); else set([]); }, [ids?.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  return names;
}

function ModelPicker({ llm }: { llm?: LlmStatus }) {
  const qc = useQueryClient();
  const go = useNavigate();
  const set = async (m: string) => { try { qc.setQueryData(["settings"], await api.patch("/settings", { ollama_model: m })); qc.invalidateQueries({ queryKey: ["llm"] }); } catch (e) { problem(e); } };
  if (!llm) return null;
  return (
    <Menu align="right" width={280} label="Answer style" trigger={({ props }) => <button className="btn btn-quiet" {...props}><span className={`h-2 w-2 rounded-full ${llm.ready ? "bg-good" : "bg-line-strong"}`} />{llm.ready ? llm.selected : "Quotes only"}</button>}>
      <MenuItem checked={!llm.selected} onSelect={() => set("")}>Quote passages, no language model</MenuItem>
      {llm.connected ? <><MenuLabel>Write answers with a local model</MenuLabel>{llm.models.map((m) => <MenuItem key={m.name} checked={llm.selected === m.name} hint={m.parameters ?? ""} onSelect={() => set(m.name)}>{m.name}</MenuItem>)}{!llm.models.length && <MenuLabel>Ollama is running but has no local models yet.</MenuLabel>}</> : <MenuLabel>{llm.error}. Quotes work without it.</MenuLabel>}
      <MenuItem icon={ExternalLink} onSelect={() => go("/settings/assistant")}>Set up a local model</MenuItem>
    </Menu>
  );
}

function Start({ source, scope, onAsk, compare, llm }: { source: AskSource; scope: Partial<Scope>; onAsk: (q: string) => void; compare: boolean; llm?: LlmStatus }) {
  const p = new URLSearchParams();
  if (scope.file_ids?.length) p.set("file_ids", scope.file_ids.join(","));
  if (scope.collection_id) p.set("collection_id", String(scope.collection_id));
  if (scope.folder_id) p.set("folder_id", String(scope.folder_id));
  if (scope.node_id) p.set("node_id", String(scope.node_id));
  const { data } = useGet<string[]>(["starters", p.toString()], `/conversations/suggestions?${p}`);
  const stats = useStats();
  const several = (scope.file_ids?.length ?? 0) >= 2;
  return (
    <div className="pt-[4vh]">
      <h2 className="text-[22px] leading-tight font-semibold tracking-[-0.015em]">{source === "web" ? "Ask the web a question" : source === "all" ? "Ask your files and the web together" : several ? "Ask about these documents, or compare them" : "Ask your own files a question"}</h2>
      <p className="muted mt-2 max-w-[58ch]">{source === "files" ? "Every answer comes from passages in your files and links to them. If your files do not contain the answer, you will be told so." : `MindSearch searches the web with your question, reads the best pages and answers with passages from them, each with its address.${source === "all" ? " Your files are searched as well, and what comes from where stays separate." : ""} Your files are never sent.`}{llm && !llm.ready && " Right now answers are quotes. Connect a local model to get them written out."}</p>
      {several && source === "files" && <button className={`btn mt-5 ${compare ? "btn-primary" : ""}`} onClick={() => onAsk("What are the main differences between these documents?")}><Scale size={14} />Compare {scope.file_ids!.length} documents</button>}
      {source !== "web" && <ul className="mt-4 grid gap-2 sm:grid-cols-2">{data?.map((q, i) => <motion.li key={q} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2, delay: i * 0.03, ease: EASE }}><button className="panel panel-hover group flex h-full w-full items-center gap-3 px-3 py-2.5 text-left font-medium" onClick={() => onAsk(q)}><span className="flex-1">{q}</span><ArrowUp size={15} className="rotate-45 text-ink-3 transition-colors group-hover:text-cyan" /></button></motion.li>)}</ul>}
      <Steps llm={llm} source={source} />
      {stats && !stats.abilities.meaning && <p className="mt-6 rounded-lg bg-violet-soft px-3 py-2 text-[13px]">Search by meaning is not installed, so only files that contain your exact words can be used. You can install it in Settings, under Models.</p>}
    </div>
  );
}

/** What happens between the question and the answer, as it really is here. */
function Steps({ llm, source }: { llm?: LlmStatus; source: AskSource }) {
  const stats = useStats();
  const web = useWebStatus(source !== "files");
  const go = useNavigate();
  if (!stats) return null;
  const service = web?.providers.find((p) => p.id === web.using)?.name ?? "a search service";
  const rows: [string, string, boolean][] = [source === "web" ? ["Search", web && !web.enabled ? "The web is switched off in Settings" : `The web, through ${service}`, !!web?.enabled] : ["Search", `${count(stats.passages, "passage")} in ${count(stats.status.indexed ?? 0, "file")}${stats.abilities.meaning ? ", by words and by meaning" : ", by words only"}${source === "all" ? `, and the web through ${service}` : ""}`, true], source === "web" ? ["Read", "Up to six of the best pages, without running their scripts", true] : ["Check", stats.abilities.rerank ? "A second model reads the best passages again" : "The second reading model is off or not installed", stats.abilities.rerank], ["Answer", llm?.ready ? `Written by ${llm.selected}, on this computer` : "Quoted from the passages, without a language model", true]];
  return <dl className="panel mt-3 grid gap-px overflow-hidden bg-line sm:grid-cols-3">{rows.map(([a, b, ok]) => <div key={a} className="bg-surface px-3 py-2"><dt className="flex items-center gap-2 font-semibold"><i className={`inline-block h-2 w-2 rounded-full ${ok ? "bg-good" : "bg-line-strong"}`} />{a}</dt><dd className="muted text-[12.5px]">{b}{a === "Answer" && !llm?.ready && <>. <button className="link" onClick={() => go("/settings/assistant")}>Set up a local model</button></>}</dd></div>)}</dl>;
}

const Question = ({ text }: { text: string }) => <motion.h2 initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2, ease: EASE }} className="mb-2.5 border-l-[3px] border-cyan pl-3 text-[16px] leading-snug font-semibold whitespace-pre-wrap">{text}</motion.h2>;
const CiteChip = ({ n, on, web, onClick }: { n: number; on?: boolean; web?: boolean; onClick: () => void }) => <button onClick={onClick} aria-label={`Source ${n}`} className={`tnum mx-0.5 inline-grid h-[18px] min-w-[18px] -translate-y-px place-items-center rounded-[5px] px-1 text-[11px] font-semibold transition-colors ${web ? (on ? "bg-out text-bg" : "bg-out-soft text-out hover:bg-out hover:text-bg") : on ? "bg-cyan text-bg" : "bg-cyan-soft text-cyan hover:bg-cyan hover:text-bg"}`}>{n}</button>;

function Answer({ m, active, onCite, last, onAgain, busy, onExport }: { m: Message; active: number | null; onCite: (n: number) => void; last: boolean; onAgain: () => void; busy: boolean; onExport: () => void }) {
  const a = useFileActions();
  const d = m.detail;
  const go = useNavigate();
  const seen = [...new Set(m.sources.map((s) => s.file_id).filter((x): x is number => !!x && m.sources.some((y) => y.file_id === x && y.available !== false)))];
  const doubts: string[] = d.check?.unsupported ?? [];
  const by = m.engine?.startsWith("hosted:") ? `Written by ${m.engine.slice(7)} using retrieved passages` : m.engine?.startsWith("ollama:") ? `Written by ${m.engine.slice(7)} on this computer` : m.engine === "comparison" ? "Compared passage by passage, without a language model" : m.engine === "quotes" ? `Quoted from ${[m.sources.some((s) => !s.url) && "your files", m.sources.some((s) => s.url) && "the web"].filter(Boolean).join(" and ") || "the sources"}, without a language model` : "";
  if (m.state === "running") return <p className="muted mb-6 flex items-center gap-2.5"><Spinner size={15} />Still being written</p>;
  const broken = m.state === "failed" ? d.error ?? "The answer could not be completed." : m.state === "interrupted" ? "MindSearch was closed while this answer was being written." : null;
  return (
    <motion.article initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }} className="mb-6">
      {d.warning && <p className="mb-3 flex gap-2 rounded-lg bg-violet-soft px-3 py-2 text-[13px]"><ShieldAlert size={15} className="mt-0.5 shrink-0 text-violet" />{d.warning}</p>}
      {d.model_error && <p className="mb-3 flex gap-2 rounded-lg bg-sunken px-3 py-2 text-[13px]"><AlertTriangle size={15} className="mt-0.5 shrink-0 text-warn" />{d.model_error}. Showing quotes instead.</p>}
      {m.text && <Markdown text={m.text} cite={(n, k) => <CiteChip key={k} n={n} web={!!m.sources.find((s) => s.marker === n)?.url} on={active === n} onClick={() => onCite(n)} />} />}
      {broken && <p className="mb-2 flex flex-wrap items-center gap-2 rounded-lg bg-bad-soft px-3 py-2 text-[13px]"><AlertTriangle size={15} className="shrink-0 text-bad" /><span className="min-w-0 flex-1">{broken}</span>{last && <button className="btn !h-7" disabled={busy} onClick={onAgain}><RotateCcw size={13} />Answer again</button>}</p>}
      {d.source === "all" && m.sources.length > 0 && !d.web?.error && !m.sources.some((x) => !x.url) && <p className="muted mt-2 text-[13px]">Your own files say nothing about this.</p>}
      {d.web && <WebTrail d={d.web} />}
      {d.closest && <p className="muted mt-2 text-[13px]">The closest passages are listed under Sources, so you can check for yourself.</p>}
      {m.state === "stopped" && <p className="faint mt-1 text-[13px]">You stopped this answer.</p>}
      {doubts.length > 0 && <details className="mt-3 rounded-lg border border-warn/40 px-3 py-2 text-[13px]"><summary className="cursor-pointer">{count(doubts.length, "statement")} could not be matched to a source. Check before relying on {doubts.length === 1 ? "it" : "them"}.</summary><ul className="muted mt-2 list-disc pl-5">{doubts.map((t) => <li key={t}>{t}</li>)}</ul></details>}
      <footer className="mt-2.5 flex flex-wrap items-center gap-1">
        <IconButton label="Copy answer" onClick={() => a.copyText(m.text + (m.sources.length ? "\n\nSources:\n" + m.sources.map((s) => `[${s.marker}] ${s.file_name}${s.url ? `, ${s.url}` : where(s, s) ? `, ${where(s, s)}` : ""}`).join("\n") : ""))}><Copy size={14} /></IconButton>
        <IconButton label="Export answer" onClick={onExport}><Download size={14} /></IconButton>
        {last && <IconButton label="Answer again" disabled={busy} onClick={onAgain}><RotateCcw size={14} /></IconButton>}
        {seen.length >= 2 && seen.length <= 6 && <button className="btn btn-quiet !h-7 !px-2 text-xs" onClick={() => go(`/ask?files=${seen.join(",")}&compare=1`)}><Scale size={13} />Compare these {seen.length} files</button>}{seen.length > 0 && <button className="btn btn-quiet !h-7 !px-2 text-xs" onClick={() => go(seen.length === 1 ? `/graph?file=${seen[0]}` : `/?f=${encodeURIComponent(JSON.stringify({ file_ids: seen }))}`)}>{seen.length === 1 ? "Relationships" : "Show the files"}</button>}
        <span className="faint ml-1 text-xs">{[by, d.seconds ? `${d.seconds} s` : ""].filter(Boolean).join(", ")}</span>
      </footer>
      {d.diagnostics && <RetrievalDiagnostics diag={d.diagnostics} />}
    </motion.article>
  );
}

/** Optional retrieval diagnostics panel: proves which pipelines actually ran. */
function RetrievalDiagnostics({ diag }: { diag: { scope?: string; local_executed?: boolean; web_executed?: boolean; local_considered?: number; local_kept?: number; web_providers?: string[]; web_queries?: string[]; web_results?: number; web_pages_read?: number; web_pages_unread?: number; web_passages_kept?: number; web_errors?: { name?: string; label?: string; reason?: string }[]; sources_used?: { local?: number; web?: number }; reranked?: boolean; local_ms?: number; web_ms?: number; total_ms?: number } }) {
  const scopeLabel = diag.scope === "files" ? "My files" : diag.scope === "web" ? "The web" : diag.scope === "all" ? "Both (local + web)" : diag.scope;
  return (
    <details className="mt-2 rounded-lg border border-line bg-sunken/35 px-3 py-1.5 text-[12px]">
      <summary className="faint cursor-pointer select-none hover:text-ink-2">
        Retrieval diagnostics &middot; {scopeLabel} &middot; {diag.total_ms != null ? `${Math.round(diag.total_ms)} ms` : ""}
        {" "}&middot; Local: {diag.local_executed ? `${diag.sources_used?.local ?? 0} used` : "skipped"}
        {" "}&middot; Web: {diag.web_executed ? `${diag.sources_used?.web ?? 0} used` : "skipped"}
      </summary>
      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 pb-1 text-[11.5px] sm:grid-cols-3">
        <div><dt className="faint">Scope</dt><dd className="font-medium">{scopeLabel}</dd></div>
        <div><dt className="faint">Local executed</dt><dd className="font-medium">{diag.local_executed ? `Yes (${diag.local_ms ?? 0} ms)` : "No"}</dd></div>
        <div><dt className="faint">Web executed</dt><dd className="font-medium">{diag.web_executed ? `Yes (${diag.web_ms ?? 0} ms)` : "No"}</dd></div>
        <div><dt className="faint">Local candidates / kept</dt><dd className="tnum">{diag.local_considered ?? 0} / {diag.local_kept ?? 0}</dd></div>
        <div><dt className="faint">Web results / read</dt><dd className="tnum">{diag.web_results ?? 0} / {diag.web_pages_read ?? 0} ({diag.web_pages_unread ?? 0} unread)</dd></div>
        <div><dt className="faint">Reranked</dt><dd>{diag.reranked ? "Yes" : "No"}</dd></div>
        {!!diag.web_providers?.length && <div className="col-span-2 sm:col-span-3"><dt className="faint">Providers queried</dt><dd>{diag.web_providers.join(", ")}</dd></div>}
        {!!diag.web_queries?.length && <div className="col-span-2 sm:col-span-3"><dt className="faint">External queries sent</dt><dd className="font-mono text-[11px]">{diag.web_queries.map((q) => `“${q}”`).join(", ")}</dd></div>}
        {!!diag.web_errors?.length && <div className="col-span-2 sm:col-span-3 text-warn"><dt className="faint">Provider notes / errors</dt><dd>{diag.web_errors.map((e, i) => <span key={i} className="block">{e.label || e.name}: {e.reason}</span>)}</dd></div>}
      </dl>
    </details>
  );
}

/** Which pages an answer from the web was made from, and which could not be read. */
function WebTrail({ d }: { d: { error?: string; searched_for?: string; provider?: string; results?: number; read?: { site: string; url: string; title: string; words: number }[]; unread?: { site: string; url: string; reason: string }[] } }) {
  const read = useUI((s) => s.setReader);
  if (d.error) return <p className="mt-2 rounded-lg bg-out-soft px-3 py-2 text-[13px]">The web could not be searched: {d.error}</p>;
  return <details className="mt-2.5 text-[13px]"><summary className="faint cursor-pointer">Read {count(d.read?.length ?? 0, "page")} of {d.results} found through {d.provider}{d.unread?.length ? `, ${d.unread.length} could not be read` : ""}</summary>
    <div className="mt-1.5 rounded-lg border border-line px-3 py-2"><p className="faint">Searched for “{d.searched_for}”</p><ul className="mt-1.5 flex flex-col gap-1">{d.read?.map((r) => <li key={r.url} className="flex items-center gap-2"><SiteIcon site={r.site} size={14} /><button className="link min-w-0 truncate" onClick={() => read({ page: { url: r.url, title: r.title, site: r.site } })}>{r.title}</button><span className="faint ml-auto shrink-0 text-xs">{r.site}</span></li>)}{d.unread?.map((r) => <li key={r.url} className="flex items-start gap-2"><Globe size={14} className="mt-0.5 shrink-0 text-ink-3" /><a href={r.url} target="_blank" rel="noreferrer noopener" className="shrink-0 underline underline-offset-2">{r.site}</a><span className="faint text-xs">{r.reason}</span></li>)}</ul></div></details>;
}

function SourceCard({ s, on }: { s: Source; on: boolean }) {
  const pages = usePages();
  const open = useUI((x) => x.openPreview);
  const a = useFileActions();
  const ref = useRef<HTMLLIElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => { if (on) ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [on]);
  const gone = s.available === false;
  const page = s.url ? { url: s.url, title: s.file_name, site: s.site ?? "", published: s.published ?? null, snippet: s.passage.slice(0, 400) } : null;
  const long = s.passage.length > 260;
  return (
    <li ref={ref} data-src={s.file_id ?? undefined} className={`mb-1.5 rounded-lg border p-2.5 transition-colors duration-300 ${on ? (page ? "border-out/50 bg-out-soft" : "border-cyan/50 bg-cyan-soft") : "border-line"}`}>
      <div className="flex items-center gap-2"><span className={`tnum grid h-5 min-w-5 place-items-center rounded-md text-[11px] font-semibold ${page ? "bg-out-soft text-out" : "bg-cyan-soft text-cyan"}`}>{s.marker}</span>{page ? <SiteIcon site={page.site} size={14} /> : s.category && <CategoryIcon category={s.category} size={14} />}<span className="min-w-0 flex-1 truncate text-[13.5px] font-semibold">{s.file_name}</span></div>
      <p className="faint mt-0.5 text-xs">{page ? [page.site, published(s.published), s.brief && "only the description, the page could not be read"].filter(Boolean).join(", ") : where(s, s) || s.ext}</p>
      {gone && <p className="mt-1.5 text-xs text-warn">This file is no longer in your library.</p>}
      {s.passage && <blockquote className="muted mt-1.5 text-[13px] whitespace-pre-line">{more || !long ? s.passage : `${s.passage.slice(0, 260)}…`}{long && <button className="link ml-1 text-xs" onClick={() => setMore(!more)}>{more ? "Less" : "More"}</button>}</blockquote>}
      {page && <div className="mt-2 flex flex-wrap gap-1.5"><button className="btn !h-7" onClick={() => pages.read(page, undefined, s.passage.slice(0, 60))}><BookOpenText size={13} />Read here</button><a className="btn btn-quiet !h-7" {...pages.link(page)}>Open website</a><IconButton label="Save page" className="!h-7 !w-7" onClick={() => pages.save(page)}><Bookmark size={13} /></IconButton></div>}
      {!gone && s.file_id && <div className="mt-2 flex gap-1.5"><button className="btn !h-7" onClick={() => open({ fileId: s.file_id!, passage: s.chunk_alive === false ? undefined : { chunk_id: s.chunk_id!, page: s.page, line: s.line }, tab: "preview" })}>Show in file</button><button className="btn btn-quiet !h-7" onClick={() => a.open(s.file_id!)}>{a.openLabel}</button></div>}
    </li>
  );
}

function Composer({ busy, start, source, onSend, onStop }: { start: string; source: AskSource; busy: boolean; onSend: (q: string) => void; onStop: () => void }) {
  const [q, setQ] = useState(start);
  const ref = useRef<HTMLTextAreaElement>(null);
  const send = () => { if (q.trim() && !busy) { onSend(q.trim()); setQ(""); } };
  useEffect(() => { const t = ref.current; if (t) { t.style.height = "0"; t.style.height = `${Math.min(t.scrollHeight, 180)}px`; } }, [q]);
  const tips = source === "web" ? "Ask the web" : source === "all" ? "Ask your files and the web" : "Ask about anything in your files";
  return (
    <div className="mx-auto w-full max-w-[800px] px-4 pb-3 max-sm:px-3">
      <div className="flex items-end gap-2 rounded-xl border border-line-strong bg-surface py-1.5 pr-1.5 pl-3.5 shadow-pop transition-shadow focus-within:border-cyan focus-within:shadow-[0_0_0_4px_color-mix(in_oklab,var(--cyan),transparent_84%)]">
        <textarea ref={ref} data-search rows={1} autoFocus aria-label="Your question" placeholder={tips} value={q} maxLength={4000} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} className="max-h-[180px] min-h-9 flex-1 resize-none bg-transparent py-1.5 text-[15px] leading-6 outline-none placeholder:text-ink-3" />
        {busy ? <button className="btn !h-9 !rounded-xl" onClick={onStop}><Square size={12} className="fill-current" />Stop</button> : <button className="btn btn-primary !h-9 !w-9 !rounded-xl !p-0" aria-label="Ask" disabled={!q.trim()} onClick={send}><ArrowUp size={17} /></button>}
      </div>
    </div>
  );
}
