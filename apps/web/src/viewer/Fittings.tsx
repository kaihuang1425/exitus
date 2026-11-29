/**
 * The building's fittings: glazed windows, furniture, and door leaves that swing open as people
 * reach them. Windows and furniture are solid to the simulation; doors match its rules (a closed
 * door is passable but slows people; a propped door stays open).
 */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { CELL_SIZE_M, OCC, runsToMask, type BuildingModel, type PropKind } from '@exitus/model';
import { useStore } from '../store.ts';
import { playhead } from './playhead.ts';
import { greedyRects, type Rect } from './meshing.ts';
import { WALL_H, frameAt, reduceMotion, toWorld, type Geo } from './geo.ts';

const CS = CELL_SIZE_M;

/** Cells → the bounding rectangle in cells. */
function bounds(mask: Uint8Array, w: number): Rect | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -1;
  let y1 = -1;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const x = i % w;
    const y = (i - x) / w;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/* ---------------- windows: a sill, a glass pane, a header ---------------- */

export function Windows({ model, geo, wallMat }: { model: BuildingModel; geo: Geo; wallMat: THREE.Material }) {
  const rects = useMemo(() => (model.windows ? greedyRects(runsToMask(model.windows, model.width * model.height), model.width, model.height) : []), [model]);
  const glass = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#6F86C9', emissive: '#22305E', emissiveIntensity: 0.55, transparent: true, opacity: 0.32, roughness: 0.08, metalness: 0.2, depthWrite: false }),
    [],
  );
  const frame = useMemo(() => new THREE.MeshStandardMaterial({ color: '#1A1522', roughness: 0.6 }), []);
  useEffect(() => () => { glass.dispose(); frame.dispose(); }, [glass, frame]);
  const SILL = 0.9;
  const HEAD = 2.15;
  return (
    <group userData={{ solid: 'window' }}>
      {rects.map((r, i) => {
        const [x, z] = toWorld(geo, (r.x + r.w / 2) * CS, (r.y + r.h / 2) * CS);
        const sx = r.w * CS;
        const sz = r.h * CS;
        const along = sx >= sz;
        const span = along ? sx : sz;
        const bars = Math.max(1, Math.round(span / 0.9));
        return (
          <group key={i}>
            <mesh position={[x, SILL / 2, z]} scale={[sx, SILL, sz]} material={wallMat} castShadow receiveShadow>
              <boxGeometry args={[1, 1, 1]} />
            </mesh>
            <mesh position={[x, (HEAD + WALL_H) / 2, z]} scale={[sx, WALL_H - HEAD, sz]} material={wallMat} castShadow receiveShadow>
              <boxGeometry args={[1, 1, 1]} />
            </mesh>
            <mesh position={[x, (SILL + HEAD) / 2, z]} scale={[along ? sx : sx * 0.3, HEAD - SILL, along ? sz * 0.3 : sz]} material={glass} renderOrder={4}>
              <boxGeometry args={[1, 1, 1]} />
            </mesh>
            {/* glazing bars */}
            {Array.from({ length: bars + 1 }, (_, k) => {
              const u = -span / 2 + (k * span) / bars;
              return (
                <mesh key={k} position={[x + (along ? u : 0), (SILL + HEAD) / 2, z + (along ? 0 : u)]} scale={[along ? 0.05 : sx * 0.4, HEAD - SILL, along ? sz * 0.4 : 0.05]} material={frame}>
                  <boxGeometry args={[1, 1, 1]} />
                </mesh>
              );
            })}
          </group>
        );
      })}
    </group>
  );
}

/* ---------------- furniture ---------------- */

const WOOD = '#4F3426';
const DARK_WOOD = '#2E2019';

function bookTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = DARK_WOOD;
  g.fillRect(0, 0, 256, 256);
  const tones = ['#5A2E46', '#2E3A5E', '#6B4A2A', '#3E2A5A', '#5E2A2A', '#2A4A3A', '#7A6A4A'];
  for (let shelf = 0; shelf < 5; shelf++) {
    const y0 = 8 + shelf * 50;
    let x = 4;
    let k = shelf * 3;
    while (x < 250) {
      const w = 6 + ((k * 37) % 9);
      const h = 30 + ((k * 13) % 12);
      g.fillStyle = tones[k % tones.length];
      g.fillRect(x, y0 + 42 - h, w, h);
      x += w + 1;
      k++;
    }
    g.fillStyle = '#1A120E';
    g.fillRect(0, y0 + 42, 256, 6);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function PropMesh({ kind, r, geo }: { kind: PropKind; r: Rect; geo: Geo }) {
  const [cx, cz] = toWorld(geo, (r.x + r.w / 2) * CS, (r.y + r.h / 2) * CS);
  const sx = r.w * CS;
  const sz = r.h * CS;
  const books = useMemo(() => (kind === 'shelf' ? bookTexture() : null), [kind]);
  useEffect(() => () => books?.dispose(), [books]);
  const box = (key: string, pos: [number, number, number], scale: [number, number, number], color: string, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) => (
    <mesh key={key} position={pos} scale={scale} castShadow receiveShadow>
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial color={color} roughness={0.75} {...extra} />
    </mesh>
  );
  const legs = (h: number, color: string) =>
    [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ].map(([a, b], i) => box(`l${i}`, [cx + a * (sx / 2 - 0.08), h / 2, cz + b * (sz / 2 - 0.08)], [0.07, h, 0.07], color));
  switch (kind) {
    case 'table':
      return <group>{box('top', [cx, 0.76, cz], [sx, 0.06, sz], WOOD, { roughness: 0.5 })}{legs(0.73, DARK_WOOD)}</group>;
    case 'desk':
      return <group>{box('top', [cx, 0.76, cz], [sx, 0.06, sz], WOOD, { roughness: 0.5 })}{box('drawers', [cx + sx * 0.3, 0.37, cz], [sx * 0.35, 0.74, sz * 0.9], DARK_WOOD)}{legs(0.73, DARK_WOOD)}</group>;
    case 'shelf':
      return (
        <mesh position={[cx, 1.0, cz]} scale={[sx, 2.0, sz]} castShadow receiveShadow>
          <boxGeometry args={[1, 1, 1]} />
          <meshStandardMaterial map={books} roughness={0.85} />
        </mesh>
      );
    case 'piano':
      return <group>{box('body', [cx, 0.5, cz], [sx, 0.32, sz], '#0E0B12', { roughness: 0.25, metalness: 0.3 })}{box('lid', [cx, 0.95, cz - sz * 0.1], [sx * 0.96, 0.03, sz * 0.8], '#16121C', { roughness: 0.2, metalness: 0.3 })}{legs(0.35, '#0E0B12')}{box('keys', [cx, 0.68, cz + sz / 2 - 0.05], [sx * 0.8, 0.04, 0.12], '#E9E3F1')}</group>;
    case 'counter':
      return <group>{box('base', [cx, 0.44, cz], [sx, 0.88, sz], '#2E2838')}{box('top', [cx, 0.9, cz], [sx + 0.04, 0.05, sz + 0.04], '#8A8296', { roughness: 0.35 })}</group>;
    case 'sofa':
      return <group>{box('seat', [cx, 0.22, cz], [sx, 0.44, sz], '#4A2A5E')}{box('back', [cx, 0.55, cz - sz / 2 + 0.1], [sx, 0.7, 0.2], '#4A2A5E')}</group>;
    case 'bed':
      return <group>{box('frame', [cx, 0.22, cz], [sx, 0.44, sz], DARK_WOOD)}{box('quilt', [cx, 0.47, cz], [sx * 0.96, 0.08, sz * 0.96], '#5A3A6E')}</group>;
    case 'column':
      return (
        <mesh position={[cx, WALL_H / 2, cz]} castShadow receiveShadow>
          <cylinderGeometry args={[Math.min(sx, sz) / 2, Math.min(sx, sz) / 2 + 0.03, WALL_H, 20]} />
          <meshStandardMaterial color="#6B5A88" roughness={0.6} emissive="#1E1530" emissiveIntensity={0.5} />
        </mesh>
      );
    case 'planter': {
      const leaves = Math.max(3, Math.round((sx * sz) / 0.6));
      return (
        <group>
          {box('bed', [cx, 0.25, cz], [sx, 0.5, sz], '#3A2A22')}
          {Array.from({ length: leaves }, (_, i) => {
            const u = ((i * 0.618) % 1) - 0.5;
            const v = ((i * 0.382 + 0.17) % 1) - 0.5;
            return (
              <mesh key={i} position={[cx + u * sx * 0.8, 0.75 + (i % 3) * 0.12, cz + v * sz * 0.8]} castShadow>
                <icosahedronGeometry args={[0.32 + (i % 2) * 0.1, 0]} />
                <meshStandardMaterial color={i % 2 ? '#2F5A2E' : '#3E7A3A'} roughness={0.9} flatShading />
              </mesh>
            );
          })}
        </group>
      );
    }
    case 'stairs': {
      // a flight rising along the longer side, with a rail
      const alongX = sx >= sz;
      const run = alongX ? sx : sz;
      const steps = Math.max(6, Math.round(run / 0.3));
      return (
        <group>
          {Array.from({ length: steps }, (_, k) => {
            const h = ((k + 1) / steps) * 2.4;
            const u = -run / 2 + ((k + 0.5) * run) / steps;
            return box(`s${k}`, [cx + (alongX ? u : 0), h / 2, cz + (alongX ? 0 : u)], [alongX ? run / steps : sx, h, alongX ? sz : run / steps], k % 2 ? '#3A2C30' : '#43333A');
          })}
          {box('rail', [cx + (alongX ? 0 : sx / 2 - 0.04), 1.2 + 0.9, cz + (alongX ? sz / 2 - 0.04 : 0)], [alongX ? run : 0.06, 0.06, alongX ? 0.06 : run], DARK_WOOD)}
        </group>
      );
    }
    default:
      return box('prop', [cx, 0.4, cz], [sx, 0.8, sz], WOOD);
  }
}

export function Props({ model, geo }: { model: BuildingModel; geo: Geo }) {
  const props = useMemo(
    () => (model.props ?? []).map((p) => ({ kind: p.kind, r: bounds(runsToMask(p.cells, model.width * model.height), model.width) })).filter((p): p is { kind: PropKind; r: Rect } => !!p.r),
    [model],
  );
  return (
    <group userData={{ solid: 'furniture' }}>
      {props.map((p, i) => (
        <PropMesh key={i} kind={p.kind} r={p.r} geo={geo} />
      ))}
    </group>
  );
}

/* ---------------- doors that open ---------------- */

interface Leaf {
  hx: number; // hinge, world
  hz: number;
  len: number;
  base: number; // rotation (y) of the closed leaf
  dir: 1 | -1; // which way it swings
  cx: number; // the doorway's centre, model metres
  cy: number;
  reach: number; // how close someone has to be for it to open
  propped: boolean;
  latch: boolean; // exits stay open once opened
  kind: 'normal' | 'fire' | 'exit';
}

export function DoorLeaves({ model, geo }: { model: BuildingModel; geo: Geo }) {
  const run = useStore((s) => s.run);
  const leaves = useMemo<Leaf[]>(() => {
    const size = model.width * model.height;
    const out: Leaf[] = [];
    const add = (cells: number[], kind: Leaf['kind'], propped: boolean, i: number) => {
      const b = bounds(runsToMask(cells, size), model.width);
      if (!b) return;
      const horizontal = b.w >= b.h;
      const len = (horizontal ? b.w : b.h) * CS;
      const cx = (b.x + b.w / 2) * CS;
      const cy = (b.y + b.h / 2) * CS;
      const double = len >= 1.75;
      const parts = double ? 2 : 1;
      const leafLen = len / parts;
      for (let p = 0; p < parts; p++) {
        // hinge at one end (or both ends for double doors); the leaf lies along the wall when shut
        const end = p === 0 ? -1 : 1;
        const hxM = horizontal ? cx + end * (len / 2) : cx;
        const hyM = horizontal ? cy : cy + end * (len / 2);
        const [hx, hz] = toWorld(geo, hxM, hyM);
        const base = horizontal ? (end < 0 ? 0 : Math.PI) : end < 0 ? -Math.PI / 2 : Math.PI / 2;
        out.push({ hx, hz, len: leafLen, base, dir: ((i + p) % 2 ? 1 : -1) * (p === 0 ? 1 : -1) as 1 | -1, cx, cy, reach: kind === 'exit' ? 1.9 : 1.5, propped, latch: kind === 'exit', kind });
      }
    };
    model.doors.forEach((d, i) => add(d.cells, d.kind === 'fire' ? 'fire' : 'normal', d.open && d.kind !== 'fire', i));
    model.exits.forEach((e, i) => add(e.cells, 'exit', false, i + 7));
    return out;
  }, [model, geo.W, geo.H]);

  const groups = useRef<(THREE.Group | null)[]>([]);
  const state = useRef({ angle: new Float32Array(0), lastNear: new Float32Array(0), opened: new Uint8Array(0), run: null as unknown });
  useFrame((_, dt) => {
    const st = state.current;
    if (st.angle.length !== leaves.length || st.run !== run) {
      st.angle = Float32Array.from(leaves, (l) => (l.propped ? 1 : 0));
      st.lastNear = new Float32Array(leaves.length).fill(-99);
      st.opened = new Uint8Array(leaves.length);
      st.run = run;
    }
    const now = performance.now() / 1000;
    const n = run?.occupantCount ?? 0;
    const fr = run ? frameAt(run, playhead.t) : null;
    if (playhead.t < 0.05) st.opened.fill(0);
    leaves.forEach((l, i) => {
      let near = false;
      if (run && fr) {
        for (let p = 0; p < n && !near; p++) {
          const s = run.states[fr.k0 * n + p];
          if (s === OCC.out || s === OCC.ghost) continue;
          const dx = run.xs[fr.k0 * n + p] - l.cx;
          const dy = run.ys[fr.k0 * n + p] - l.cy;
          if (dx * dx + dy * dy < l.reach * l.reach) near = true;
        }
      }
      if (near) st.lastNear[i] = now;
      if (near && l.latch) st.opened[i] = 1;
      const open = l.propped || st.opened[i] === 1 || now - st.lastNear[i] < 1.1;
      const target = open ? 1 : 0;
      const k = reduceMotion ? 1 : 1 - Math.exp(-dt * (open ? 7 : 3.5));
      st.angle[i] += (target - st.angle[i]) * k;
      const g = groups.current[i];
      if (g) g.rotation.y = l.base + l.dir * st.angle[i] * 1.45;
    });
  });

  const mats = useMemo(
    () => ({
      normal: new THREE.MeshStandardMaterial({ color: '#5A3B28', roughness: 0.6 }),
      fire: new THREE.MeshStandardMaterial({ color: '#7A2E3A', roughness: 0.5 }),
      exit: new THREE.MeshStandardMaterial({ color: '#2A3324', roughness: 0.5, emissive: '#16240C', emissiveIntensity: 0.6 }),
      handle: new THREE.MeshStandardMaterial({ color: '#C9B48A', metalness: 0.8, roughness: 0.3 }),
    }),
    [],
  );
  useEffect(() => () => Object.values(mats).forEach((m) => m.dispose()), [mats]);
  return (
    <group userData={{ solid: 'door' }}>
      {leaves.map((l, i) => (
        <group key={i} position={[l.hx, 0, l.hz]} ref={(g) => { groups.current[i] = g; }}>
          <mesh position={[l.len / 2, 1.05, 0]} castShadow receiveShadow material={mats[l.kind]}>
            <boxGeometry args={[l.len - 0.04, 2.1, 0.05]} />
          </mesh>
          <mesh position={[l.len - 0.12, 1.0, 0.05]} material={mats.handle}>
            <boxGeometry args={[0.04, 0.12, 0.05]} />
          </mesh>
        </group>
      ))}
    </group>
  );
}
