import LibraryPage from "./pages/LibraryPage";
import { NativeDrop } from "./components/Storage";
import { useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion, MotionConfig } from "motion/react";
import { Component, lazy, Suspense, useLayoutEffect, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { AddToCollection } from "./components/AddToCollection";
import { CommandPalette, Shortcuts } from "./components/CommandPalette";
import { PreviewDrawer } from "./components/PreviewDrawer";
import { DropDock } from "./components/DropDock";
import { QuickLook } from "./components/QuickLook";
import { ContextBar, Rail, TabBar } from "./components/Shell";
import { Reader } from "./components/Web";
import { EASE, Empty, Rows, Toasts } from "./components/ui";
import { setZone } from "./lib/format";
import { api } from "./lib/api";
import { useApp, useLiveEvents, useSettings } from "./lib/hooks";
import { useShortcuts } from "./lib/shortcuts";
import { applyLook, applyTheme, useUI } from "./lib/store";
import { SearchPage } from "./pages/SearchPage";

const load = {
  explore: () => import("./pages/ExplorePage"), graph: () => import("./pages/GraphPage"), constellation: () => import("./pages/ConstellationPage"), visual: () => import("./pages/VisualPage"), timeline: () => import("./pages/TimelinePage"), ask: () => import("./pages/AskPage"),
  collections: () => import("./pages/CollectionsPage"), indexing: () => import("./pages/IndexingPage"), activity: () => import("./pages/ActivityPage"), settings: () => import("./pages/SettingsPage"),
};
/** A page that was fetched before opens at once, without a loading state in between. */
function page(get: () => Promise<{ default: ComponentType }>) {
  let ready: ComponentType | null = null;
  const fetch = () => get().then((m) => { ready = m.default; return m; });
  const Later = lazy(fetch);
  const Page = () => { const [C] = useState<ComponentType>(() => ready ?? Later); return <C />; };
  return Object.assign(Page, { fetch });
}
const Explore = page(load.explore), GraphPage = page(load.graph), SkyPage = page(load.constellation), VisualPage = page(load.visual), TimelinePage = page(load.timeline), AskPage = page(load.ask);
const CollectionsPage = page(load.collections), IndexingPage = page(load.indexing), ActivityPage = page(load.activity), SettingsPage = page(load.settings);
/** Pages are fetched once the first one is up, so that later clicks are instant. */
const warmUp = () => { const l = [AskPage, CollectionsPage, ActivityPage, TimelinePage, IndexingPage, Explore, VisualPage, SettingsPage, GraphPage, SkyPage]; const next = () => { const f = l.shift(); if (f) f.fetch().catch(() => {}).finally(() => setTimeout(next, 60)); }; setTimeout(next, 1200); };

class Boundary extends Component<{ children: ReactNode; at: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidUpdate(prev: { at: string }) { if (prev.at !== this.props.at && this.state.failed) this.setState({ failed: false }); }
  render() {
    return this.state.failed ? <Empty title="This page stopped working" action={<button className="btn" onClick={() => location.reload()}>Reload</button>}>Your index is not affected. Reloading usually fixes this.</Empty> : this.props.children;
  }
}

export function App() {
  const online = useLiveEvents();
  const settings = useSettings();
  const loc = useLocation();
  const closePreview = useUI((s) => s.closePreview);
  useShortcuts();
  const go = useNavigate();
  useEffect(() => { const f = (e: Event) => go((e as CustomEvent<string>).detail); window.addEventListener("ms-go", f); return () => window.removeEventListener("ms-go", f); }, [go]);
  useEffect(warmUp, []);
  setZone(settings?.timezone); // before any page formats a date
  useLayoutEffect(() => { if (settings) applyLook(settings); }, [settings]);
  const theme = settings?.theme;
  useLayoutEffect(() => {
    if (!theme) return;
    applyTheme(theme);
    if (theme !== "system") return;
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const f = () => applyTheme(theme);
    mq.addEventListener("change", f);
    return () => mq.removeEventListener("change", f);
  }, [theme]);
  // The first visit adopts the computer's own time zone; later choices win.
  const app = useApp();
  const qc = useQueryClient();
  useEffect(() => {
    const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (app && !app.timezone_chosen && here) api.patch("/settings", { timezone: here }).then((s) => { qc.setQueryData(["settings"], (current: typeof settings) => current ? {...current,timezone:here} : s); qc.setQueryData(["app"], { ...app, timezone_chosen: true }); qc.invalidateQueries({ queryKey: ["timeline"] }); }).catch(() => {});
  }, [app, qc]);
  const section = loc.pathname.split("/")[1] || "search";
  useEffect(() => { closePreview(); }, [section, closePreview]);
  return (
    <MotionConfig reducedMotion={settings?.motion === "reduced" ? "always" : "user"}>
    <div className="flex h-full">
      <a href="#main" className="btn fixed top-2 left-2 z-[100] -translate-y-16 focus:translate-y-0">Skip to content</a>
      <Rail />
      <div className="flex min-w-0 flex-1 flex-col">
      <ContextBar online={online} />
      <main id="main" tabIndex={-1} className="relative min-h-0 flex-1 outline-none">
        <Boundary at={section}>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={section} className="absolute inset-0 overflow-y-auto" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.07 } }} transition={{ duration: 0.2, ease: EASE }}>
              <Suspense fallback={<div className="page"><Rows n={6} /></div>}>
                <Routes location={loc}>
                  <Route path="/" element={<SearchPage />} />
                  <Route path="/explore" element={<Explore />} />
                  <Route path="/graph" element={<GraphPage />} />
                  <Route path="/constellation" element={<SkyPage />} />
                  <Route path="/visual" element={<VisualPage />} />
                  <Route path="/timeline" element={<TimelinePage />} />
                  <Route path="/ask/:id?" element={<AskPage />} />
                  <Route path="/collections/:id?" element={<CollectionsPage />} />
                  <Route path="/library" element={<LibraryPage />} />
                  <Route path="/indexing" element={<IndexingPage />} />
                  <Route path="/activity" element={<ActivityPage />} />
                  <Route path="/settings/:section?" element={<SettingsPage />} />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </Suspense>
            </motion.div>
          </AnimatePresence>
        </Boundary>
      </main>
      <TabBar />
      </div>
      <PreviewDrawer />
      <Reader />
      <CommandPalette />
      <Shortcuts />
      <AddToCollection />
      <QuickLook />
      <NativeDrop/><DropDock />
      <Toasts />
    </div>
    </MotionConfig>
  );
}
