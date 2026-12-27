// MindSearch's website. One scene of 104 real sample files that never cuts: cloud, map, graph, wall, strip, logo.
// Everything on the page can be read and used without the scene.
import * as T from "./three.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const mix = (a, b, t) => a + (b - a) * t;
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const hash = (n) => { const s = Math.sin(n * 127.1 + 11.7) * 43758.5453; return s - Math.floor(s); };
const still = matchMedia("(prefers-reduced-motion: reduce)");
const COLOUR = { document: "#6ea8ff", image: "#b592ff", code: "#ff8bc0", spreadsheet: "#5ad396", presentation: "#f7a24a", data: "#ddc85a", web: "#49d1d9", archive: "#95a4c2" };
const KIND = { image: "Images", document: "Documents", code: "Code", spreadsheet: "Spreadsheets", presentation: "Presentations", data: "Data files", web: "Web pages", archive: "Archives" };
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

// ---- What the scene shows. The controls write here, the scene reads.
const view = { found: [], topic: null, kind: null, wake: () => {} };
const press = (group, on) => { for (const b of group.children) b.setAttribute("aria-pressed", String(b === on)); };

{ // Headline: words rise one after the other. Screen readers still get the sentence.
  const h = $("title"), words = h.textContent.split(" ");
  h.setAttribute("aria-label", h.textContent);
  h.replaceChildren(...words.flatMap((w, i) => { const inner = el("i", { textContent: w }); inner.style.setProperty("--i", i); const s = el("span", { className: "w" }, inner); s.ariaHidden = "true"; return [s, " "]; }));
}

// ---- The app: seven pages, light and dark
const PAGES = [
  ["search", "Search", "Every result says why it is there.", "Search results for how to protect a blockchain network, with the reason for each"],
  ["ask", "Ask", "Answers with the file and page beside them.", "An answer about wind turbines quoted from a PDF, with its source"],
  ["graph", "Knowledge graph", "Topics, people and projects in 3D or 2D.", "The 3D knowledge graph with the topic Renewable energy selected"],
  ["explore", "Explore", "Groups, topics and links you did not know about.", "The Explore page with files in space and a list of topics"],
  ["visual", "Visual search", "Describe a photo, or drop one in.", "Pictures found for a bridge over water"],
  ["timeline", "Timeline", "What happened to your files, day by day.", "The timeline with a calendar of the year"],
  ["home", "Start page", "What is new, and where you left off.", "The start page with recent files and connections"],
];
{
  const app = $("app"), tabs = $("tabs"), shot = $("shot"), screen = $("screen");
  let now = 0, dark = false, ticket = 0;
  const src = (i) => `site/shots/${PAGES[i][0]}-${dark ? "dark" : "light"}.webp`;
  const load = (url) => { const im = new Image(); im.src = url; return im.decode().catch(() => {}); };
  const show = async (i, focus) => {
    now = i;
    [...tabs.children].forEach((b, k) => { b.setAttribute("aria-selected", String(k === i)); b.tabIndex = k === i ? 0 : -1; });
    if (focus) tabs.children[i].focus();
    tabs.children[i].scrollIntoView?.({ block: "nearest", inline: "center", behavior: still.matches ? "auto" : "smooth" });
    screen.setAttribute("aria-labelledby", `tab-${i}`);
    const mine = ++ticket; shot.classList.add("swap");
    await Promise.all([load(src(i)), new Promise((r) => setTimeout(r, 160))]);
    if (mine === ticket) { shot.src = src(i); shot.alt = PAGES[i][3]; shot.classList.remove("swap"); }
  };
  PAGES.forEach(([, name, text], i) => {
    const b = el("button", { type: "button", id: `tab-${i}`, onclick: () => show(i) }, el("b", { textContent: name }), el("span", { textContent: text }));
    b.setAttribute("role", "tab"); b.setAttribute("aria-controls", "screen"); b.setAttribute("aria-selected", String(i === 0)); b.tabIndex = i ? -1 : 0;
    tabs.append(b);
  });
  shot.alt = PAGES[0][3]; screen.setAttribute("aria-labelledby", "tab-0");
  tabs.addEventListener("keydown", (e) => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key], end = { Home: 0, End: PAGES.length - 1 }[e.key];
    if (step === undefined && end === undefined) return;
    e.preventDefault(); show(end ?? (now + step + PAGES.length) % PAGES.length, true);
  });
  $("theme").addEventListener("click", async (e) => {
    const button = e.currentTarget, r = button.getBoundingClientRect(), a = app.getBoundingClientRect();
    dark = !dark; await load(src(now));
    const turn = () => { app.classList.toggle("night", dark); button.setAttribute("aria-pressed", String(dark)); button.lastElementChild.textContent = dark ? "Turn the lights on" : "Turn the lights off"; ++ticket; shot.src = src(now); shot.classList.remove("swap"); };
    
    document.documentElement.style.setProperty("--x", `${r.left + r.width / 2 - a.left}px`); document.documentElement.style.setProperty("--y", `${r.top + r.height / 2 - a.top}px`);
    if (document.startViewTransition && !still.matches) document.startViewTransition(turn); else turn();
  });
  const lean = () => { const r = screen.getBoundingClientRect(); if (r.bottom > -50 && r.top < innerHeight + 200) screen.style.setProperty("--tilt", still.matches ? 0 : clamp((r.top - innerHeight * 0.32) / (innerHeight * 0.7)).toFixed(3)); };
  addEventListener("scroll", lean, { passive: true }); lean();
}

