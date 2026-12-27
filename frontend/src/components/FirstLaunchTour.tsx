import { FolderPlus, Globe, HardDrive, Layers, MessageCircleQuestion, Waypoints } from "lucide-react";
import { useState } from "react";
import { Logo } from "@/components/Shell";
import { Dialog } from "@/components/ui";

const SEEN_KEY = "ms-first-launch-seen-v1";

const STEPS = [
  {
    title: "Welcome to MindSearch",
    subtitle: "AI-powered desktop search and knowledge discovery",
    icon: HardDrive,
    accent: "text-cyan",
    body: "MindSearch keeps a private, searchable index of your documents, presentations, spreadsheets, images, code and archives on this computer — no account, no Docker, and no mandatory cloud backend.",
    bullets: [
      "Core local search and indexing work completely offline.",
      "Original files are never modified, moved or uploaded.",
      "Your SQLite database and settings live privately on this PC.",
    ],
  },
  {
    title: "Choose drives & folders",
    subtitle: "You control what MindSearch reads",
    icon: FolderPlus,
    accent: "text-blue",
    body: "Open My Library or Indexing anytime to authorize accessible drives, add individual folders, or drop in specific files.",
    bullets: [
      "Automatic drive discovery can be toggled on or off anytime.",
      "Exclude specific drives, subfolders or file extensions.",
      "Incremental indexing skips unchanged files automatically.",
    ],
  },
  {
    title: "My Library, Web & Both modes",
    subtitle: "Three distinct retrieval pipelines with real citations",
    icon: Layers,
    accent: "text-violet",
    body: "Switch freely between local files, public open internet sources, or both combined in Search and Ask.",
    bullets: [
      "My Library searches only your locally indexed files.",
      "The Web queries public sources (Wikipedia, MDN, Microsoft Learn, arXiv, GitHub & more) without needing API keys.",
      "Both executes local and web retrieval separately and keeps citations distinct.",
    ],
  },
  {
    title: "Cited answers & Knowledge Graph",
    subtitle: "Verify every claim and explore hidden connections",
    icon: Waypoints,
    accent: "text-cyan",
    body: "Every AI answer links back to exact pages, passages or external URLs. Switch to Knowledge Graph or Constellation to see how topics, projects and files connect in 2D and 3D.",
    bullets: [
      "Click any node to highlight its connected neighborhood and temporarily focus the camera.",
      "Press Escape or click empty space to smoothly restore your previous view.",
      "Export answers, reports, collections and graph snapshots via native Save As.",
    ],
  },
];

export function shouldShowFirstLaunch(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) !== "1";
  } catch {
    return false;
  }
}

export function markFirstLaunchSeen(): void {
  try {
    localStorage.setItem(SEEN_KEY, "1");
  } catch {
    // ignore storage failures
  }
}

export function FirstLaunchTour({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [step, setStep] = useState(0);
  const current = STEPS[step]!;
  const Icon = current.icon;
  const finish = () => {
    markFirstLaunchSeen();
    setStep(0);
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={finish}
      title="Getting started with MindSearch"
      width={540}
      footer={
        <>
          <button className="btn btn-quiet mr-auto" onClick={finish}>Skip</button>
          {step > 0 && <button className="btn" onClick={() => setStep(step - 1)}>Back</button>}
          {step < STEPS.length - 1 ? (
            <button className="btn btn-primary" onClick={() => setStep(step + 1)}>Next</button>
          ) : (
            <button className="btn btn-primary" onClick={finish}>Get started</button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex items-center gap-3.5 rounded-xl border border-line bg-sunken/45 p-3.5">
          <div className="grid h-12 w-12 shrink-0 place-items-center rounded-xl border border-line bg-surface shadow-lift">
            {step === 0 ? <Logo size={32} /> : <Icon size={22} className={current.accent} />}
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-[16px] font-bold tracking-[-0.01em]">{current.title}</h3>
            <p className="faint text-[12.5px]">{current.subtitle}</p>
          </div>
          <span className="chip font-mono text-[11px]">{step + 1}/{STEPS.length}</span>
        </div>

        <p className="muted text-[13.5px] leading-relaxed">{current.body}</p>

        <ul className="space-y-2 text-[13px]">
          {current.bullets.map((b) => (
            <li key={b} className="flex items-start gap-2.5">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-cyan" />
              <span>{b}</span>
            </li>
          ))}
        </ul>

        <div className="flex items-center justify-center gap-1.5 pt-1" aria-hidden>
          {STEPS.map((_, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => setStep(idx)}
              className={`h-1.5 rounded-full transition-all ${idx === step ? "w-6 bg-cyan" : "w-1.5 bg-line-strong hover:bg-ink-3"}`}
            />
          ))}
        </div>
        <div className="hidden">
          <Globe />
          <MessageCircleQuestion />
        </div>
      </div>
    </Dialog>
  );
}
