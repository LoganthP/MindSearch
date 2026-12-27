import { useUI } from "./store";

export const DRAG = "application/x-mindsearch-files";
/** Files can be dragged onto a collection, here or in the side menu. The
 *  whole selection goes along when the dragged file is part of it. */
export function dragFiles(e: React.DragEvent, id: number, chosen: number[] = useUI.getState().picked) {
  const ids = chosen.includes(id) ? chosen : [id];
  e.dataTransfer.setData(DRAG, JSON.stringify(ids));
  e.dataTransfer.effectAllowed = "copy";
  const tag = document.createElement("div");
  tag.textContent = ids.length === 1 ? "1 file" : `${ids.length} files`;
  tag.className = "fixed -top-20 left-0 rounded-lg bg-ink px-3 py-1.5 text-[13px] font-medium text-bg";
  document.body.appendChild(tag);
  e.dataTransfer.setDragImage(tag, 12, 12);
  useUI.setState({ dragging: ids.length });
  const end = () => { tag.remove(); useUI.setState({ dragging: 0 }); };
  e.currentTarget.addEventListener("dragend", end, { once: true });
  setTimeout(() => tag.remove(), 0);
}
