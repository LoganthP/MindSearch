import type { Category, GNode } from "@/lib/types";

export const TYPES: Record<string, { label: string; one: string; color: string }> = {
  document: { label: "Documents", one: "Document", color: "--c-document" }, image: { label: "Images", one: "Image", color: "--c-image" }, project: { label: "Projects and folders", one: "Project or folder", color: "--ink" }, topic: { label: "Topics", one: "Topic", color: "--cyan" }, concept: { label: "Concepts", one: "Concept", color: "--c-archive" },
  technology: { label: "Technologies", one: "Technology", color: "--c-presentation" }, language: { label: "Languages", one: "Language", color: "--c-data" }, person: { label: "People", one: "Person", color: "--c-code" }, organization: { label: "Organisations", one: "Organisation", color: "--c-spreadsheet" }, location: { label: "Places", one: "Place", color: "--c-web" },
};
export const EDGES: Record<string, string> = { DISCUSSES: "Discusses a topic", ABOUT: "Is about a concept", USES: "References a technology", MENTIONS: "Mentions a person or place", BELONGS_TO: "Belongs to a project or folder", WRITTEN_IN: "Written in a language", SIMILAR_TO: "Similar in meaning", LOOKS_LIKE: "Looks alike", REFERENCES: "Refers to another file", SAME_CONTENT: "Identical copies" };
export const CLUSTER = ["--c-document", "--c-presentation", "--c-spreadsheet", "--c-image", "--c-web", "--c-code", "--c-data", "--cyan", "--violet", "--c-archive"];
export const COLOR_VARS = ["--ink", "--ink-2", "--ink-3", "--bg", "--line-strong", "--line", "--cyan", "--violet", "--blue", "--surface", ...CLUSTER];

export type GroupBy = "none" | "topics" | "projects";
export interface NodeAttrs { label: string; kind: string; fileId: number | null; category: Category | null; degree: number; size: number; x: number; y: number; community?: number; project?: number }
export interface EdgeAttrs { kind: string; label: string; score: number | null; size: number }
export const size2d = (n: GNode) => Math.min(20, (n.type === "project" ? 7 : n.type === "topic" ? 5.5 : 3.6) + Math.sqrt(n.degree) * 1.25);
export const size3d = (kind: string, degree: number) => Math.min(8, (kind === "project" ? 3.4 : kind === "topic" ? 2.7 : kind === "image" ? 3.5 : kind === "document" ? 2.5 : 1.8) + Math.sqrt(degree) * 0.5);

/** What both views need to know to draw the same thing. */
export interface GraphLook { selected: number[]; hidden: string[]; noEdges: string[]; only: boolean; group: GroupBy; trail: { nodes: Set<number>; ties: Set<number> } | null; pinned: number[] }
export interface ViewHandle { zoomIn(): void; zoomOut(): void; fit(): void; reset(): void; goTo(ids: number[]): void; rearrange(): void; focus(id: number): void; unfocus(): void; orbit?(dx: number, dy: number): void }
export interface ViewProps { model: import("./model").Model; look: GraphLook; onPick: (id: number | null, more: boolean) => void; onOpen: (id: number) => void; onFocus?: (id: number | null) => void; onPin?: (id: number, on: boolean) => void }
