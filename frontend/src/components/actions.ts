import { useQueryClient } from "@tanstack/react-query";
import { api, download } from "@/lib/api";
import { useApp } from "@/lib/hooks";
import { problem, toast, useUI } from "@/lib/store";

/** What can be done with a file. Docker cannot reach the user's desktop, so
 *  there it offers a download instead of a button that would do nothing. */
export function useFileActions() {
  const qc = useQueryClient();
  const app = useApp();
  const ui = useUI();
  const refresh = (...keys: string[]) => keys.forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  const copy = async (text: string, done: string) => {
    try { await navigator.clipboard.writeText(text); toast(done); } catch { problem("The browser did not allow copying"); }
  };
  return {
    native: !!app?.can_open,
    openLabel: app?.can_open ? "Open file" : "Download",
    open: async (id: number) => {
      if (app?.can_open) { try { await api.post(`/files/${id}/open`); toast("Opened in its own program"); } catch (e) { problem(e); } }
      else { const a = document.createElement("a"); a.href = download(id); a.download = ""; a.click(); }
      refresh("activity", "recent");
    },
    reveal: async (id: number) => { try { await api.post(`/files/${id}/reveal`); } catch (e) { problem(e); } },
    copyPath: (path: string) => copy(path, "Path copied"),
    copyText: (text: string) => copy(text, "Text copied"),
    favourite: async (id: number, on: boolean) => {
      try { await (on ? api.put(`/files/${id}/favourite`) : api.del(`/files/${id}/favourite`)); refresh("search", "file", "favourites"); toast(on ? "Added to favourites" : "Removed from favourites"); } catch (e) { problem(e); }
    },
    hide: async (id: number, name: string) => {
      try {
        await api.put(`/files/${id}/hidden`);
        refresh("search", "strip", "hidden");
        toast(`${name} is hidden from results`, { label: "Undo", run: async () => { await api.del(`/files/${id}/hidden`); refresh("search", "strip", "hidden"); } });
      } catch (e) { problem(e); }
    },
    collect: (ids: number[]) => ui.collect(ids),
  };
}
