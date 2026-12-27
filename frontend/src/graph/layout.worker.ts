/** Finds places for the items of the 3D graph, away from the page's own thread.
 *
 *  Connected items pull together, everything pushes apart, and the simulation
 *  stops by itself once it has settled. */
import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, forceZ, type Body3 } from "d3-force-3d";

export type ToWorker =
  | { type: "run"; run: number; pos: Float32Array; radius: Float32Array; links: Uint32Array; weight: Float32Array; group: Int32Array; clusters: boolean; pinned: number[]; alpha: number }
  | { type: "hold"; i: number; x: number; y: number; z: number }
  | { type: "drop"; i: number; pinned: boolean }
  | { type: "pin"; i: number; on: boolean; x: number; y: number; z: number }
  | { type: "stop" };
export type FromWorker = { type: "tick"; run: number; pos: Float32Array; alpha: number } | { type: "end"; run: number; pos: Float32Array; ms: number; ticks: number };

let sim: ReturnType<typeof forceSimulation> | null = null;
let nodes: Body3[] = [];
let run = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let began = 0;
let ticks = 0;
let held = false;
let rested = true; // nothing was moving when the item was taken

/** Even spread of n directions on a ball, for the centres of the groups. */
function direction(i: number, n: number): [number, number, number] {
  const y = n === 1 ? 0 : 1 - (i / (n - 1)) * 2, r = Math.sqrt(1 - y * y), a = i * 2.39996;
  return [Math.cos(a) * r, y * 0.8, Math.sin(a) * r];
}

const positions = () => { const out = new Float32Array(nodes.length * 3); nodes.forEach((n, i) => { out[i * 3] = n.x; out[i * 3 + 1] = n.y; out[i * 3 + 2] = n.z; }); return out; };
const send = (m: FromWorker) => (self as unknown as { postMessage(m: FromWorker, t: Transferable[]): void }).postMessage(m, [m.pos.buffer as ArrayBuffer]);

function loop() {
  if (!sim) return;
  const t = performance.now();
  do { sim.tick(); ticks++; } while (performance.now() - t < 9 && sim.alpha() > sim.alphaMin());
  if (sim.alpha() <= sim.alphaMin() && !held) { send({ type: "end", run, pos: positions(), ms: performance.now() - began, ticks }); return; }
  send({ type: "tick", run, pos: positions(), alpha: sim.alpha() });
  timer = setTimeout(loop, 8);
}

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  if (m.type === "stop") { clearTimeout(timer); sim = null; return; }
  if (m.type === "pin") {
    const n = nodes[m.i];
    if (n) { if (m.on) { n.x = n.fx = m.x; n.y = n.fy = m.y; n.z = n.fz = m.z; } else { n.fx = n.fy = n.fz = undefined; } }
    return;
  }
  if (m.type === "hold" || m.type === "drop") {
    if (!sim) return;
    const n = nodes[m.i];
    if (m.type === "drop") {
      // Let go. The item stays where it was put, but it is not fixed: only an
      // explicit pin does that. If all was calm before, all is calm again.
      held = false; sim.alphaTarget(0);
      if (n && !m.pinned) n.fx = n.fy = n.fz = undefined;
      if (rested) {
        clearTimeout(timer);
        sim.alpha(0);
        for (const b of nodes) b.vx = b.vy = b.vz = 0;
        send({ type: "end", run, pos: positions(), ms: performance.now() - began, ticks });
      }
      return;
    }
    if (!n) return;
    // A release can be queued before the next simulation tick.
    n.x = n.fx = m.x; n.y = n.fy = m.y; n.z = n.fz = m.z;
    {
      if (!held) { held = true; rested = sim.alpha() <= sim.alphaMin(); sim.alphaTarget(0.12); sim.alpha(Math.max(sim.alpha(), 0.18)); clearTimeout(timer); loop(); }
    }
    return;
  }
  clearTimeout(timer);
  run = m.run; held = false; began = performance.now(); ticks = 0;
  const count = m.radius.length;
  const pins = new Set(m.pinned);
  nodes = Array.from({ length: count }, (_, i) => { const p = { index: i, x: m.pos[i * 3], y: m.pos[i * 3 + 1], z: m.pos[i * 3 + 2], r: m.radius[i] } as Body3; if (pins.has(i)) { p.fx = p.x; p.fy = p.y; p.fz = p.z; } return p; });
  const links = Array.from({ length: m.weight.length }, (_, i) => ({ source: m.links[i * 2], target: m.links[i * 2 + 1], w: m.weight[i] }));
  const degree = new Float32Array(count);
  links.forEach((l) => { degree[l.source]++; degree[l.target]++; });
  const sizes = new Map<number, number>();
  m.group.forEach((g) => { if (g >= 0) sizes.set(g, (sizes.get(g) ?? 0) + 1); });
  const order = [...sizes].sort((a, b) => b[1] - a[1]).map(([g]) => g);
  const reach = 13 * Math.cbrt(count) + 14;
  const home = new Map(order.map((g, i) => { const d = direction(i, order.length); return [g, d.map((v) => v * reach) as [number, number, number]]; }));
  const pull = m.clusters ? 0.17 : 0.075;
  const to = (axis: 0 | 1 | 2) => (_: Body3, i: number) => (m.clusters ? home.get(m.group[i])?.[axis] ?? 0 : 0);
  sim = forceSimulation(nodes, 3).stop()
    .force("charge", forceManyBody().strength((n) => -16 - n.r * 6.5).distanceMax(190).theta(0.95))
    .force("link", forceLink(links).distance((l) => 9 + nodes[l.source.index].r + nodes[l.target.index].r).strength((l) => ((m.clusters && m.group[l.source.index] !== m.group[l.target.index] ? 0.06 : 0.75) * l.w) / Math.max(1, Math.min(degree[l.source.index], degree[l.target.index]))))
    .force("collide", forceCollide((n) => n.r * 1.25 + 1.6).strength(0.8))
    .force("x", forceX(to(0)).strength(pull)).force("y", forceY(to(1)).strength(pull * 1.15)).force("z", forceZ(to(2)).strength(pull))
    .alpha(m.alpha).alphaDecay(count > 700 ? 0.03 : 0.021).velocityDecay(0.38).alphaMin(0.004);
  loop();
};
