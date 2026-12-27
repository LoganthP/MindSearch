import { AlignLeft, Copy, Eye, FileSignature, Filter, Lightbulb, Palette, ScanText, Shapes, SpellCheck, type LucideIcon } from "lucide-react";
import type { Why } from "@/lib/types";

const KIND: Record<string, { icon: LucideIcon; short: string }> = {
  meaning: { icon: Lightbulb, short: "Meaning" }, words: { icon: AlignLeft, short: "Words" }, ocr: { icon: ScanText, short: "Text in image" }, name: { icon: FileSignature, short: "File name" }, picture: { icon: Eye, short: "Picture" },
  example: { icon: Copy, short: "Looks alike" }, reread: { icon: SpellCheck, short: "Checked" }, colour: { icon: Palette, short: "Colour" }, kind: { icon: Shapes, short: "Type of picture" }, filter: { icon: Filter, short: "Filter" },
};

/** Which kinds of evidence led here, strongest first. */
export function EvidenceTags({ why }: { why: Why[] }) {
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {[...why].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99)).slice(0, 4).map((w) => {
        const k = KIND[w.kind] ?? KIND.filter;
        const inferred = ["meaning", "picture", "example", "reread", "kind"].includes(w.kind);
        return <span key={w.kind} title={w.text} className={`inline-flex items-center gap-1 text-xs ${inferred ? "text-violet" : "text-cyan"}`}><k.icon size={13} />{k.short}</span>;
      })}
    </span>
  );
}

/** The full explanation, with measurements named for what they are. */
export function EvidenceList({ why }: { why: Why[] }) {
  return (
    <ul className="flex flex-col gap-2">
      {why.map((w) => {
        const k = KIND[w.kind] ?? KIND.filter;
        return (
          <li key={w.kind} className="flex items-start gap-2.5 text-[13px]">
            <k.icon size={15} className="mt-0.5 shrink-0 text-ink-3" />
            <span className="flex-1">{w.text}{w.measure && <span className="faint">, {w.measure} <span className="tnum">{w.value}</span></span>}</span>
            {w.rank && <span className="faint tnum text-xs whitespace-nowrap">{w.rank === 1 ? "best match" : `match ${w.rank}`}</span>}
          </li>
        );
      })}
    </ul>
  );
}
