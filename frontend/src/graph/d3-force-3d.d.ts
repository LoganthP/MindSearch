declare module "d3-force-3d" {
  export interface Body3 { index: number; x: number; y: number; z: number; vx: number; vy: number; vz: number; fx?: number | null; fy?: number | null; fz?: number | null; r: number }
  type Link3 = { source: any; target: any; w: number };
  interface Force { (alpha: number): void }
  interface Charge extends Force { strength(f: (n: Body3) => number): Charge; distanceMax(d: number): Charge; theta(t: number): Charge }
  interface Links extends Force { distance(f: (l: { source: Body3; target: Body3; w: number }) => number): Links; strength(f: (l: { source: Body3; target: Body3; w: number }) => number): Links }
  interface Collide extends Force { strength(s: number): Collide }
  interface Axis extends Force { strength(s: number): Axis }
  export interface Simulation3 { stop(): Simulation3; tick(n?: number): Simulation3; force(name: string, f: Force): Simulation3; alpha(): number; alpha(a: number): Simulation3; alphaMin(): number; alphaMin(a: number): Simulation3; alphaDecay(a: number): Simulation3; alphaTarget(a: number): Simulation3; velocityDecay(a: number): Simulation3 }
  export function forceSimulation(nodes: Body3[], dimensions: 3): Simulation3;
  export function forceManyBody(): Charge;
  export function forceLink(links: Link3[]): Links;
  export function forceCollide(r: (n: Body3) => number): Collide;
  export function forceX(x: (n: Body3, i: number) => number): Axis;
  export function forceY(x: (n: Body3, i: number) => number): Axis;
  export function forceZ(x: (n: Body3, i: number) => number): Axis;
}
