import type { Scope as Where, WebOptions } from "./web";
export type Category = "document" | "presentation" | "spreadsheet" | "image" | "web" | "data" | "code" | "archive" | "other";

export interface FileCard { file_id: number; name: string; path: string; rel_path: string; ext: string; category: Category; size: number; modified: number; status?: string }
export interface Passage { chunk_id: number; kind: "text" | "ocr" | "code" | "table"; heading: string | null; page: number | null; line: number | null; member: string | null; text: string; before: boolean; after: boolean; highlights: [number, number][] }
export interface Why { kind: string; text: string; measure?: string; value?: number; rank?: number | null; keywords?: string[] }
export interface ResultImage { id: number; width: number; height: number; visual_type: string | null; background: string | null; embedded: boolean; embedded_page: number | null; taken_at: string | null }
export interface Result {
  origin?: string; offline?: boolean; origin_kind?: string;
  file_id: number; content_id: number; name: string; path: string; rel_path: string; folder_id: number; ext: string; category: Category; size: number; modified: number; created: number | null; title: string | null;
  pages: number | null; words: number; note: string | null; favourite: boolean; copies: { file_id: number; path: string }[]; has_thumbnail: boolean; image: ResultImage | null; passages: Passage[]; why: Why[];
}
export interface Abilities { meaning: boolean; pictures: boolean; rerank: boolean }
export interface SearchResponse { query: string; understood: { text: string; chips: { kind: string; label: string; removable: boolean }[] }; total: number; took_ms: number; facets: Record<string, number>; notes: string[]; matched?: number[]; results: Result[]; abilities: Abilities; image_text?: string }
export interface Filters {
  categories?: string[]; extensions?: string[]; folder_ids?: number[]; collection_id?: number | null; file_ids?: number[] | null; tag?: string | null; favourites?: boolean; modified_from?: number | null; modified_to?: number | null;
  indexed_from?: number | null; created_from?: number | null; created_to?: number | null; size_min?: number | null; size_max?: number | null; width_min?: number | null; height_min?: number | null; orientation?: string | null; visual_types?: string[]; background?: string | null; node_id?: number | null;
  within?: Within | null;
}
/** The workspace focus a search was made in. */
export interface Within { collection_id?: number; folder_id?: number; node_id?: number; kind?: string; name?: string }
export type Mode = "all" | "documents" | "images";
export type Sort = "relevance" | "modified" | "created" | "size" | "name";
export interface Suggestion { kind: "recent" | "topic" | "file" | "web"; text: string; detail?: string; files?: number; file_id?: number; category?: Category }

export interface AppInfo { version: string; mode: "native" | "docker"; can_open: boolean; can_pick_folder: boolean; library_roots: string[]; ocr: { available: boolean; languages: string[] }; categories: Record<string, string[]>; data_dir: string; timezone_chosen: boolean }
export interface Stats { folders: number; files: number; status: Record<string, number>; categories: Record<string, number>; size: number; passages: number; images: number; scanned_text: number; text_vectors: number; image_vectors: number; waiting_for_text_model: number; last_indexed_at: number | null; last_scan_at?: number | null; auto_storage?: boolean; abilities: Abilities }
export interface Folder { elapsed?: number; avg_seconds?: number; per_minute?: number; id: number; path: string; label: string; paused: boolean; available: boolean; note?: string | null; kind?: "folder" | "pages" | "drive" | "file"; added_at: number; last_scan_at: number | null; excluded_dirs: string[]; excluded_extensions: string[]; files: number; size: number; status: Record<string, number> }
export interface IndexStatus { folder_eta?: Record<number,number>;
  state: "idle" | "working" | "paused"; stage: string | null; stage_detail: string | null; job: { id: number; kind: string; discovered: number; processed: number; skipped: number; failed: number; removed: number; started_at: number } | null;
  folder?: { id: number; label: string; path: string } | null; waiting: number; deferred?: number; trouble?: number; retry_at?: number | null; current: { id: number; name: string; category: Category; started: number; size?: number; entry?: string; expected?: number|null }[]; rate: number | null; eta_seconds: number | null;
}
export interface Job { id: number; kind: string; folder: string | null; status: string; discovered: number; processed: number; skipped: number; failed: number; removed: number; started_at: number; finished_at: number | null; detail: string | null; steps?: Record<string, number>; problems?: Record<string, number>; retries?: number; updated_at?: number | null }
export interface IndexError { id: number; file_id: number | null; path: string; name: string | null; stage: string; message: string; at: number }
export interface Model { id: string; kind: "text" | "image" | "rerank" | "ner"; name: string; purpose: string; license: string; source: string; size: number; recommended: boolean; installed: boolean; active: boolean; download: { state: string; done: number; total: number; error: string | null } | null }
export type Settings = Record<string, any> & { density?: "compact" | "comfortable"; motion?: "system" | "reduced"; graph_mode?: "3d" | "2d"; theme: "system" | "light" | "dark"; timezone: string; text_model: string; image_model: string; ollama_model: string; ollama_url: string; workers: number };

