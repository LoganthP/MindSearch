/** The 3D scene behind the knowledge graph and the file constellation.
 *
 *  Made for ordinary laptops: one draw call per kind of item, no post
 *  processing, and nothing is drawn unless something moved. Labels are page
 *  text over the canvas, so they stay sharp and readable. */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import type { FromWorker, ToWorker } from "./layout.worker";

export interface Item { id: number; kind: string; label: string; r: number; color: string; thumb?: string; weight: number; group: number }
export interface Tie { id: number; a: number; b: number; kind: string; strong?: boolean }
export interface Cloud { id: number; name: string; ids: number[] }
export interface Look {
  selected: Set<number>; near: Set<number>; hover: number | null; hidden: Set<number>; hiddenTies: Set<number>;
  trail: { nodes: Set<number>; ties: Set<number> } | null; only: boolean; clouds: Cloud[] | null; pinned?: Set<number>;
}
export interface Hooks { pick(id: number | null, more: boolean): void; open(id: number): void; hover(id: number | null): void; cloud(c: Cloud): void; lost(): void; settled?(ms: number): void; drawn?(): void; focused?(id: number | null): void }
export type Tool = "rotate" | "move";

let gl: { ok: boolean; software: boolean } | null = null;
function probe() {
  if (gl) return gl;
  try {
    const g = document.createElement("canvas").getContext("webgl2"), info = g?.getExtension("WEBGL_debug_renderer_info");
    const name = g && info ? String(g.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "";
    gl = { ok: !!g, software: /swiftshader|llvmpipe|software|basic render/i.test(name) };
    g?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch { gl = { ok: false, software: false }; }
  return gl;
}
export const hasWebGL = () => probe().ok;

const CELL = 128, SHEET = 2048, SLOTS = (SHEET / CELL) ** 2;
const ease = (t: number) => 1 - (1 - t) ** 3;
const v = new THREE.Vector3(), w = new THREE.Vector3(), q = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0), m4 = new THREE.Matrix4(), s3 = new THREE.Vector3();

/** One shape per kind, so items can be told apart without their colour. */
function shape(kind: string, light: boolean): THREE.BufferGeometry {
  const d = light ? 1 : 2;
  switch (kind) {
    case "document": return new THREE.BoxGeometry(1.5, 1.95, 0.22);
    case "project": return new THREE.IcosahedronGeometry(1.15, 0);
    case "topic": return new THREE.IcosahedronGeometry(1, light ? 1 : 2);
    case "concept": return new THREE.OctahedronGeometry(1.15, 0);
    case "technology": return new THREE.CylinderGeometry(1.05, 1.05, 0.95, 6).rotateX(0.5);
    case "language": return new THREE.DodecahedronGeometry(1.05, 0);
    case "person": return new THREE.CapsuleGeometry(0.66, 0.85, 3, light ? 8 : 14);
    case "organization": return new THREE.BoxGeometry(1.5, 1.5, 1.5).rotateY(0.6);
    case "location": return new THREE.ConeGeometry(0.95, 1.95, light ? 8 : 16).rotateX(Math.PI);
    default: return new THREE.IcosahedronGeometry(1, d);
  }
}
/** Lines on a sheet of paper, so documents read as documents. */
function paper(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = 96; c.height = 124;
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff"; g.fillRect(0, 0, 96, 124);
  g.fillStyle = "rgba(10,16,34,0.5)"; g.fillRect(14, 16, 46, 9);
  g.fillStyle = "rgba(10,16,34,0.26)";
  [38, 52, 66, 80, 94].forEach((y, i) => g.fillRect(14, y, [68, 60, 66, 54, 38][i], 6));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const PICTURE_VERT = `attribute vec2 cell; attribute float ratio; attribute vec3 tint; attribute float shown; varying vec2 vUv; varying vec2 vCell; varying float vRatio; varying vec3 vTint; varying float vShown; varying float vDepth;
void main(){ vUv = uv; vCell = cell; vRatio = ratio; vTint = tint; vShown = shown; vec4 c = modelViewMatrix * instanceMatrix * vec4(0.,0.,0.,1.); float s = length(instanceMatrix[0].xyz);
 vec2 shape = ratio > 1. ? vec2(1., 1. / ratio) : vec2(ratio, 1.); c.xy += position.xy * s * (shape * 1.9 + .22); vDepth = -c.z; gl_Position = projectionMatrix * c; }`;
const PICTURE_FRAG = `uniform sampler2D sheet; uniform vec3 fogColor; uniform float fogNear; uniform float fogFar; varying vec2 vUv; varying vec2 vCell; varying float vRatio; varying vec3 vTint; varying float vShown; varying float vDepth;
void main(){ vec2 p = abs(vUv - .5) * 2.; vec2 px = fwidth(vUv) * 2.; float edge = max(p.x, p.y); float border = smoothstep(.9, .9 + max(px.x, px.y), edge);
 vec2 k = vRatio > 1. ? vec2(1., 1. / vRatio) : vec2(vRatio, 1.); vec2 inner = (vUv - .5) * k + .5; vec4 t = texture2D(sheet, (vCell + clamp(inner, .01, .99)) / ${(SHEET / CELL).toFixed(1)});
 vec3 col = mix(mix(vTint * .55, t.rgb, t.a), vTint, border); col = mix(fogColor, col, .22 + .78 * vShown); float f = smoothstep(fogNear, fogFar, vDepth); gl_FragColor = vec4(mix(col, fogColor, f), 1.);
 #include <colorspace_fragment>
}`;
const GLOW_VERT = `attribute float size; attribute vec3 tint; attribute float power; uniform float scale; varying vec3 vTint; varying float vPower; varying float vDepth;
void main(){ vTint = tint; vPower = power; vec4 c = modelViewMatrix * vec4(position, 1.); vDepth = -c.z; gl_Position = projectionMatrix * c; gl_PointSize = min(size * scale / vDepth, 420.); }`;
const GLOW_FRAG = `uniform float fogNear; uniform float fogFar; varying vec3 vTint; varying float vPower; varying float vDepth;
void main(){ float d = length(gl_PointCoord - .5) * 2.; float a = pow(max(0., 1. - d), 2.4) * vPower * (1. - smoothstep(fogNear, fogFar, vDepth)); if (a < .004) discard; gl_FragColor = vec4(vTint, a);
 #include <colorspace_fragment>
}`;

export class Space {
  readonly canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(46, 1, 0.5, 6000);
  private controls: OrbitControls;
  private fog = new THREE.Fog(0, 100, 1000);
  private items: Item[] = [];
  private ties: Tie[] = [];
  private index = new Map<number, number>();
  private pos = new Float32Array(0); // where things are drawn
  private goal = new Float32Array(0); // where the layout wants them
  private pinned = new Set<number>(); // only items the user pinned, never those merely selected or dragged
  /** The item under a pressed pointer. Exists from press to release, no longer. */
  private grab: { id: number; pointer: number; x: number; y: number; at: number; more: boolean; drag: boolean } | null = null;
  private focus: number | null = null; // the item the camera turns around, only after an explicit "Focus"
  private meshes = new Map<string, { mesh: THREE.InstancedMesh; of: number[] }>();
  private pictures: { mesh: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.ShaderMaterial>; of: number[]; shown: THREE.InstancedBufferAttribute; tint: THREE.InstancedBufferAttribute } | null = null;
  private glow: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null;
  private lines: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial> | null = null;
  private strong: LineSegments2;
  private strongMat = new LineMaterial({ linewidth: 2.2, transparent: true, opacity: 0.95, depthWrite: false });
  private floor: THREE.PolarGridHelper | null = null;
  private material: THREE.MeshLambertMaterial;
  private paperMat: THREE.MeshLambertMaterial;
  private rim = { value: 0.4 };
  private sheet: { canvas: HTMLCanvasElement; texture: THREE.CanvasTexture; slot: Map<string, number>; ratio: Map<string, number>; next: number } | null = null;
  private worker: Worker | null = null;
  private run = 0;
  private settling = false;
  private easing = false; // items are still on their way to their places
  private look: Look = { selected: new Set(), near: new Set(), hover: null, hidden: new Set(), hiddenTies: new Set(), trail: null, only: false, clouds: null };
  private colors: Record<string, string> = {};
  private dark = true;
  private raf = 0;
  private asked = false;
  private saved: {position: THREE.Vector3; rotation: THREE.Quaternion; target: THREE.Vector3} | null = null;
  private flight: { rotation?: THREE.Quaternion; startRotation?: THREE.Quaternion; t0: number; ms: number; from: THREE.Vector3; to: THREE.Vector3; tFrom: THREE.Vector3; tTo: THREE.Vector3; free: boolean } | null = null;
  private radius = 100;
  private middle = new THREE.Vector3();
  private labels: HTMLDivElement;
  private pool: HTMLElement[] = [];
  private clouds: HTMLButtonElement[] = [];
  private widths = new Map<string, number>();
  private pen = document.createElement("canvas").getContext("2d")!;
  private size = { w: 1, h: 1 };
  private frames: number[] = [];
  private last = 0;
  private ro: ResizeObserver;
  private off: (() => void)[] = [];
  private dead = false;
  private first = true;
  still = false;

  constructor(private box: HTMLElement, private hooks: Hooks, private opts: { fixed?: boolean } = {}) {
    // Without a graphics card every pixel is drawn by the processor, so draw fewer.
    const soft = probe().software;
    this.renderer = new THREE.WebGLRenderer({ antialias: !soft, alpha: true, powerPreference: "low-power" });
    this.renderer.setPixelRatio(soft ? Math.min(devicePixelRatio || 1, 1) : Math.min(devicePixelRatio || 1, 1.75));
    this.canvas = this.renderer.domElement;
    this.canvas.className = "absolute inset-0 h-full w-full touch-none outline-none";
    this.canvas.dataset.engine = "three";
    box.appendChild(this.canvas);
    this.labels = document.createElement("div");
    this.labels.className = "pointer-events-none absolute inset-0 overflow-hidden select-none";
    box.appendChild(this.labels);
    this.scene.fog = this.fog;
    this.material = new THREE.MeshLambertMaterial();
    this.paperMat = new THREE.MeshLambertMaterial({ map: paper() });
    for (const m of [this.material, this.paperMat]) m.onBeforeCompile = (s) => {
      // A soft edge light makes shapes stand out from the dark without bloom.
      s.uniforms.rim = this.rim;
      s.fragmentShader = s.fragmentShader.replace("void main() {", "uniform float rim;\nvoid main() {").replace("#include <opaque_fragment>", "float edge = pow(1. - abs(dot(normalize(normal), normalize(vViewPosition))), 2.6); outgoingLight += diffuseColor.rgb * edge * rim;\n#include <opaque_fragment>");
    };
    this.strong = new LineSegments2(new LineSegmentsGeometry(), this.strongMat);
    this.strong.frustumCulled = false; this.strong.visible = false; this.strong.renderOrder = 2;
    this.scene.add(this.strong);
    this.camera.position.set(0, 60, 220);
    const c = (this.controls = new OrbitControls(this.camera, this.canvas));
    c.enableDamping = true; c.dampingFactor = 0.14; c.rotateSpeed = 0.75; c.zoomSpeed = 1.1; c.panSpeed = 0.9; c.screenSpacePanning = true; c.zoomToCursor = true;
    c.addEventListener("change", () => this.ask());
    c.addEventListener("start", () => this.halt());
    this.listen();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(box);
    this.resize();
  }

  // -- what is shown -----------------------------------------------------------------
  setColors(colors: Record<string, string>, dark: boolean) {
    this.colors = colors; this.dark = dark;
    this.fog.color.set(colors["--bg"]);
    this.rim.value = dark ? 0.75 : 0.18;
    this.scene.children.filter((o) => (o as THREE.Light).isLight).forEach((l) => this.scene.remove(l));
    const sky = new THREE.HemisphereLight(dark ? "#cfdcff" : "#ffffff", dark ? "#1a2142" : "#aab6cf", dark ? 1.5 : 2.1);
    const key = new THREE.DirectionalLight("#ffffff", dark ? 1.9 : 1.6);
    key.position.set(0.6, 1, 0.8);
    this.scene.add(sky, key);
    if (this.glow) { this.glow.material.blending = dark ? THREE.AdditiveBlending : THREE.NormalBlending; this.glow.material.needsUpdate = true; }
    this.buildFloor();
    this.paint();
  }

  /** New items and ties. Those already here keep their place. */
  recolor(items: Item[]) {
    const colors = new Map(items.map(n=>[n.id,n.color]));
    for (const n of this.items) n.color=colors.get(n.id) ?? n.color;
    this.paint();
  }

  setData(items: Item[], ties: Tie[], how: { at?: Map<number, [number, number, number]>; clusters?: boolean; again?: boolean } = {}) {
    const before = this.index, old = this.pos;
    const index = new Map(items.map((n, i) => [n.id, i]));
    const pos = new Float32Array(items.length * 3);
    const near = new Map<number, number[]>();
    ties.forEach((t) => { near.set(t.a, [...(near.get(t.a) ?? []), t.b]); near.set(t.b, [...(near.get(t.b) ?? []), t.a]); });
    let fresh = 0;
    items.forEach((n, i) => {
      const at = how.at?.get(n.id), was = before.get(n.id);
      let p: ArrayLike<number>;
      if (at && this.first) p = at;
      else if (was !== undefined) p = [old[was * 3], old[was * 3 + 1], old[was * 3 + 2]];
      else if (at) p = at;
      else {
        fresh++;
        // Next to a neighbour that is already placed, or somewhere on a ball.
        const by = near.get(n.id)?.map((o) => before.get(o)).find((x) => x !== undefined);
        const a = i * 2.39996, y = 1 - ((i + 0.5) / items.length) * 2, r = Math.sqrt(1 - y * y), k = by !== undefined ? 9 : 9 * Math.cbrt(items.length) + 10;
        const o = by !== undefined ? [old[by * 3], old[by * 3 + 1], old[by * 3 + 2]] : [0, 0, 0];
        p = [o[0] + Math.cos(a) * r * k, o[1] + y * k, o[2] + Math.sin(a) * r * k];
      }
      pos.set([p[0], p[1], p[2]], i * 3);
    });
    this.items = items; this.index = index; this.pos = pos;
    this.goal = pos.slice();
    if (how.at) items.forEach((n, i) => { const at = how.at!.get(n.id); if (at) this.goal.set(at, i * 3); });
    this.ties = ties.filter((t) => index.has(t.a) && index.has(t.b));
    if (this.grab && !index.has(this.grab.id)) this.release(true);
    if (this.focus !== null && !index.has(this.focus)) this.unfocus();
    this.build();
    if (!this.opts.fixed && items.length) this.arrange(how.clusters ?? false, this.first || how.again ? 1 : fresh ? 0.5 : 0.25);
    else { this.settling = false; }
    if (this.first && items.length) { this.frame(0); if (this.opts.fixed) this.first = false; }
    this.ask();
  }

  arrange(clusters: boolean, alpha: number) {
    this.worker ??= this.hire();
    this.run++;
    this.settling = true;
    const links = new Uint32Array(this.ties.length * 2), weight = new Float32Array(this.ties.length);
    this.ties.forEach((t, i) => { links[i * 2] = this.index.get(t.a)!; links[i * 2 + 1] = this.index.get(t.b)!; weight[i] = t.kind === "BELONGS_TO" ? 0.7 : 1; });
    const msg: ToWorker = { type: "run", run: this.run, pos: this.goal.slice(), radius: Float32Array.from(this.items, (x) => x.r), links, weight, group: Int32Array.from(this.items, (x) => x.group), clusters, pinned: [...this.pinned].map((id) => this.index.get(id)).filter((i) => i !== undefined), alpha };
    this.worker.postMessage(msg);
  }

  private hire(): Worker {
    const wk = new Worker(new URL("./layout.worker.ts", import.meta.url), { type: "module" });
    wk.onmessage = (e: MessageEvent<FromWorker>) => {
      if (e.data.run !== this.run || e.data.pos.length !== this.goal.length) return;
      this.goal = e.data.pos as Float32Array<ArrayBuffer>;
      if (this.grab?.drag) { const i = this.index.get(this.grab.id)!; for (let k = 0; k < 3; k++) this.goal[i * 3 + k] = this.pos[i * 3 + k]; } // the hand is ahead of the layout
      if (this.first) { // the opening view appears as the layout forms, already framed
        if (e.data.type === "end" || (e.data.type === "tick" && e.data.alpha < 0.12)) { this.first = false;
          if (this.look.selected.size) { this.frame(0); this.frameSelection(); }
          else this.frame(this.still ? 0 : 650); }
        else this.frame(0);
      }
      if (e.data.type === "end") { this.settling = false; this.hooks.settled?.(e.data.ms); if (this.still) this.pos.set(this.goal); }
      this.ask();
    };
    return wk;
  }

  setLook(look: Look) {
    const prev = this.look.selected;
    const changed = prev.size !== look.selected.size || [...prev].some(id=>!look.selected.has(id));
    const same = this.look.clouds === look.clouds;
    this.look = look;
    if (changed && !this.opts.fixed) {
      if (this.focus !== null && !look.selected.has(this.focus)) this.unfocus();
      if (this.focus===null) this.halt();
      if (!look.selected.size) this.restoreView();
      else if (!this.first) this.frameSelection();
    }
    if (!same) this.buildClouds();
    this.paint();
  }

  // Remove residual orbit/pan inertia once, without changing the visible pose.
  private settleControls() {
    const pos = this.camera.position.clone(), target = this.controls.target.clone();
    const damping = this.controls.enableDamping;
    this.controls.enableDamping = false;
    this.controls.update();
    this.camera.position.copy(pos);
    this.controls.target.copy(target);
    this.controls.enableDamping = damping;
    this.controls.update();
  }

  private frameSelection() {
    const ids = [...this.look.selected];
    if (ids.length === 1) ids.push(...this.look.near);
    const b = this.bounds(ids.filter(id=>!this.look.hidden.has(id)));
    if (!b) return;
    this.settleControls();
    this.saved ??= {position:this.camera.position.clone(), rotation:this.camera.quaternion.clone(),
                    target:this.controls.target.clone()};
    if (this.focus !== null) return;
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    let distance = this.reach(b.pts, b.c, dir, true);
    const target = b.c.clone();
    // The inspector overlays the canvas. Shift the sightline into the usable
    // rectangle without changing the projection or the graph coordinates.
    const panel = this.box.parentElement?.parentElement?.querySelector<HTMLElement>('aside[aria-label="Inspector"]');
    if (panel) {
      const bottom = panel.offsetWidth >= this.size.w-1;
      const covered = Math.min(0.75,bottom ? panel.offsetHeight/this.size.h : panel.offsetWidth/this.size.w);
      const slope = Math.tan(this.camera.fov*Math.PI/360)*(bottom ? 1 : this.camera.aspect);
      const axis = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld,bottom ? 1 : 0);
      const depth = Math.max(0,...b.pts.map(point=>point.clone().sub(b.c).dot(dir)));
      distance = (distance + covered*depth)/(1-covered);
      target.addScaledVector(axis, (bottom ? -1 : 1)*distance*slope*covered);
    }
    this.fly(target.clone().addScaledVector(dir,distance), target, 480);
  }

  private restoreView() {
    const saved = this.saved;
    if (!saved) return;
    this.saved = null;
    this.settleControls();
    this.fly(saved.position,saved.target,460);
    this.flight!.rotation = saved.rotation;
    this.flight!.startRotation = this.camera.quaternion.clone();
  }
  setTool(t: Tool) { this.controls.mouseButtons.LEFT = t === "move" ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE; this.controls.touches.ONE = t === "move" ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE; }

  // -- building ------------------------------------------------------------------------
  private clear() {
    for (const { mesh } of this.meshes.values()) { this.scene.remove(mesh); mesh.geometry.dispose(); mesh.dispose(); }
    this.meshes.clear();
    if (this.pictures) { const p = this.pictures.mesh; this.scene.remove(p); p.geometry.dispose(); p.material.dispose(); p.dispose(); this.pictures = null; }
    if (this.glow) { this.scene.remove(this.glow); this.glow.geometry.dispose(); this.glow.material.dispose(); this.glow = null; }
    if (this.lines) { this.scene.remove(this.lines); this.lines.geometry.dispose(); this.lines.material.dispose(); this.lines = null; }
  }

  private build() {
    this.clear();
    const kinds = new Map<string, number[]>(), pics: number[] = [];
    this.items.forEach((n, i) => { if (n.thumb && this.slot(n.thumb) >= 0) pics.push(i); else { const k = n.kind === "image" ? "picture" : n.kind; kinds.set(k, [...(kinds.get(k) ?? []), i]); } });
    const light = this.items.length > 500;
    for (const [k, of] of kinds) {
      const mesh = new THREE.InstancedMesh(shape(k, light), k === "document" ? this.paperMat : this.material, of.length);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(of.length * 3), 3);
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      this.meshes.set(k, { mesh, of });
    }
    if (pics.length) {
      const geo = new THREE.PlaneGeometry(1, 1);
      const cell = new Float32Array(pics.length * 2), ratio = new Float32Array(pics.length).fill(1);
      pics.forEach((n, i) => { const s = this.slot(this.items[n].thumb!); cell[i * 2] = s % (SHEET / CELL); cell[i * 2 + 1] = SHEET / CELL - 1 - Math.floor(s / (SHEET / CELL)); ratio[i] = this.sheet!.ratio.get(this.items[n].thumb!) ?? 1; });
      const shown = new THREE.InstancedBufferAttribute(new Float32Array(pics.length).fill(1), 1), tint = new THREE.InstancedBufferAttribute(new Float32Array(pics.length * 3), 3);
      geo.setAttribute("cell", new THREE.InstancedBufferAttribute(cell, 2)); geo.setAttribute("ratio", new THREE.InstancedBufferAttribute(ratio, 1)); geo.setAttribute("shown", shown); geo.setAttribute("tint", tint);
      const mat = new THREE.ShaderMaterial({ vertexShader: PICTURE_VERT, fragmentShader: PICTURE_FRAG, uniforms: { sheet: { value: this.sheet!.texture }, fogColor: { value: this.fog.color }, fogNear: { value: 1 }, fogFar: { value: 2 } } });
      const mesh = new THREE.InstancedMesh(geo, mat, pics.length);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); mesh.frustumCulled = false;
      this.scene.add(mesh);
      this.pictures = { mesh, of: pics, shown, tint };
    }
    const n = this.items.length;
    const gg = new THREE.BufferGeometry();
    gg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3)); gg.setAttribute("size", new THREE.BufferAttribute(new Float32Array(n), 1)); gg.setAttribute("tint", new THREE.BufferAttribute(new Float32Array(n * 3), 3)); gg.setAttribute("power", new THREE.BufferAttribute(new Float32Array(n), 1));
    this.glow = new THREE.Points(gg, new THREE.ShaderMaterial({ vertexShader: GLOW_VERT, fragmentShader: GLOW_FRAG, transparent: true, depthWrite: false, blending: this.dark ? THREE.AdditiveBlending : THREE.NormalBlending, uniforms: { scale: { value: 1 }, fogNear: { value: 1 }, fogFar: { value: 2 } } }));
    this.glow.frustumCulled = false; this.glow.renderOrder = -1;
    this.scene.add(this.glow);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(this.ties.length * 6), 3)); lg.setAttribute("color", new THREE.BufferAttribute(new Float32Array(this.ties.length * 8), 4));
    this.lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }));
    this.lines.frustumCulled = false; this.lines.renderOrder = -2;
    this.scene.add(this.lines);
    this.buildClouds();
    this.paint();
  }

  private buildFloor() {
    if (this.floor) { this.scene.remove(this.floor); this.floor.geometry.dispose(); (this.floor.material as THREE.Material).dispose(); }
    const f = (this.floor = new THREE.PolarGridHelper(1, 12, 6, 72, this.colors["--line-strong"], this.colors["--line-strong"]));
    const m = f.material as THREE.LineBasicMaterial;
    m.transparent = true; m.opacity = this.dark ? 0.32 : 0.45; m.depthWrite = false;
    f.renderOrder = -3;
    this.scene.add(f);
  }

  /** A place on the shared picture sheet; -1 when the sheet is full. */
  private slot(url: string): number {
    if (!this.sheet) {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = SHEET;
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace; texture.generateMipmaps = true; texture.minFilter = THREE.LinearMipmapLinearFilter; texture.anisotropy = 2;
      this.sheet = { canvas, texture, slot: new Map(), ratio: new Map(), next: 0 };
    }
    const sh = this.sheet, have = sh.slot.get(url);
    if (have !== undefined) return have;
    if (sh.next >= SLOTS) return -1;
    const n = sh.next++;
    sh.slot.set(url, n);
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      if (this.dead) return;
      const g = sh.canvas.getContext("2d")!, k = Math.min(CELL / img.width, CELL / img.height), iw = img.width * k, ih = img.height * k;
      g.drawImage(img, (n % (SHEET / CELL)) * CELL + (CELL - iw) / 2, Math.floor(n / (SHEET / CELL)) * CELL + (CELL - ih) / 2, iw, ih);
      sh.ratio.set(url, img.width / img.height);
      const p = this.pictures;
      if (p) { const a = p.mesh.geometry.getAttribute("ratio") as THREE.InstancedBufferAttribute; p.of.forEach((it, i) => { if (this.items[it].thumb === url) a.setX(i, img.width / img.height); }); a.needsUpdate = true; }
      clearTimeout(this.upload);
      this.upload = setTimeout(() => { sh.texture.needsUpdate = true; this.ask(); }, 60); // one upload for a burst of pictures
    };
    img.src = url;
    return n;
  }
  private upload: ReturnType<typeof setTimeout> | undefined;

  private buildClouds() {
    this.clouds.forEach((c) => c.remove());
    this.clouds = (this.look.clouds ?? []).map((c) => {
      const b = document.createElement("button");
      b.type = "button"; b.textContent = c.name; b.title = `${c.ids.length} items. Click to go there.`;
      b.className = "pointer-events-auto absolute top-0 left-0 max-w-[220px] truncate rounded-md px-1.5 py-0.5 text-[13.5px] font-semibold text-ink transition-colors hover:bg-ink/10";
      b.style.textShadow = "0 0 6px var(--bg), 0 0 3px var(--bg), 0 0 12px var(--bg)";
      b.onclick = () => this.hooks.cloud(c);
      this.labels.appendChild(b);
      return b;
    });
  }

  // -- colours and emphasis ---------------------------------------------------------------
  private lit(n: Item): number {
    const l = this.look;
    if (l.hidden.has(n.id)) return 0;
    if (!l.selected.size && l.hover !== null) return l.hover === n.id || l.near.has(n.id) || l.selected.has(n.id) ? 1 : 0.25;
    if (l.trail) return l.trail.nodes.has(n.id) ? 1 : l.only ? 0 : 0.16;
    if (l.selected.size) return l.selected.has(n.id) || l.near.has(n.id) ? 1 : l.only ? 0 : 0.22;
    return 1;
  }
  private tieLit(t: Tie): number {
    const l = this.look;
    if (l.hiddenTies.has(t.id) || l.hidden.has(t.a) || l.hidden.has(t.b)) return 0;
    if (!l.selected.size && l.hover !== null) return t.a === l.hover || t.b === l.hover ? 1 : 0.18;
    if (l.trail) return l.trail.ties.has(t.id) ? 1 : l.only ? 0 : 0.12;
    if (l.selected.size) return l.selected.has(t.a) || l.selected.has(t.b) ? 1 : l.only ? 0 : 0.16;
    return 0.62;
  }

  private paint() {
    if (!this.glow || !this.lines || !this.colors["--bg"]) return;
    const bg = new THREE.Color(this.colors["--bg"]), c = new THREE.Color(), cyan = new THREE.Color(this.colors["--cyan"]), ink = new THREE.Color(this.colors["--ink"]);
    const faint = new THREE.Color(this.colors[this.dark ? "--ink-3" : "--line-strong"]);
    const colour = (n: Item, lit: number) => { c.set(n.color); if (lit < 1) c.lerp(bg, 1 - Math.max(lit, 0.16)); if (this.look.selected.has(n.id)) c.lerp(ink, 0.25); return c; };
    for (const { mesh, of } of this.meshes.values()) { of.forEach((i, k) => { const n = this.items[i]; mesh.setColorAt(k, colour(n, this.lit(n))); }); mesh.instanceColor!.needsUpdate = true; }
    if (this.pictures) { const p = this.pictures; p.of.forEach((i, k) => { const n = this.items[i], lit = this.lit(n); p.shown.setX(k, lit); c.set(n.color); if (this.look.selected.has(n.id)) c.copy(cyan); if (lit < 1) c.lerp(bg, 1 - Math.max(lit, 0.16)); p.tint.setXYZ(k, c.r, c.g, c.b); }); p.shown.needsUpdate = p.tint.needsUpdate = true; }
    const g = this.glow.geometry, size = g.getAttribute("size"), tint = g.getAttribute("tint"), power = g.getAttribute("power");
    this.items.forEach((n, i) => {
      const on = this.look.selected.has(n.id) || this.look.hover === n.id, lit = this.lit(n);
      size.setX(i, n.r * (on ? 9 : 5.2)); c.set(on ? this.colors["--cyan"] : n.color); tint.setXYZ(i, c.r, c.g, c.b);
      power.setX(i, lit < 1 ? 0 : on ? (this.dark ? 0.85 : 0.6) : this.dark ? 0.06 + Math.min(n.weight, 14) * 0.012 : 0.05);
    });
    size.needsUpdate = tint.needsUpdate = power.needsUpdate = true;
    const lc = this.lines.geometry.getAttribute("color");
    const many = Math.min(1, 260 / Math.max(this.ties.length, 1)) * 0.45 + 0.55;
    const bold: number[] = [], shades: number[] = [];
    this.boldOf = [];
    this.ties.forEach((t, i) => {
      const lit = this.tieLit(t);
      const a = this.items[this.index.get(t.a)!], b = this.items[this.index.get(t.b)!];
      const alpha = lit === 0 ? 0 : lit === 1 ? 0 : lit * (t.strong ? 1.15 : 0.8) * many;
      c.set(a.color).lerp(faint, 0.45); lc.setXYZW(i * 2, c.r, c.g, c.b, alpha);
      c.set(b.color).lerp(faint, 0.45); lc.setXYZW(i * 2 + 1, c.r, c.g, c.b, alpha);
      if (lit === 1) { this.boldOf.push(i); bold.push(0, 0, 0, 0, 0, 0); for (const n of [a, b]) { c.set(n.color).lerp(cyan, this.look.trail ? 0.75 : 0.35); shades.push(c.r, c.g, c.b); } }
    });
    lc.needsUpdate = true;
    this.strong.visible = bold.length > 0;
    if (bold.length) { this.strong.geometry.dispose(); const sg = (this.strong.geometry = new LineSegmentsGeometry()); sg.setPositions(bold); sg.setColors(shades); this.strongMat.vertexColors = true; this.strongMat.linewidth = this.look.trail ? 3.2 : this.boldOf.length > 60 ? 1.3 : 2; this.strongMat.needsUpdate = true; }
    this.ask();
  }
  private boldOf: number[] = [];

  // -- drawing ------------------------------------------------------------------------------
  ask() { if (!this.asked && !this.dead) { this.asked = true; this.raf = requestAnimationFrame(this.draw); } }

  private draw = (now: number) => {
    this.asked = false;
    if (this.dead) return;
    const dt = Math.min(now - this.last, 100);
    if (this.last && now - this.last < 250) { this.frames.push(now - this.last); if (this.frames.length > 90) this.frames.shift(); }
    this.last = now;
    // Glide towards the layout instead of jumping with it.
    let moving = false;
    const k = this.still ? 1 : 1 - Math.exp(-dt / 90);
    for (let i = 0; i < this.pos.length; i++) { const d = this.goal[i] - this.pos[i]; if (Math.abs(d) > 0.02) { this.pos[i] += d * k; moving = true; } else this.pos[i] = this.goal[i]; }
    if (this.flight) {
      const f = this.flight, t = f.ms ? Math.min(1, (now - f.t0) / f.ms) : 1, e = ease(t);
      this.controls.target.lerpVectors(f.tFrom, f.tTo, e);
      if (f.rotation && f.startRotation && t < 1) {
        // Rotate back along the shortest arc, even after a 180 degree orbit.
        const distance = THREE.MathUtils.lerp(f.from.distanceTo(f.tFrom), f.to.distanceTo(f.tTo), e);
        this.camera.quaternion.slerpQuaternions(f.startRotation, f.rotation, e);
        this.camera.position.set(0,0,distance).applyQuaternion(this.camera.quaternion).add(this.controls.target);
      } else this.camera.position.lerpVectors(f.from, f.to, e);
      if (t >= 1) {
        if (f.rotation) {
          const damp = this.controls.enableDamping;
          this.controls.enableDamping = false;
          this.camera.position.copy(f.to);
          this.controls.target.copy(f.tTo);
          this.controls.update();
          this.camera.position.copy(f.to);
          this.controls.target.copy(f.tTo);
          this.camera.quaternion.copy(f.rotation);
          this.controls.enableDamping = damp;
        } else {
          this.camera.position.copy(f.to);
          this.controls.target.copy(f.tTo);
        }
        this.flight = null;
        if (f.free) this.loosen();
      } else moving = true;
    }
    this.controls.update();
    this.place();
    const far = this.camera.position.distanceTo(this.middle);
    this.fog.near = Math.max(1, far - this.radius * 0.35); this.fog.far = far + this.radius * 2.6;
    for (const m of [this.pictures?.mesh.material, this.glow?.material]) if (m) { m.uniforms.fogNear.value = this.fog.near; m.uniforms.fogFar.value = this.fog.far; }
    if (this.glow) this.glow.material.uniforms.scale.value = (this.size.h * this.renderer.getPixelRatio()) / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
    this.renderer.render(this.scene, this.camera);
    this.write();
    this.hooks.drawn?.();
    this.adapt();
    this.easing = moving;
    if (moving || this.settling || this.flight) this.ask();
  };

  /** Slower computers get a coarser picture rather than a stuttering one. */
  private adapt() {
    if (this.frames.length < 45) return;
    const mean = this.frames.reduce((a, b) => a + b, 0) / this.frames.length, now = this.renderer.getPixelRatio();
    if (mean > 34 && now > 0.8) { this.renderer.setPixelRatio(Math.max(0.75, now * 0.78)); this.frames = []; this.resize(); }
  }

  private place() {
    const p = this.pos;
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    // Sheets turn to be readable, but stay upright: they stand in the room and are not glued to the screen.
    q.setFromAxisAngle(UP, Math.atan2(this.camera.position.x - this.controls.target.x, this.camera.position.z - this.controls.target.z));
    const flat = new THREE.Quaternion();
    for (const [kind, { mesh, of }] of this.meshes) {
      const face = kind === "document" ? q : flat;
      of.forEach((i, k) => { const n = this.items[i], lit = this.lit(n), r = lit === 0 ? 0 : n.r * (this.look.selected.has(n.id) ? 1.28 : lit < 1 ? 0.86 : 1); mesh.setMatrixAt(k, m4.compose(v.set(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]), face, s3.setScalar(r))); });
      mesh.instanceMatrix.needsUpdate = true;
    }
    if (this.pictures) { this.pictures.of.forEach((i, k) => { const n = this.items[i], lit = this.lit(n), r = lit === 0 ? 0 : n.r * (this.look.selected.has(n.id) ? 1.3 : lit < 1 ? 0.9 : 1); this.pictures!.mesh.setMatrixAt(k, m4.compose(v.set(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]), flat, s3.setScalar(r))); }); this.pictures.mesh.instanceMatrix.needsUpdate = true; }
    if (this.glow) { const a = this.glow.geometry.getAttribute("position"); (a.array as Float32Array).set(p); a.needsUpdate = true; }
    if (this.lines) { const a = this.lines.geometry.getAttribute("position"), arr = a.array as Float32Array; this.ties.forEach((t, i) => { const x = this.index.get(t.a)! * 3, y = this.index.get(t.b)! * 3; for (let d = 0; d < 3; d++) { arr[i * 6 + d] = p[x + d]; arr[i * 6 + 3 + d] = p[y + d]; } }); a.needsUpdate = true; }
    if (this.boldOf.length) {
      const start = this.strong.geometry.getAttribute("instanceStart") as THREE.InterleavedBufferAttribute | undefined;
      if (start) { const arr = start.data.array as Float32Array; this.boldOf.forEach((ti, i) => { const t = this.ties[ti], x = this.index.get(t.a)! * 3, y = this.index.get(t.b)! * 3; for (let d = 0; d < 3; d++) { arr[i * 6 + d] = p[x + d]; arr[i * 6 + 3 + d] = p[y + d]; } }); start.data.needsUpdate = true; }
    }
    this.items.forEach((n, i) => { if (this.look.hidden.has(n.id)) return; x0 = Math.min(x0, p[i * 3]); x1 = Math.max(x1, p[i * 3]); y0 = Math.min(y0, p[i * 3 + 1]); y1 = Math.max(y1, p[i * 3 + 1]); z0 = Math.min(z0, p[i * 3 + 2]); z1 = Math.max(z1, p[i * 3 + 2]); });
    if (x0 <= x1) {
      this.middle.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
      this.radius = Math.max(24, Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2);
      if (this.floor) { this.floor.position.set(this.middle.x, y0 - 14, this.middle.z); this.floor.scale.setScalar(this.radius * 1.25); }
    }
  }

  /** Puts names next to the items that matter most, never over each other. */
  private write() {
    const { w: W, h: H } = this.size, l = this.look, taken: [number, number, number, number][] = [];
    const busy = l.hover !== null || l.selected.size > 0 || !!l.trail;
    this.clouds.forEach((el, i) => {
      const c = l.clouds![i];
      v.set(0, 0, 0); let n = 0, top = -Infinity;
      for (const id of c.ids) { const k = this.index.get(id); if (k === undefined || l.hidden.has(id)) continue; v.x += this.pos[k * 3]; v.y += this.pos[k * 3 + 1]; v.z += this.pos[k * 3 + 2]; top = Math.max(top, this.pos[k * 3 + 1]); n++; }
      if (!n) { el.style.display = "none"; return; }
      v.divideScalar(n); v.y = top + 5; v.project(this.camera);
      const tw = Math.min(this.measure(c.name, 600, 13.5) + 12, 220), x = ((v.x + 1) / 2) * W - tw / 2, y = ((1 - v.y) / 2) * H - 22;
      const clash = taken.some((b) => x < b[2] && x + tw > b[0] && y < b[3] && y + 22 > b[1]);
      if (v.z > 1 || x < 0 || y < 0 || x + tw > W || y > H || clash) { el.style.display = "none"; return; }
      taken.push([x, y, x + tw, y + 22]);
      el.style.display = ""; el.style.opacity = busy ? "0.35" : "1"; el.style.transform = `translate(${x}px,${y}px)`;
    });
    const list: { i: number; x: number; y: number; z: number; r: number; p: number; on: boolean }[] = [];
    const fov = 1 / Math.tan((this.camera.fov * Math.PI) / 360);
    const named = new Set(l.clouds?.map((c) => c.name)); // already written above their group
    this.items.forEach((n, i) => {
      const lit = this.lit(n);
      if (lit < 1 || (named.has(n.label) && !busy)) return;
      v.set(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]);
      const d = v.distanceTo(this.camera.position);
      v.project(this.camera);
      if (v.z > 1 || Math.abs(v.x) > 1 || Math.abs(v.y) > 1) return;
      const r = (n.r * fov * H) / (2 * d), on = l.selected.has(n.id) || l.hover === n.id;
      if (!on && !busy && r < 4.5) return;
      list.push({ i, x: ((v.x + 1) / 2) * W, y: ((1 - v.y) / 2) * H, z: d, r, on, p: (on ? 1e6 : busy ? 1e4 : 0) + (this.pinned.has(n.id) ? 400 : 0) + n.weight * 6 + r * 9 - d * 0.04 });
    });
    list.sort((a, b) => b.p - a.p);
    const most = W < 560 ? 18 : l.clouds ? 26 : 44;
    let used = 0;
    for (const t of list) {
      if (used >= most) break;
      const n = this.items[t.i], text = n.label.length > 30 ? n.label.slice(0, 29) + "…" : n.label, fs = t.on ? 13 : t.r > 17 ? 13 : 12;
      const tw = this.measure(text, t.on ? 600 : 500, fs) + (t.on ? 14 : 4) + (this.pinned.has(n.id) ? 13 : 0), th = 19, x = t.x - tw / 2, y = t.y + t.r * 1.15 + 3;
      if (!t.on && taken.some((b) => x < b[2] && x + tw > b[0] && y < b[3] && y + th > b[1])) continue;
      taken.push([x - 3, y - 2, x + tw + 3, y + th]);
      const el = (this.pool[used] ??= this.labels.appendChild(document.createElement("div")));
      const cls = t.on ? "on" : "";
      if (el.dataset.s !== cls || !el.className) { el.dataset.s = cls; el.className = `absolute top-0 left-0 whitespace-nowrap leading-[19px] ${t.on ? "rounded-md bg-ink px-[7px] font-semibold text-bg" : "font-medium text-ink"}`; el.style.textShadow = t.on ? "" : "0 0 4px var(--bg), 0 0 2px var(--bg), 0 1px 8px var(--bg)"; }
      if (el.textContent !== text) el.textContent = text;
      el.toggleAttribute("data-pin", this.pinned.has(n.id));
      el.style.fontSize = `${fs}px`; el.style.display = ""; el.style.opacity = t.on ? "1" : String(Math.max(0.5, Math.min(1, 1.25 - (t.z - (this.fog.near - 20)) / (this.fog.far - this.fog.near) * 1.4)));
      el.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px)`;
      used++;
    }
    for (let i = used; i < this.pool.length; i++) this.pool[i].style.display = "none";
  }
  private measure(t: string, weight: number, size: number) { const k = `${weight}${size}${t}`; let r = this.widths.get(k); if (r === undefined) { this.pen.font = `${weight} ${size}px "Schibsted Grotesk Variable", sans-serif`; r = this.pen.measureText(t).width; this.widths.set(k, r); if (this.widths.size > 4000) this.widths.clear(); } return r; }

  // -- camera -----------------------------------------------------------------------------------
  private fly(to: THREE.Vector3, target: THREE.Vector3, ms = 480, free = false) { this.flight = { t0: performance.now(), ms: this.still ? 0 : ms, from: this.camera.position.clone(), to, tFrom: this.controls.target.clone(), tTo: target, free }; this.ask(); }
  /** Stops a camera flight where it is. */
  private halt() { if (this.flight) { const free = this.flight.free; this.flight = null; if (free) this.loosen(); } }
  /** Lets the camera turn around the middle of the graph again, instead of
   *  around an item. The new turning point lies on the line of sight, so
   *  nothing on the screen moves, and well away from the item, so that it is
   *  not held in the middle by accident. */
  private loosen() {
    const dir = this.camera.getWorldDirection(new THREE.Vector3()), item = this.camera.position.distanceTo(this.controls.target), away = Math.max(this.radius * 0.35, 24);
    let depth = Math.max(v.copy(this.middle).sub(this.camera.position).dot(dir), this.radius * 0.5, 30);
    if (Math.abs(depth - item) < away) depth = item + away;
    this.controls.target.copy(this.camera.position).addScaledVector(dir, depth);
  }
  /** Fly to one item and turn around it, until the user stops that. */
  /** How much around one item to show: enough to see what it is tied to. */
  private around(id: number) {
    const i = this.index.get(id), d: number[] = [];
    if (i === undefined) return 26;
    for (const t of this.ties) { const o = t.a === id ? this.index.get(t.b) : t.b === id ? this.index.get(t.a) : undefined; if (o !== undefined) d.push(Math.hypot(this.pos[o * 3] - this.pos[i * 3], this.pos[o * 3 + 1] - this.pos[i * 3 + 1], this.pos[o * 3 + 2] - this.pos[i * 3 + 2])); }
    d.sort((x, y) => x - y);
    return Math.max(26, Math.min(this.radius * 0.6, (d[Math.floor(d.length * 0.7)] ?? 0) * 0.85));
  }
  focusOn(id: number) {
    const b = this.bounds([id]);
    if (!b) return false;
    this.focus = id; this.hooks.focused?.(id);
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    this.fly(b.c.clone().addScaledVector(dir, this.room(this.around(id))), b.c, 520);
    return true;
  }
  unfocus() {
    if (this.focus === null) return;
    this.focus = null; this.hooks.focused?.(null);
    this.flight = null; this.loosen(); this.ask();
  }
  get focusedId() { return this.focus; }

  // -- pins ---------------------------------------------------------------------------------------
  /** Fix an item where it is, or where it was before, or let it go. */
  pin(id: number, on: boolean, at?: [number, number, number]) {
    const i = this.index.get(id);
    if (on) this.pinned.add(id); else this.pinned.delete(id);
    if (i === undefined) return;
    if (on && at) for (const arr of [this.pos, this.goal]) arr.set(at, i * 3);
    this.worker?.postMessage({ type: "pin", i, on, x: this.goal[i * 3], y: this.goal[i * 3 + 1], z: this.goal[i * 3 + 2] } satisfies ToWorker);
    this.ask();
  }
  private room(r: number) { const h = (this.camera.fov * Math.PI) / 360, wide = Math.atan(Math.tan(h) * this.camera.aspect); return r / Math.sin(Math.min(h, wide)); }
  /** Looks at the whole graph from the current side. */
  fit(ms = 480) {
    if (!this.items.length) return;
    const b = this.bounds(this.items.filter((n) => this.lit(n) > 0).map((n) => n.id)) ?? { c: this.middle.clone(), r: this.radius, pts: [] };
    const dir = v.copy(this.camera.position).sub(this.controls.target).normalize().clone();
    this.fly(b.c.clone().addScaledVector(dir, this.reach(b.pts, b.c, dir)), b.c, ms);
  }
  /** Back to the opening view: slightly from above, everything in sight. */
  frame(ms = 520) {
    const b = this.bounds(this.items.map((n) => n.id));
    if (!b) return;
    const dir = new THREE.Vector3(0.28, 0.34, 1).normalize();
    this.fly(b.c.clone().addScaledVector(dir, this.reach(b.pts, b.c, dir)), b.c.clone(), ms);
    if (!ms && this.flight) { this.camera.position.copy(this.flight.to); this.controls.target.copy(this.flight.tTo); this.flight = null; }
  }
  private bounds(ids: number[]) {
    const c = new THREE.Vector3(), pts: THREE.Vector3[] = [];
    for (const id of ids) { const i = this.index.get(id); if (i === undefined) continue; pts.push(new THREE.Vector3(this.goal[i * 3], this.goal[i * 3 + 1], this.goal[i * 3 + 2])); }
    if (!pts.length) return null;
    const box = new THREE.Box3().setFromPoints(pts);
    box.getCenter(c);
    // The outermost few may stand a little outside; the crowd matters more.
    const d = pts.map((p) => p.distanceTo(c)).sort((a, b) => a - b);
    return { c, r: Math.max(12, d[Math.min(d.length - 1, Math.floor(d.length * 0.97))] + 6), pts };
  }
  /** How far back the camera must stand, looking along `dir`, to see every point. */
  private reach(pts: THREE.Vector3[], c: THREE.Vector3, dir: THREE.Vector3, all = false) {
    const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), dir).normalize(), up = new THREE.Vector3().crossVectors(dir, right), t = Math.tan((this.camera.fov * Math.PI) / 360);
    const need = pts.map((p) => { const o = p.clone().sub(c), z = o.dot(dir); return Math.max((Math.abs(o.dot(right)) + 9) / (t * this.camera.aspect), (Math.abs(o.dot(up)) + 15) / t) + z; }).sort((a, b) => a - b);
    return Math.max(30, need.length ? need[Math.min(need.length - 1, Math.floor(need.length * (all ? 1 : 0.985)))] * 1.06 : this.room(this.radius));
  }
  /** Bring items into view. Afterwards the camera belongs to the user again. */
  goTo(ids: number[], ms = 520) {
    const b = this.bounds(ids);
    if (!b) return false;
    this.unfocus();
    const dir = v.copy(this.camera.position).sub(this.controls.target).normalize().clone();
    this.fly(b.c.clone().addScaledVector(dir, this.room(ids.length === 1 ? this.around(ids[0]) : b.r * 1.15)), b.c, ms, true);
    return true;
  }
  zoom(by: number) { this.halt(); const t = this.controls.target, d = this.camera.position.clone().sub(t); this.fly(t.clone().addScaledVector(d, 1 / by), t.clone(), 200); }
  orbit(dx: number, dy: number) {
    this.halt();
    const t = this.controls.target, s = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(t));
    s.theta += dx; s.phi = Math.max(0.05, Math.min(Math.PI - 0.05, s.phi + dy));
    this.camera.position.setFromSpherical(s).add(t); this.ask();
  }
  pan(dx: number, dy: number) {
    this.halt(); this.unfocus();
    const k = this.camera.position.distanceTo(this.controls.target) * 0.001;
    v.setFromMatrixColumn(this.camera.matrix, 0).multiplyScalar(dx * k); w.setFromMatrixColumn(this.camera.matrix, 1).multiplyScalar(dy * k); v.add(w);
    this.camera.position.add(v); this.controls.target.add(v); this.ask();
  }
  lookAt(x: number, z: number) { this.halt(); this.unfocus(); const d = this.camera.position.clone().sub(this.controls.target), t = new THREE.Vector3(x, this.controls.target.y, z); this.controls.target.copy(t); this.camera.position.copy(t).add(d); this.ask(); }

  /** Everything a small map from above needs. */
  overview() {
    const dir = this.camera.getWorldDirection(new THREE.Vector3());
    return { pos: this.pos, items: this.items, hidden: this.look.hidden, selected: this.look.selected, middle: this.middle, radius: this.radius, camera: this.camera.position, target: this.controls.target, dir };
  }
  screen(id: number): { x: number; y: number } | null { const i = this.index.get(id); if (i === undefined) return null; this.camera.updateMatrixWorld(); v.set(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]).project(this.camera); const r = this.canvas.getBoundingClientRect(); return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height }; }
  state() { const mean = this.frames.length ? this.frames.reduce((a, b) => a + b, 0) / this.frames.length : 0; return { rotation:this.camera.quaternion.toArray(), near:[...this.look.near], highlighted:this.boldOf.length, restoring:!!this.flight?.rotation, camera: this.camera.position.toArray(), target: this.controls.target.toArray(), distance: this.camera.position.distanceTo(this.controls.target), nodes: this.items.length, ties: this.ties.length, settling: this.settling || this.easing, flying: !!this.flight, focus: this.focus, holding: this.grab?.id ?? null, dragging: !!this.grab?.drag, free: this.controls.enabled, pinned: [...this.pinned], selected: [...this.look.selected], hover: this.look.hover, fps: mean ? 1000 / mean : null, calls: this.renderer.info.render.calls, triangles: this.renderer.info.render.triangles, ratio: this.renderer.getPixelRatio(), geometries: this.renderer.info.memory.geometries, textures: this.renderer.info.memory.textures }; }
  position(id: number) { const i = this.index.get(id); return i === undefined ? null : [this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]]; }
  resetFrames() { this.frames = []; }

  // -- pointer --------------------------------------------------------------------------------------
  /** The item under the pointer: nearest on screen, closer to the viewer wins. */
  private under(e: { clientX: number; clientY: number }): number | null {
    const box = this.canvas.getBoundingClientRect(), x = e.clientX - box.left, y = e.clientY - box.top, fov = 1 / Math.tan((this.camera.fov * Math.PI) / 360);
    let best: number | null = null, score = Infinity;
    this.items.forEach((n, i) => {
      if (this.lit(n) === 0) return;
      v.set(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]);
      const d = v.distanceTo(this.camera.position);
      v.project(this.camera);
      if (v.z > 1) return;
      const r = Math.max(9, (n.r * 1.25 * fov * box.height) / (2 * d)), off = Math.hypot(((v.x + 1) / 2) * box.width - x, ((1 - v.y) / 2) * box.height - y);
      if (off > r) return;
      const s = d + (off / r) * 6;
      if (s < score) { score = s; best = n.id; }
    });
    return best;
  }

  /** Ends a press, however it ended, and gives the camera back. */
  private release(cancelled: boolean) {
    const g = this.grab;
    if (!g) return;
    this.grab = null; // first, because letting the pointer go calls this again
    this.controls.enabled = true;
    this.canvas.style.cursor = "";
    try { if (this.canvas.hasPointerCapture(g.pointer)) this.canvas.releasePointerCapture(g.pointer); } catch { /* the pointer is gone */ }
    if (g.drag) { const i = this.index.get(g.id); this.worker?.postMessage({ type: "drop", i: i ?? -1, pinned: this.pinned.has(g.id) } satisfies ToWorker); }
    else if (!cancelled) this.hooks.pick(g.id, g.more);
    this.ask();
  }

  private listen() {
    const el = this.canvas;
    let empty: { id: number | null; x: number; y: number; pointer: number; more: boolean; moved: boolean } | null = null, hoverAt = 0;
    const plane = new THREE.Plane(), ray = new THREE.Raycaster();
    // A first click may already be moving the camera by the second click.
    let firstClick: {id:number; x:number; y:number; at:number}|null = null;
    let doubleTarget: number|null = null;
    const on = <T extends EventTarget>(target: T, k: string, f: (e: any) => void, o?: AddEventListenerOptions) => { target.addEventListener(k, f, o); this.off.push(() => target.removeEventListener(k, f, o)); };
    // Runs before the controls see the event, so a grabbed item does not turn the view.
    on(el, "pointerdown", (e: PointerEvent) => {
      this.release(true); empty = null;
      if (!e.isPrimary || e.button !== 0) return;
      const more = e.shiftKey || e.ctrlKey || e.metaKey;
      doubleTarget = !more && firstClick && performance.now()-firstClick.at < 320 &&
        Math.hypot(e.clientX-firstClick.x,e.clientY-firstClick.y)<4 ? firstClick.id : null;
      firstClick=null;
      const id = doubleTarget ?? this.under(e);
      // Stars keep their places, so there a drag always turns the view.
      if (id === null || this.opts.fixed) { empty = { id, x: e.clientX, y: e.clientY, pointer: e.pointerId, more, moved: false }; return; }
      this.halt();
      this.controls.enabled = false;
      this.grab = { id, pointer: e.pointerId, x: e.clientX, y: e.clientY, at: performance.now(), more, drag: false };
      // From here on every event of this pointer comes to the canvas, also
      // when it is let go over a panel, a label or outside the window.
      try { el.setPointerCapture(e.pointerId); } catch { /* not possible for made-up events */ }
    }, { capture: true });
    on(el, "pointermove", (e: PointerEvent) => {
      const g = this.grab;
      if (g) {
        if (e.pointerId !== g.pointer) return;
        if (!(e.buttons & 1)) return this.release(true); // it was let go without us hearing of it
        const i = this.index.get(g.id), far = Math.hypot(e.clientX - g.x, e.clientY - g.y);
        if (i === undefined) return this.release(true);
        if (!g.drag) {
          // No hand is quite still during a click. Moving an item takes intent.
          if (far < (e.pointerType === "touch" ? 14 : 9) && !(far > 4 && performance.now() - g.at > 280)) return;
          g.drag = true;
          el.style.cursor = "grabbing";
          plane.setFromNormalAndCoplanarPoint(this.camera.getWorldDirection(v), w.set(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]));
        }
        const box = el.getBoundingClientRect();
        ray.setFromCamera(new THREE.Vector2(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2), this.camera);
        const hit = ray.ray.intersectPlane(plane, w);
        if (hit) { for (const arr of [this.pos, this.goal]) arr.set([hit.x, hit.y, hit.z], i * 3); this.worker?.postMessage({ type: "hold", i, x: hit.x, y: hit.y, z: hit.z } satisfies ToWorker); if (this.worker) this.settling = true; this.ask(); }
        return;
      }
      if (empty && Math.hypot(e.clientX - empty.x, e.clientY - empty.y) > 5) empty.moved = true;
      if (e.buttons || performance.now() - hoverAt < 30) return;
      hoverAt = performance.now();
      const id = this.under(e);
      if (id !== this.look.hover) { el.style.cursor = id === null ? "" : "pointer"; this.hooks.hover(id); }
    });
    on(el, "pointerup", (e: PointerEvent) => {
      if (this.grab?.pointer === e.pointerId) {
        const {id,drag,more}=this.grab;
        if (!drag && !more && !doubleTarget) firstClick={id,x:e.clientX,y:e.clientY,at:performance.now()};
        this.release(false);
      }
      else if (empty?.pointer === e.pointerId) { if (!empty.moved) this.hooks.pick(empty.id, empty.more); empty = null; }
    });
    on(el, "pointercancel", (e: PointerEvent) => { if (this.grab?.pointer === e.pointerId) this.release(true); empty = null; });
    on(el, "lostpointercapture", (e: PointerEvent) => { if (this.grab?.pointer === e.pointerId) this.release(true); });
    // The window can lose the pointer without telling the canvas.
    on(window, "blur", () => this.release(true));
    on(document, "visibilitychange", () => { if (document.hidden) this.release(true); });
    // Moving the graph sideways means looking elsewhere, so it ends a focus.
    on(el, "pointerdown", (e: PointerEvent) => { if (this.focus !== null && (e.button === 2 || (e.button === 0 && this.grab === null && (e.shiftKey || e.ctrlKey || e.metaKey || this.controls.mouseButtons.LEFT === THREE.MOUSE.PAN)))) this.unfocus(); }, { capture: true });
    on(el, "wheel", () => this.halt(), { capture: true, passive: true });
    on(el, "pointerleave", () => { if (!this.grab && this.look.hover !== null) this.hooks.hover(null); });
    on(el, "dblclick", (e: MouseEvent) => { const id = doubleTarget ?? this.under(e); doubleTarget=null; if (id !== null) this.hooks.open(id); });
    on(el, "webglcontextlost", (e: Event) => { e.preventDefault(); this.release(true); this.hooks.lost(); });
  }

  private resize() {
    const r = this.box.getBoundingClientRect();
    if (!r.width || !r.height) return;
    this.size = { w: r.width, h: r.height };
    this.renderer.setSize(r.width, r.height, false);
    this.camera.aspect = r.width / r.height; this.camera.updateProjectionMatrix();
    this.strongMat.resolution.set(r.width, r.height);
    this.ask();
  }

  dispose() {
    this.grab = null; this.flight = null; this.saved = null; this.focus = null; this.controls.enabled = true;
    this.dead = true;
    cancelAnimationFrame(this.raf); clearTimeout(this.upload);
    this.worker?.terminate(); this.ro.disconnect(); this.off.forEach((f) => f()); this.controls.dispose();
    this.clear();
    this.strong.geometry.dispose(); this.strongMat.dispose(); this.material.dispose(); this.paperMat.map?.dispose(); this.paperMat.dispose(); this.sheet?.texture.dispose();
    if (this.floor) { this.floor.geometry.dispose(); (this.floor.material as THREE.Material).dispose(); }
    this.renderer.dispose(); this.renderer.forceContextLoss();
    this.canvas.remove(); this.labels.remove();
  }
}