// ---- Privacy: the answer is the headline
{
  const ACTS = [
    ["search your files", "Nothing.", ""], ["ask with quotes", "Nothing.", ""], ["explore the graph", "Nothing.", ""],
    ["search the web", "The words you searched for, and your filters.", "The search service"],
    ["download a model", "A request for the model files.", "Hugging Face"],
    ["ask with Ollama", "Your question and the passages, to an address on your own network.", "Your Ollama"],
    ["ask with OpenAI or Mistral", "That question, the chosen passages and the file names. You confirm each time.", "The provider you chose"],
  ];
  const acts = $("acts"), sent = $("sent"), wire = $("wire"), dest = $("dest");
  ACTS.forEach(([name, what, to], i) => acts.append(el("button", { type: "button", textContent: name, onclick: (e) => {
    press(acts, e.currentTarget); sent.textContent = what; sent.classList.toggle("long", !!to); dest.textContent = to || "Nobody"; wire.dataset.on = to ? "1" : "0";
    sent.classList.remove("go"); void sent.offsetWidth; sent.classList.add("go");
  } })));
  press(acts, acts.firstElementChild);
}

// ---- The download button follows what is really published
{
  const REPO = "LoganthP/MindSearch", button = $("download"), label = button.querySelector("span"), note = $("download-note");
  fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { accept: "application/vnd.github+json" } }).then(async (r) => {
    if (r.status === 404) {
      button.href = `https://github.com/${REPO}#-quick-start`; label.textContent = "Get it from GitHub";
      note.textContent = "The Windows installer is not published yet. Until it is, you can run MindSearch from its source.";
      document.querySelector(".get details").open = true; return;
    }
    const rel = r.ok && await r.json(), file = rel && rel.assets.find((a) => /\.exe$/i.test(a.name));
    if (!file) return;
    label.textContent = "Download for Windows"; button.href = file.browser_download_url;
    note.textContent = `Version ${rel.tag_name.replace(/^v/, "")}, ${Math.round(file.size / 1e6)} MB. For Windows 10 and 11, 64-bit. The installer is not signed, so Windows may ask you to confirm.`;
    for (const a of document.querySelectorAll("[data-get]")) { a.textContent = "Download for Windows"; a.href = file.browser_download_url; }
  }).catch(() => {});
  $("copy").addEventListener("click", async (e) => { const b = e.currentTarget; try { await navigator.clipboard.writeText($("code").textContent); b.textContent = "Copied"; } catch { getSelection().selectAllChildren($("code")); b.textContent = "Selected"; } setTimeout(() => (b.textContent = "Copy"), 1800); });
}

// ---- The library: search it, follow its links
const lib = await (await fetch("site/library.json")).json();
const FILES = lib.files, F = FILES.length, N = F + lib.ents.length;
{
  const q = $("q"), tries = $("tries"), how = $("how"), clear = $("clear"), found = $("found"), start = how.textContent;
  const stem = (w) => w.replace(/(ings?|ed|es|s)$/, ""), words = (s) => (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).map(stem);
  const SMALL = new Set(["a", "an", "the", "of", "my", "for", "and", "to", "in", "on", "with", "i", "is", "that", "how", "what", "from", "file", "about"].map(stem));
  const docs = FILES.map((f) => ({ name: words(f.n), text: words(f.t) })), df = new Map();
  for (const d of docs) for (const w of new Set([...d.name, ...d.text])) df.set(w, (df.get(w) || 0) + 1);
  const byWords = (s) => {
    const ask = words(s).filter((w) => w && !SMALL.has(w)); if (!ask.length) return [];
    return docs.map((d, i) => { let p = 0, n = 0; for (const w of ask) { const c = d.text.filter((x) => x === w).length + 3 * d.name.filter((x) => x === w || (w.length > 2 && x.startsWith(w))).length; if (c) { n++; p += Math.log(1 + F / (df.get(w) || 1)) * (c / (c + 1)); } } return { i, p: p * n, n }; })
      .filter((x) => x.n >= Math.ceil(ask.length / 2)).sort((a, b) => b.p - a.p).slice(0, 3)
      .map(({ i }) => { const f = FILES[i], at = ask.map((w) => f.t.toLowerCase().indexOf(w)).filter((v) => v >= 0)[0] ?? 0, from = at < 40 ? 0 : f.t.indexOf(" ", at - 40) + 1; return { i, w: "Has the words you typed", p: f.c === "image" && !f.t ? "" : (from ? "…" : "") + f.t.slice(from, from + 110).trim() + "…" }; });
  };
  const show = (text, own) => {
    const saved = lib.qs.find((x) => x.q === text.trim().toLowerCase()), hits = saved ? saved.r : byWords(text), any = !!text.trim();
    clear.hidden = !text; for (const b of tries.children) b.setAttribute("aria-pressed", String(b.textContent === text));
    view.found = any ? hits.map((h) => h.i) : [];
    found.replaceChildren(...(any ? hits : []).map((h) => { const f = el("figure", {}, el("strong", { textContent: FILES[h.i].n }), el("em", { textContent: h.w })); if (h.p) f.append(el("q", { textContent: h.p })); return f; }));
    how.textContent = !any ? start : saved ? "This is what the app finds in its sample library, recorded from version 1.2.0." : hits.length ? "For your own words, this page only compares words. The app also compares meaning and pictures." : "No sample file has these words. This page only compares words, while the app also compares meaning. Try an example.";
    view.wake();
  };
  let touched = false, timer;
  const mine = () => { touched = true; clearTimeout(timer); };
  q.addEventListener("focus", mine); q.addEventListener("input", () => { mine(); clearTimeout(timer); timer = setTimeout(() => show(q.value), 180); });
  $("find").addEventListener("submit", (e) => { e.preventDefault(); mine(); show(q.value); });
  clear.addEventListener("click", () => { mine(); q.value = ""; show(""); q.focus(); });
  for (const { q: text } of lib.qs) tries.append(el("button", { type: "button", textContent: text, onclick: () => { mine(); q.value = text; show(text); } }));
  // Once, by itself, so that nobody has to guess what the field does.
  const demo = lib.qs.find((x) => x.q.startsWith("night city")).q;
  const type = (n) => { if (touched) return; q.value = demo.slice(0, n); if (n < demo.length) timer = setTimeout(() => type(n + 1), 42); else timer = setTimeout(() => show(demo), 260); };
  if (still.matches) { q.value = demo; show(demo); } else timer = setTimeout(() => { if (scrollY < innerHeight / 3) type(1); }, 1900);

  const picks = $("picks"), lines = $("lines");
  const choose = (p, b) => {
    press(picks, b); view.topic = p; view.wake();
    lines.replaceChildren(...p.l.map((x, i) => { const li = el("li", {}, el("p", { textContent: `“${x.q}”` }), el("span", { textContent: x.f + (x.pg ? `, page ${x.pg}` : x.ln ? `, line ${x.ln}` : "") })); li.style.setProperty("--i", i); return li; }));
  };
  for (const p of lib.prov) picks.append(el("button", { type: "button", textContent: p.n, onclick: (e) => choose(p, e.currentTarget) }));
  choose(lib.prov[0], picks.firstElementChild);

  const kinds = $("kinds");
  for (const k of Object.keys(KIND)) {
    const b = el("button", { type: "button", onclick: () => { view.kind = view.kind === k ? null : k; press(kinds, view.kind ? b : null); view.wake(); } }, KIND[k], el("b", { textContent: FILES.filter((f) => f.c === k).length }));
    b.style.setProperty("--c", COLOUR[k]); b.setAttribute("aria-pressed", "false"); kinds.append(b);
  }
}