export interface FileInfo {
  file_id: number; name: string; path: string; rel_path: string; folder: string; ext: string; category: Category; size: number; created: number | null; modified: number; status: string; reason: string | null; hidden: boolean; discovered_at: number; first_indexed_at: number | null; last_indexed_at: number | null; exists: boolean;
  favourite: boolean; tags: string[]; collections: { id: number; name: string }[]; copies: { file_id: number; path: string }[]; node_id: number | null;
  content: { sha256: string; title: string | null; pages: number | null; words: number; meta: Record<string, any>; passages: number } | null;
  image: { width: number; height: number; format: string; taken_at: string | null; background: string | null; palette: { name: string; share: number }[]; visual_type: string | null; visual_type_score: number | null; meta: Record<string, string> } | null;
  ocr: { page: number | null; text: string; mean_confidence: number | null; languages: string }[]; entities: { type: string; name: string; mentions: number; node_id: number | null }[];
}
export type SlideItem = { x: number; y: number; w: number; h: number } & ({ type: "text"; title: boolean; size: number; paragraphs: { text: string; level: number }[] } | { type: "picture"; index: number } | { type: "table"; rows: string[][] });
export type Preview =
  | { kind: "pdf"; pages: number; sizes: [number, number][] } | { kind: "image" } | { kind: "sheets"; sheets: { name: string; rows: string[][]; more: boolean }[] }
  | { kind: "slides"; aspect: number; slides: { number: number; items: SlideItem[]; notes: string }[] } | { kind: "blocks"; title: string | null; blocks: { text: string; heading: string | null; table: boolean; page: number | null }[] }
  | { kind: "markdown" | "text" | "code"; text: string; language: string; more: boolean } | { kind: "archive"; total: number; entries: { name: string; size: number }[] };

export interface GNode { id: number; type: string; name: string; file_id: number | null; degree: number; category: Category | null }
export interface GEdge { id: number; source: number; target: number; type: string; label: string; score: number | null; mentions: number | null }
export interface GraphData { nodes: GNode[]; edges: GEdge[]; total_nodes?: number; focus?: number | null }
export interface GLink { edge_id: number; type: string; label: string; outgoing: boolean; score: number | null; score_kind: string | null; mentions: number | null; evidence: string; chunk_id: number | null; page: number | null; heading: string | null; line: number | null; member: string | null; source_file_id: number; source_name: string; source_category: Category; source_ext: string; node: { id: number; name: string; type: string; file_id: number | null } }
export interface NodeDetail { id: number; type: string; name: string; file_id: number | null; meta: Record<string, any>; links: GLink[]; similar: { id: number; name: string; type: string; shared_files: number }[]; file_count: number }

export interface Source { marker: number; file_id: number | null; chunk_id: number | null; file_name: string; category?: Category; ext?: string; page: number | null; heading: string | null; line: number | null; member: string | null; passage: string; available?: boolean; chunk_alive?: boolean; suspicious?: boolean; url?: string | null; site?: string | null; published?: string | null; brief?: boolean }
export type AskSource = "files" | "web" | "all";
export interface Message { id: number; role: "user" | "assistant"; text: string; engine: string | null; state: string; created_at: number; detail: Record<string, any>; sources: Source[] }
export interface Scope { file_ids?: number[]; collection_id?: number; folder_id?: number; node_id?: number; label: string; files: { file_id: number; name: string; category: Category; ext: string }[] }
export interface ConversationItem { id: number; title: string; updated_at: number; messages: number; scope: Scope; source?: AskSource }
export interface Conversation { id: number; title: string; source?: AskSource; scope: Scope; messages: Message[] }
export interface LlmStatus { connected: boolean; error: string | null; version?: string; url: string; selected: string | null; ready: boolean; context_length: number | null; remote_hidden?: number; models: { name: string; size: number; parameters: string | null; quantisation: string | null }[] }

