import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useUI } from "./store";

export const isTyping = (e: KeyboardEvent) => e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
export const MOD = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";

/** Press G, then a letter. */
export const JUMPS: Record<string, [string, string]> = { s: ["/", "Search"], a: ["/ask", "Ask"], v: ["/visual", "Visual search"], e: ["/explore", "Explore"], k: ["/graph", "Knowledge graph"], c: ["/constellation", "Constellation"], t: ["/timeline", "Timeline"], l: ["/collections", "Collections"], i: ["/indexing", "Indexing"], h: ["/activity", "Activity"] };
let armed = 0;

export function useShortcuts() {
  const go = useNavigate();
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const ui = useUI.getState();
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "k") { e.preventDefault(); ui.setPalette(!ui.palette); return; }
      if (mod && e.key === ",") { e.preventDefault(); go("/settings"); return; }
      if (document.querySelector("[role=dialog],[role=menu]")) return;
      if (e.key === "Escape" && ui.preview) { ui.closePreview(); return; }
      if (isTyping(e) || mod || e.altKey) return;
      if (e.key === "/") { e.preventDefault(); const i = document.querySelector<HTMLInputElement>("[data-search]"); if (i) i.focus(); else go("/"); }
      if (e.key === "?") ui.setShortcuts(true);
      if (e.key === "g" || e.key === "G") { armed = Date.now(); return; }
      if (armed && Date.now() - armed < 900 && JUMPS[e.key.toLowerCase()]) { e.preventDefault(); go(JUMPS[e.key.toLowerCase()][0]); }
      armed = 0;
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [go]);
}