// ---- The scene
let renderer;
try { renderer = new T.WebGLRenderer({ canvas: $("space"), antialias: true, powerPreference: "high-performance" }); } catch { document.documentElement.classList.add("flat"); $("page").style.transform = "translateY(-50%)"; }
if (renderer) {
  const NIGHT = rgb("#070b14"), BACK = 40, FOV = 35;
  renderer.setClearColor(0x070b14, 1);
  let sharp = Math.min(devicePixelRatio || 1, 2);
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(FOV, 1, 1, 200);
  camera.position.z = BACK;

  // Cards: one draw call. Each has a place, a turn, a size, a colour and how flat, dim and round it is.
  const geo = new T.InstancedBufferGeometry();
  geo.setAttribute("position", new T.BufferAttribute(new Float32Array([-.5, -.5, 0, .5, -.5, 0, .5, .5, 0, -.5, .5, 0]), 3)); geo.setIndex([0, 1, 2, 0, 2, 3]);
  const live = {};
  for (const [name, size] of [["aPos", 3], ["aRot", 3], ["aSize", 2], ["aLook", 3], ["aCol", 3]]) { const a = new T.InstancedBufferAttribute(new Float32Array(N * size), size); a.setUsage(T.DynamicDrawUsage); geo.setAttribute(name, a); live[name] = a; }
  const cell = new Float32Array(N * 2); for (let i = 0; i < F; i++) { cell[i * 2] = i % 12; cell[i * 2 + 1] = Math.floor(i / 12); }
  geo.setAttribute("aCell", new T.InstancedBufferAttribute(cell, 2)); geo.instanceCount = N;
  const uni = { map: { value: null }, ready: { value: 0 }, shade: { value: new T.Vector3(0, 1, 0) }, night: { value: new T.Vector3(...NIGHT) } };
  const cards = new T.Mesh(geo, new T.ShaderMaterial({
    uniforms: uni, side: T.DoubleSide, alphaToCoverage: true,
    vertexShader: `attribute vec3 aPos, aRot, aLook, aCol; attribute vec2 aSize, aCell; varying vec2 vUv, vP, vSize, vCell; varying vec3 vLook, vCol; varying float vLight, vDeep, vX;
      mat3 rx(float a){float c=cos(a),s=sin(a);return mat3(1,0,0,0,c,s,0,-s,c);} mat3 ry(float a){float c=cos(a),s=sin(a);return mat3(c,0,-s,0,1,0,s,0,c);} mat3 rz(float a){float c=cos(a),s=sin(a);return mat3(c,s,0,-s,c,0,0,0,1);}
      void main(){ mat3 m = ry(aRot.y)*rx(aRot.x)*rz(aRot.z); vUv=position.xy+.5; vSize=aSize; vP=position.xy*aSize; vCell=aCell; vLook=aLook; vCol=aCol;
        vec3 n=m*vec3(0,0,1); vLight=.62+.38*abs(dot(n,normalize(vec3(.25,.35,1.))));
        vec4 v=modelViewMatrix*vec4(aPos+m*vec3(vP,0.),1.); vDeep=-v.z; gl_Position=projectionMatrix*v; vX=gl_Position.x/gl_Position.w; }`,
    fragmentShader: `uniform sampler2D map; uniform float ready; uniform vec3 shade, night; varying vec2 vUv, vP, vSize, vCell; varying vec3 vLook, vCol; varying float vLight, vDeep, vX;
      void main(){ vec2 h=vSize*.5; float r=vLook.z*min(vSize.x,vSize.y); vec2 q=abs(vP)-h+r; float d=length(max(q,0.))+min(max(q.x,q.y),0.)-r; float a=1.-smoothstep(-fwidth(d),fwidth(d)*.2,d); if(a<.02) discard;
        vec2 u=gl_FrontFacing?vUv:vec2(1.-vUv.x,vUv.y); vec3 t=texture2D(map,vec2((vCell.x+mix(.004,.996,u.x))/12.,1.-(vCell.y+1.-mix(.004,.996,u.y))/9.)).rgb;
        vec3 c=mix(t,vCol,max(vLook.x,1.-ready)); if(!gl_FrontFacing) c=mix(vCol*.8,c,vLook.x); c*=mix(vLight,1.,vLook.x);
        float dim=max(vLook.y,shade.z*(1.-smoothstep(shade.x,shade.y,vX))); float fog=smoothstep(44.,84.,vDeep)*.85; gl_FragColor=vec4(mix(c,night,clamp(max(dim,fog),0.,1.)),a); }`,
  }));
  cards.frustumCulled = false; scene.add(cards);

  // Threads between cards, drawn as thin strips so that they can have a width.
  const EDGES = [...lib.near.map((e) => [...e, 0]), ...lib.edges.map((e) => [...e, 1])], E = EDGES.length;
  const lg = new T.BufferGeometry(), lp = new T.BufferAttribute(new Float32Array(E * 12), 3), lc = new T.BufferAttribute(new Float32Array(E * 16), 4), li = [];
  for (let i = 0; i < E; i++) li.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 1, i * 4 + 3, i * 4 + 2);
  lp.setUsage(T.DynamicDrawUsage); lc.setUsage(T.DynamicDrawUsage); lg.setAttribute("position", lp); lg.setAttribute("tint", lc); lg.setIndex(li);
  const threads = new T.Mesh(lg, new T.ShaderMaterial({ transparent: true, depthWrite: false, side: T.DoubleSide, vertexShader: "attribute vec4 tint; varying vec4 v; void main(){ v=tint; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }", fragmentShader: "varying vec4 v; void main(){ gl_FragColor=v; }" }));
  threads.frustumCulled = false; threads.renderOrder = 2; scene.add(threads);

  // Dust, for depth
  const D = 700, dp = new Float32Array(D * 3); for (let i = 0; i < D; i++) { dp[i * 3] = (hash(i) - .5) * 130; dp[i * 3 + 1] = (hash(i + .3) - .5) * 80; dp[i * 3 + 2] = -50 + hash(i + .7) * 76; }
  const dg = new T.BufferGeometry(); dg.setAttribute("position", new T.BufferAttribute(dp, 3));
  const dust = new T.Points(dg, new T.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { px: { value: 1 } }, vertexShader: "uniform float px; varying float a; void main(){ vec4 v=modelViewMatrix*vec4(position,1.); a=clamp(1.-(-v.z-20.)/80.,.12,.75); gl_PointSize=px*70./-v.z; gl_Position=projectionMatrix*v; }", fragmentShader: "varying float a; void main(){ float d=length(gl_PointCoord-.5); if(d>.5) discard; gl_FragColor=vec4(.55,.68,.95,a*smoothstep(.5,.2,d)); }" }));
  dust.frustumCulled = false; scene.add(dust);

  const max = renderer.capabilities.maxTextureSize, pic = new Image(); pic.src = "site/files.webp";
  pic.decode().then(() => {
    let img = pic; if (max < 3840) { img = el("canvas", { width: max, height: Math.round(max * 9 / 16) }); img.getContext("2d").drawImage(pic, 0, 0, img.width, img.height); }
    const t = new T.Texture(img); t.minFilter = T.LinearMipmapLinearFilter; t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); t.needsUpdate = true; uni.map.value = t; view.wake();
  }).catch(() => {});

  // ---- Six arrangements. Each writes one card: x y z, rx ry rz, w h, flat dim round, r g b
  const H = 2 * BACK * Math.tan((FOV * Math.PI) / 360);
  let W = H, wide = true, vw = 1, vh = 1, t = 0;
  const mouse = { x: 0, y: 0, ex: 0, ey: 0, px: -1e4, py: -1e4, on: false };
  const own = FILES.map((f) => rgb(COLOUR[f.c])), ENT = { person: "#ffc48a", topic: "#3ad4f0", project: "#dfe6f6", technology: "#ffb03b", concept: "#a796ff" }, entCol = lib.ents.map((e) => rgb(ENT[e[1]] || "#8fa3cc"));
  const r1 = Array.from({ length: N }, (_, i) => hash(i + 1)), r2 = r1.map((_, i) => hash(i + 501)), r3 = r1.map((_, i) => hash(i + 907));
  const pick = Array.from({ length: F }, () => ({ e: 0, x: 0, y: 0, w: 1 })), lift = new Float32Array(F), fade = new Float32Array(F), bright = new Float32Array(N), focus = [0, 0, 0];
  const slot = (rank) => (wide ? (rank === 0 ? [W * .235, H * .2, H * .5] : [W * .235 + (rank === 1 ? -1 : 1) * H * .13, -H * .262, H * .235]) : rank === 0 ? [0, -H * .265, Math.min(W * .74, H * .29)] : null);
  const put = (o, x, y, z, rx, ry, rz, w, h, flat, dim, round, c) => { o[0] = x; o[1] = y; o[2] = z; o[3] = rx; o[4] = ry; o[5] = rz; o[6] = w; o[7] = h; o[8] = flat; o[9] = dim; o[10] = round; o[11] = c[0]; o[12] = c[1]; o[13] = c[2]; };
  const spin = (p, a, b) => { const c = Math.cos(a), s = Math.sin(a), x = p[0] * c + p[2] * s, z = -p[0] * s + p[2] * c, cb = Math.cos(b), sb = Math.sin(b); return [x, p[1] * cb - z * sb, p[1] * sb + z * cb]; };
  // The app's mark, an M with a search diamond, laid with one tile for each file
  const MARK = [];
  { const lay = (pts, n, w, len) => { const L = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1])), all = L.reduce((a, b) => a + b);
      for (let k = 0; k < n; k++) { let d = ((k + .5) / n) * all, j = 0; while (d > L[j] && j < L.length - 1) d -= L[j++]; const [x, y] = pts[j], [u, v] = pts[j + 1], f = d / L[j], X = mix(x, u, f), Y = mix(y, v, f), c = clamp((X - 22) / 84);
        MARK.push({ x: X - 64, y: 61 - Y, a: Math.atan2(-(v - y), u - x) - Math.PI / 2, w, h: (all / n) * len, c: c < .5 ? rgb("#3ad4f0").map((q, i) => mix(q, rgb("#5893ff")[i], c * 2)) : rgb("#5893ff").map((q, i) => mix(q, rgb("#a796ff")[i], c * 2 - 1)) }); } };
    const ring = 16; lay([[22, 98], [22, 42], [64, 80]], (F - ring) / 2, 11, .8); const right = MARK.length; lay([[64, 80], [106, 42], [106, 98]], F - ring - right, 11, .8); lay([[64, 21], [78, 35], [64, 49], [50, 35], [64, 21]], ring, 4.6, .76); }
  let born = 0;
  const places = [
    (i, o) => { // the cloud, and the files that answer
      if (i >= F) return put(o, 0, 0, -30, 0, 0, 0, 0, 0, 1, 0, .5, entCol[i - F]);
      const cx = wide ? W * .2 : 0, cy = wide ? 0 : -H * .25, R = (wide ? 6 : 3.5) + r1[i] * (wide ? 17 : 10), a = r2[i] * 6.283 + t * (.035 + .05 * (1 - r1[i])), size = (wide ? 3.7 : 2.1) * (.75 + r3[i] * .5);
      const intro = still.matches ? 1 : 1 - (1 - clamp((born - .1 - r3[i] * .5) / 1.6)) ** 4, away = busy, P = pick[i], e = ease(P.e);
      let x = cx + Math.cos(a) * R * (1 + away * .35) * intro, y = cy + ((hash(i + 77) - .5) * H * (wide ? 1.15 : .62) + Math.sin(a * 2 + r3[i] * 6) * 1.2) * intro, z = (Math.sin(a) * R * .9 - 10) * intro - away * 14 - (1 - intro) * 60;
      const back = [x, y, z, Math.sin(t * .5 + r3[i] * 9) * .25, Math.cos(a) * -.55 + Math.sin(t * .4 + r1[i] * 7) * .2, (r2[i] - .5) * .5, size, size * .75, 0, wide ? away * .76 : Math.max(away * .8, clamp((y + H * .1) / 2) * .8), .055];
      const T0 = [P.x, P.y, 0, mouse.ey * -.12, mouse.ex * .18, 0, P.w, P.w * .75, 0, 0, .045];
      for (let k = 0; k < 11; k++) o[k] = mix(back[k], T0[k], e); o[2] += Math.sin(e * Math.PI) * 7; o[4] += Math.sin(e * Math.PI) * .8;
      o[11] = own[i][0]; o[12] = own[i][1]; o[13] = own[i][2];
    },
    (i, o) => { // the map of meaning, as the app lays it out
      if (i >= F) return put(o, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, .5, entCol[i - F]);
      const k = (wide ? W * .585 : W * .98) / 136, at = FILES[i].at, p = spin(at, -.5 + local[1] * .75 + mouse.ex * .3, .12 + mouse.ey * .2), w = wide ? 2 : 1.3, g = 1 + bright[i] * .9;
      put(o, p[0] * k + (wide ? W * .16 : 0), p[1] * k * 1.45 + (wide ? H * .04 : -H * .16), p[2] * k + bright[i] * 3, 0, 0, 0, w * g, w * .75 * g, 0, 0, .05, own[i]);
    },
    (i, o) => { // the graph
      const k = (wide ? H * 1.02 : H * .62) / 80, L = lib.lay[i], p = spin([L[0] - focus[0], L[1] - focus[1], L[2] - focus[2]], .3 + local[2] * .6 + mouse.ex * .3, mouse.ey * .2), b = bright[i];
      let x = p[0] * k + (wide ? -W * .24 : 0), y = p[1] * k + (wide ? 0 : H * .25), z = p[2] * k - 13 + b * 6; const dim = (1 - b) * .56;
      const T1 = view.topic, n = T1 ? T1.l.findIndex((l) => l.i === i) : -1;
      if (n >= 0 || (T1 && i === T1.e)) { // the chosen one comes to the middle, its files stand around it
        const m = T1.l.length, a = m === 1 ? 0 : n / (m - 1) - .5, g = ease(clamp(b)), u = wide ? 1 : .5;
        x = mix(x, (wide ? -W * .24 : 0) + (n < 0 ? 0 : a * 10.8 * u), g); y = mix(y, (wide ? -H * .04 : H * .3) + (n < 0 ? -3.4 * u : (3.2 - Math.abs(a) * 3.4) * u), g); z = mix(z, 4 + (n < 0 ? .5 : 0), g);
      }
      if (i < F) { const w = (wide ? 1.55 : 1) * (1 + b * (wide ? 1.8 : 1.7)); put(o, x, y, z, 0, 0, 0, w, w * .75, 0, dim, .06, own[i]); }
      else { const d = (.55 + lib.ents[i - F][2] * .045) * (1 + b * 1.7) * (wide ? 1 : .75); put(o, x, y, z, 0, 0, 0, d, d, 1, dim * .7, .5, entCol[i - F]); }
    },
    (i, o) => { // a wall behind the page
      if (i >= F) return put(o, 0, 0, -20, 0, 0, 0, 0, 0, 1, 0, .5, entCol[i - F]);
      const c = i % 13, r = Math.floor(i / 13), a = -.5, x = (c - 6) * 5.1 + ((local[3] * 6 + t * .25) % 5.1), y = (3.5 - r) * 3.95;
      put(o, x * Math.cos(a) + (wide ? 6 : 0), y, x * Math.sin(a) * -1 - 22, 0, a * -1, 0, 4.6, 3.45, 0, wide ? .66 : .86, .05, own[i]);
    },
    (i, o) => { // the strip: one bar for each file
      if (i >= F) return put(o, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, .5, entCol[i - F]);
      const step = (W * (wide ? .914 : .92)) / F, up = lift[i], h = H * (wide ? .19 + .13 * r1[i] : .12 + .1 * r1[i]) * (1 + up * .85);
      put(o, (i - (F - 1) / 2) * step, (wide ? -H * .055 : H * .08) + Math.sin(t * 1.1 + i * .16) * .12, 0, 0, 0, 0, step * (wide ? .62 : .6), h, 1, fade[i] * .72, .5, own[i]);
    },
    (i, o) => { // the logo, built from the same files
      if (i >= F) return put(o, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, .5, entCol[i - F]);
      const m = MARK[i], u = (wide ? H * .68 : H * .33) / 86, wave = still.matches ? 0 : Math.max(0, Math.sin(t * 1.4 - i * .06)) ** 6;
      put(o, m.x * u + (wide ? W * .235 : 0) + mouse.ex * .8, m.y * u + (wide ? 0 : H * .22), wave * 1.4, mouse.ey * .15, mouse.ex * .3, m.a, m.w * u * (1 + wave * .22), m.h * u, 1, 0, .3, m.c);
    },
  ];

  // ---- Scroll: a section takes over while it comes up from below
  const films = [...document.querySelectorAll("[data-scene]")], local = new Float32Array(6), page = $("page"), bar = document.querySelector(".bar");
  let s = 0, goal = 0, busy = 0, seen = true;
  const read = () => {
    let v = 0; seen = false;
    films.forEach((f, k) => { const r = f.getBoundingClientRect(); if (k) v += clamp(1 - r.top / vh); local[k] = clamp((vh - r.top) / (r.height + vh)); if (r.top < vh && r.bottom > 0) seen = true; });
    goal = v; bar.classList.toggle("over", scrollY > vh * .6);
  };
  const size = () => {
    vw = innerWidth; vh = innerHeight; wide = vw / vh > 1 && vw > 860; W = H * (vw / vh); camera.aspect = vw / vh; camera.updateProjectionMatrix();
    renderer.setPixelRatio(sharp); renderer.setSize(vw, vh, false); dust.material.uniforms.px.value = sharp; read(); view.wake();
  };
  addEventListener("scroll", () => { read(); view.wake(); }, { passive: true }); addEventListener("resize", size);
  addEventListener("pointermove", (e) => { if (e.pointerType === "touch") return; mouse.x = e.clientX / vw - .5; mouse.y = e.clientY / vh - .5; mouse.px = e.clientX; mouse.py = e.clientY; mouse.on = !(e.target instanceof Element && e.target.closest("a,button,input,li,.cover,details")); view.wake(); }, { passive: true });
  document.addEventListener("pointerleave", () => { mouse.on = false; mouse.px = -1e4; });

  // ---- Names beside things
  const labels = $("labels"), pool = [], tip = $("tip"), found = $("found");
  const v3 = new T.Vector3(), toScreen = (x, y, z) => { v3.set(x, y, z).project(camera); return [(v3.x * .5 + .5) * vw, (.5 - v3.y * .5) * vh]; };
  const now = new Float32Array(N * 14), A = new Float32Array(14), B = new Float32Array(14);
  const near = (k) => clamp(1 - Math.abs(s - k) * 2.4);
  const nameThings = () => {
    const list = [], a1 = near(1), a2 = near(2);
    if (a1 > 0) for (const g of lib.groups) { let x = 0, y = -1e9, z = 0; for (const i of g.f) { x += now[i * 14]; y = Math.max(y, now[i * 14 + 1]); z += now[i * 14 + 2]; } list.push([g.n, x / g.f.length, y + 1.7, z / g.f.length, a1, 0]); }
    if (a2 > 0 && view.topic) {
      const add = (i, name, on) => list.push([name, now[i * 14], now[i * 14 + 1] - now[i * 14 + 7] / 2 - .55, now[i * 14 + 2], a2, on]);
      add(view.topic.e, view.topic.n, 1);
      if (wide) lib.ents.forEach((e, k) => { if (e[2] >= 6) add(F + k, e[0], 0); });
    }
    const boxes = []; let n = 0;
    if (a2 > 0 && view.topic) for (const l of view.topic.l) { const o = l.i * 14, [x, y] = toScreen(now[o], now[o + 1], now[o + 2]); boxes.push([x, y, (now[o + 6] / W) * vw * 1.15, (now[o + 7] / H) * vh * 1.15]); }
    for (const [name, x, y, z, a, on] of list) {
      const [at, py] = toScreen(x, y, z), w = name.length * 8 + 20; if (at < 4 || at > vw - 4) continue;
      const px = clamp(at, w / 2 + 6, vw - w / 2 - 6);
      if (py < 60 || py > vh || boxes.some((b) => Math.abs(b[0] - px) < (b[2] + w) / 2 && Math.abs(b[1] - py) < ((b[3] || 27) + 27) / 2)) continue;
      if (wide && !on && (s < 1.5 ? px - w / 2 < vw * .44 && py > vh * .45 : px + w / 2 > vw * .54)) continue; // keep off the text
      boxes.push([px, py, w]); const e = pool[n] || (pool[n] = labels.appendChild(el("span"))); n++;
      if (e.textContent !== name) e.textContent = name; e.className = on ? "on" : ""; e.style.opacity = a; e.style.transform = `translate(${px.toFixed(1)}px,${py.toFixed(1)}px) translate(-50%,-50%)`;
    }
    for (; n < pool.length; n++) pool[n].style.opacity = 0;
  };
  let over = -1;
  const pointAt = () => {
    over = -1;
    if (mouse.on) {
      if (near(4) > .5 && Math.abs(mouse.py - vh * .555) < vh * .24) { const step = (vw * (wide ? .914 : .92)) / F, i = Math.round((mouse.px - vw / 2) / step + (F - 1) / 2); if (i >= 0 && i < F) over = i; }
      else if (near(1) > .5 || near(2) > .5) { let best = 1e9; for (let i = 0; i < N; i++) { const o = i * 14; if (!now[o + 6]) continue; const [x, y] = toScreen(now[o], now[o + 1], now[o + 2]), d = Math.hypot(x - mouse.px, y - mouse.py), reach = Math.max(16, (now[o + 6] / W) * vw * .6); if (d < reach && d - now[o + 2] * 4 < best) { best = d - now[o + 2] * 4; over = i; } } }
    }
    tip.hidden = over < 0; if (over < 0) return;
    const f = FILES[over], name = f ? f.n : lib.ents[over - F][0]; if (tip.dataset.n !== name) { tip.dataset.n = name; tip.replaceChildren(name, el("small", { textContent: f ? f.d : lib.ents[over - F][1] })); }
    const x = Math.min(mouse.px + 16, vw - tip.offsetWidth - 10), y = Math.min(mouse.py + 18, vh - tip.offsetHeight - 10); tip.style.transform = `translate(${x}px,${y}px)`;
  };
  const captions = () => {
    const a = clamp(1 - s * 3.2);
    [...found.children].forEach((f, k) => {
      const i = view.found[k], P = pick[i], q = slot(k); if (!q || !P) { f.classList.remove("in"); return; }
      const [x, y] = toScreen(q[0] - q[2] / 2, q[1] - q[2] * .375, 0), [x2] = toScreen(q[0] + q[2] / 2, 0, 0);
      f.classList.toggle("in", P.e > .8 && a > .6); f.style.width = `${x2 - x}px`; f.style.transform = `translate(${x}px,${y + 12}px)`;
    });
  };

  // ---- One frame
  let last = 0, asleep = true, slow = 0, frames = 0;
  const frame = (ms) => {
    asleep = true;
    const dt = Math.min(.05, (ms - last) / 1000 || .016), calm = still.matches; last = ms;
    if (!seen || document.hidden) { renderer.domElement.style.visibility = "hidden"; labels.style.visibility = "hidden"; tip.hidden = true; return; }
    renderer.domElement.style.visibility = labels.style.visibility = "";
    if (!calm) t += dt; born += dt;
    const go = (r) => (calm ? 1 : 1 - Math.exp(-dt * r));
    s = mix(s, goal, go(9)); if (Math.abs(s - goal) < .0005) s = goal;
    mouse.ex = mix(mouse.ex, calm ? 0 : mouse.x, go(4)); mouse.ey = mix(mouse.ey, calm ? 0 : mouse.y, go(4));
    uni.ready.value = uni.map.value ? mix(uni.ready.value, 1, go(5)) : 0;
    busy = mix(busy, view.found.length ? 1 : 0, go(4));
    for (let i = 0; i < F; i++) {
      const k = view.found.indexOf(i), P = pick[i], q = k >= 0 && k < 3 ? slot(k) : null;
      if (q) { const j = P.e < .02 ? 1 : go(7); P.x = mix(P.x, q[0], j); P.y = mix(P.y, q[1], j); P.w = mix(P.w, q[2], j); }
      P.e = calm ? (q ? 1 : 0) : clamp(P.e + (q ? dt / (.85 + k * .12) : -dt / .7));
      const d = over >= 0 && s > 3.5 && s < 4.5 ? i - over : 99, on = view.kind && FILES[i].c === view.kind;
      lift[i] = mix(lift[i], Math.max(on ? .75 : 0, Math.exp((-d * d) / 9)), go(12)); fade[i] = mix(fade[i], view.kind && !on ? 1 : 0, go(8));
    }
    const T1 = view.topic; if (T1) for (let k = 0; k < 3; k++) focus[k] = mix(focus[k], lib.lay[T1.e][k] * .55, go(4));
    for (let i = 0; i < N; i++) bright[i] = mix(bright[i], s > 1.5 ? (T1 && (i === T1.e || T1.l.some((l) => l.i === i)) ? 1 : i === over ? .5 : 0) : i === over ? 1 : 0, go(8));

    const k = Math.min(4, Math.floor(s)), f = s - k, both = f > .0005;
    for (let i = 0; i < N; i++) {
      places[k](i, A);
      if (both) {
        places[k + 1](i, B); const late = k === 3 ? (i / F) * .45 : r3[i] * .45, e = ease(clamp((f * 1.45 - late) / 1)), hop = Math.sin(e * Math.PI);
        if (A[6] && !B[6]) { B[0] = A[0]; B[1] = A[1]; B[2] = A[2]; } else if (!A[6] && B[6]) { A[0] = B[0]; A[1] = B[1]; A[2] = B[2]; }
        for (let c = 0; c < 14; c++) A[c] = mix(A[c], B[c], e); if (!calm) { A[2] += hop * (2 + r1[i] * 7); A[4] += hop * (r2[i] - .5) * 3; A[5] += hop * (r1[i] - .5) * 1.6; }
      }
      now.set(A, i * 14);
      live.aPos.array.set(A.subarray(0, 3), i * 3); live.aRot.array.set(A.subarray(3, 6), i * 3); live.aSize.array.set(A.subarray(6, 8), i * 2); live.aLook.array.set(A.subarray(8, 11), i * 3); live.aCol.array.set(A.subarray(11, 14), i * 3);
    }
    for (const n in live) live[n].needsUpdate = true;
    // Text side stays dark: left for most scenes, right for the graph
    const left = wide ? clamp(1 - Math.abs(s - 2) * 1.6) : 1; uni.shade.value.set(s > 1.5 && s < 2.5 ? -3 : -.06, s > 1.5 && s < 2.5 ? -2 : .2, wide ? (s < 1 ? 1 - s : s > 2.6 && s < 3.6 ? clamp((s - 2.6) * 3) * clamp((3.6 - s) * 3) : 0) * (1 - left) : 0);

    const w0 = near(1), w1 = near(2); threads.visible = w0 + w1 > 0;
    if (threads.visible) {
      const pa = lp.array, ca = lc.array;
      EDGES.forEach(([a, b, set], i) => {
        const o = a * 14, q = b * 14, hot = set && T1 && (a === T1.e || b === T1.e) && bright[a] > .3 && bright[b] > .3, dx = now[q] - now[o], dy = now[q + 1] - now[o + 1], len = Math.hypot(dx, dy) || 1, th = hot ? .085 : .022, nx = (-dy / len) * th, ny = (dx / len) * th, al = set ? w1 * (hot ? 1 : .34) : w0 * .7;
        pa.set([now[o] + nx, now[o + 1] + ny, now[o + 2] - .1, now[o] - nx, now[o + 1] - ny, now[o + 2] - .1, now[q] + nx, now[q + 1] + ny, now[q + 2] - .1, now[q] - nx, now[q + 1] - ny, now[q + 2] - .1], i * 12);
        for (let j = 0; j < 4; j++) { ca[i * 16 + j * 4] = hot ? .23 : .52; ca[i * 16 + j * 4 + 1] = hot ? .83 : .6; ca[i * 16 + j * 4 + 2] = hot ? .94 : .86; ca[i * 16 + j * 4 + 3] = al; }
      });
      lp.needsUpdate = lc.needsUpdate = true;
    }
    dust.rotation.y = s * .22 + mouse.ex * .06; dust.position.y = s * 1.6 + mouse.ey;
    { const m = clamp((s - 2.45) / .5), z = ease(m); page.style.transform = wide ? `translateY(-50%) perspective(1600px) translate3d(${(1 - z) * 30}vw,0,${(1 - z) * -900}px) rotateY(${mix(-62, -9, z) + mouse.ex * 8}deg) rotateX(${mouse.ey * -6}deg)` : `translateY(${(1 - z) * 60}px)`; page.style.opacity = clamp(m * 2.5); page.style.setProperty("--mark", calm ? 1 : clamp((local[3] - .43) * 5)); }
    nameThings(); pointAt(); captions();
    renderer.render(scene, camera);
    // Weak graphics: fewer pixels instead of fewer frames
    if (++frames > 30) { slow = mix(slow, dt, .05); if (slow > .03 && sharp > 1 && frames > 90) { sharp = Math.max(1, sharp - .5); frames = 0; slow = 0; size(); } }
    if (!calm || Math.abs(goal - s) > 0 || born < 1) view.wake();
  };
  view.wake = () => { if (asleep) { asleep = false; requestAnimationFrame(frame); } };
  document.addEventListener("visibilitychange", () => view.wake());
  size(); s = goal; view.wake();
  window.__scene = { get s() { return s; }, get goal() { return goal; }, draws: () => renderer.info.render.calls, now };
}