export interface CollectionItem { id: number; name: string; description: string; tags: string[]; favourite: boolean; origin: string; summary: string | null; updated_at: number; files: number; pages?: number; categories: Record<string, number>; covers: { file_id: number; name: string; category: Category; ext: string }[]; topics: string[] }
export interface CollectionFile { file_id: number; name: string; path: string; category: Category; ext: string; size: number; modified: number; added_at: number; added_by: string; status: string; fit: number | null }
export interface CollectionDetail extends Omit<CollectionItem, "files" | "categories" | "covers" | "topics"> {
  files: CollectionFile[];
  insights: { total: number; documents: number; images: number; types: Record<string, number>; categories: Record<string, number>; latest: CollectionFile[]; recent: CollectionFile[]; topics: { type: string; name: string; files: number; node_id: number | null }[]; quality: { cohesion: number; measured_files: number; space: string; label: string } | null; outliers: number[]; related: { id: number; name: string; shared_files: number; overlap: number; similarity: number | null }[] };
}
export interface CollectionSuggestion { id: number; kind: "new" | "add"; collection_id: number | null; name: string; score: number; evidence: { space: string; cohesion?: number; similarity?: number; typical_member?: number; shared: { type: string; name: string; files?: number; similarity?: number }[] }; files: { file_id: number; name: string; category: Category; ext: string; similarity: number }[] }

export interface TimelineEvent { kind: string; at: number; file_id: number | null; name: string; category?: Category; ext?: string; path?: string; detail?: Record<string, any>; result_count?: number; mode?: Mode }
export interface TimelineGroup { key: string; total: number; categories: Record<string, number>; kinds: Record<string, number>; events: TimelineEvent[] }

export interface Step { edge_id: number; source: number; target: number; type: string; label: string; score: number | null; evidence: string; chunk_id: number | null; page: number | null; line: number | null; heading: string | null; source_file_id: number; source_name: string }
export interface PathData extends GraphData { paths: { nodes: number[]; steps: Step[] }[]; reason: string | null }
export interface CompareCard { id: number; name: string; type: string; file_id: number | null; in: number }
export interface CompareData { items: { id: number; name: string; type: string; file_id: number | null; connections: number }[]; shared: CompareCard[]; partly: CompareCard[]; unique: Record<string, CompareCard[]>; direct: { a: number; b: number; type: string; label: string }[] }
export interface Star { file_id: number; name: string; category: Category; ext: string; modified: number; size: number; folder: string; at: [number, number, number]; group: number | null }
export interface SkyData { points: Star[]; links: [number, number, number][]; groups: { id: number; name: string; kind: "text" | "image"; files: number[]; at: [number, number, number] }[]; left_out: number; total: number; took_ms: number }
export interface Cluster { id: number; name: string; kind: "text" | "image"; total: number; files: { file_id: number; name: string; category: Category; ext: string }[]; file_ids: number[] }
export interface FeedItem { id: string; kind: "continue" | "bridge" | "thread" | "alike" | "topic" | "reference" | "collection" | "forgotten"; title: string; reason: string; files: FileCard[]; score?: number; nodes?: [number, number]; node_id?: number; node_type?: string; total?: number; suggestion_id?: number; chunk_id?: number | null }
export interface HistoryItem { id: number; query: string; mode: string; filters: Filters; result_count: number; took_ms: number; at: number; files: FileCard[]; scope?: Where; status?: string; name?: string | null; provider?: string | null; web?: WebOptions; web_count?: number | null }
export interface ActivityItem { kind: string; at: number; file_id: number | null; name: string | null; category: Category | null; ext: string | null; path: string | null; detail: Record<string, any>; ref: number }
export interface ActivityData { items: ActivityItem[]; total: number; kinds: Record<string, number>; days: Record<string, Record<string, number>> }
