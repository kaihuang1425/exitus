/**
 * The crowd, drawn with real animated characters. Each person walks, runs or waits with the gait of
 * their recorded speed, picks the frame of that animation their stride has reached, stumbles when a
 * crowd stops them dead, and plays the death animation where the fire gets them.
 */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { OCC } from '@exitus/model';
import { useStore } from '../store.ts';
import { playhead } from './playhead.ts';
import { ghostFx, progress, SINK_MS } from './ghostFx.ts';
import { frameAt, reduceMotion, toWorld, type Geo } from './geo.ts';
import { CLIP_KEYS, FRAMES, characterOf, type Character, type ClipKey } from './crowd.ts';

const WALK_CYCLE_M = 1.4; // two steps
const RUN_CYCLE_M = 2.3;
const TINT = {
  normal: new THREE.Color(1, 1, 1),
  waiting: new THREE.Color(0.62, 0.6, 0.66),
  back: new THREE.Color(1.15, 0.98, 0.6),
  fallen: new THREE.Color(0.7, 0.55, 0.62),
};

export function Crowd({ geo, cast }: { geo: Geo; cast: Character[] }) {
  // before any fire, the people as they stand (the store's `still`: one frame, everyone waiting)
  const run = useStore((s) => s.run ?? s.still);
  const n = run?.occupantCount ?? 0;
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.68, metalness: 0, emissive: new THREE.Color('#120C18') }), []);
  useEffect(() => () => mat.dispose(), [mat]);

  // one instanced mesh per character, animation and frame
  const slots = useMemo(() => {
    const list: { c: number; k: ClipKey; f: number; geom: THREE.BufferGeometry }[] = [];
    cast.forEach((ch, c) => CLIP_KEYS.forEach((k) => ch.poses[k].forEach((geom, f) => list.push({ c, k, f, geom }))));
    return list;
  }, [cast]);
  const slotOf = useMemo(() => {
    const m = new Map<string, number>();
    slots.forEach((s, i) => m.set(`${s.c}|${s.k}|${s.f}`, i));
    return m;
  }, [slots]);
  const meshes = useRef<(THREE.InstancedMesh | null)[]>([]);
  const st = useRef({ phase: new Float32Array(0), head: new Float32Array(0), speed: new Float32Array(0), stumble: new Float32Array(0), cool: new Float32Array(0), lastT: 0 });
  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), lean: new THREE.Matrix4(), q: new THREE.Quaternion(), e: new THREE.Euler(), p: new THREE.Vector3(), s: new THREE.Vector3(1, 1, 1), c: new THREE.Color() }), []);
  const counts = useMemo(() => new Int32Array(slots.length), [slots]);

  useFrame((_, dt) => {
    const ms = meshes.current;
    if (!run || n === 0 || ms.length !== slots.length || ms.some((m) => !m)) return;
    const S = st.current;
    if (S.phase.length !== n) {
      S.phase = Float32Array.from({ length: n }, (_, i) => (i * 0.37) % 1);
      S.head = new Float32Array(n);
      S.speed = new Float32Array(n);
      S.stumble = new Float32Array(n).fill(-1);
      S.cool = new Float32Array(n);
    }
    const tSim = playhead.t;
    const dSim = Math.max(0, Math.min(0.5, tSim - S.lastT));
    S.lastT = tSim;
    const { k0, k1, a } = frameAt(run, tSim);
    const kv = Math.min(run.frameCount - 1, k0 + 1);
    const now = performance.now();
    counts.fill(0);

    const put = (i: number, c: number, k: ClipKey, f: number, x: number, y: number, drop: number, pitch: number, tint: THREE.Color) => {
      const si = slotOf.get(`${c}|${k}|${f}`);
      if (si === undefined) return;
      const mesh = ms[si]!;
      const [wx, wz] = toWorld(geo, x, y);
      tmp.e.set(0, S.head[i], 0, 'YXZ');
      tmp.q.setFromEuler(tmp.e);
      tmp.p.set(wx, -drop, wz);
      tmp.m.compose(tmp.p, tmp.q, tmp.s);
      if (pitch) tmp.m.multiply(tmp.lean.makeRotationX(pitch));
      const slot = counts[si]++;
      mesh.setMatrixAt(slot, tmp.m);
      mesh.setColorAt(slot, tint);
    };

    for (let i = 0; i < n; i++) {
      const s = run.states[k0 * n + i];
      const s1 = run.states[k1 * n + i];
      if (s === OCC.out || (a > 0.5 && s1 === OCC.out)) continue;
      const c = characterOf(i, cast.length);
      if (s === OCC.ghost || (a > 0.5 && s1 === OCC.ghost)) {
        // the fall: the character's own death, then the body sinks as the ghost rises out of it
        const gi = ghostFx.occToGhost.get(i);
        const u = gi === undefined ? 1 : progress(gi, SINK_MS * 1.6, now);
        if (gi === undefined || u < 0 || u >= 1) continue;
        const g = run.ghosts[gi];
        const f = Math.min(FRAMES.death - 1, Math.floor(Math.min(1, u / 0.6) * (FRAMES.death - 1)));
        const drop = Math.max(0, (u - 0.62) / 0.38) * 0.45;
        put(i, c, 'death', f, g.x, g.y, drop, 0, TINT.fallen);
        continue;
      }
      const x = run.xs[k0 * n + i] * (1 - a) + run.xs[k1 * n + i] * a;
      const y = run.ys[k0 * n + i] * (1 - a) + run.ys[k1 * n + i] * a;
      const vx = (run.xs[kv * n + i] - run.xs[k0 * n + i]) / run.frameEveryS;
      const vy = (run.ys[kv * n + i] - run.ys[k0 * n + i]) / run.frameEveryS;
      const speed = Math.hypot(vx, vy);
      if (speed > 0.08) {
        let diff = Math.atan2(vx, vy) - S.head[i];
        diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        S.head[i] += diff * Math.min(1, dt * 10);
      }
      // a sudden stop from a run reads as a stumble
      S.cool[i] = Math.max(0, S.cool[i] - dt);
      if (S.speed[i] > 1.15 && speed < 0.3 && S.cool[i] <= 0 && S.stumble[i] < 0 && !reduceMotion) {
        S.stumble[i] = now;
        S.cool[i] = 4;
      }
      S.speed[i] += (speed - S.speed[i]) * Math.min(1, dt * 8);
      const sp = S.speed[i];
      let k: ClipKey = 'idle';
      let f: number;
      if (sp < 0.12) {
        f = Math.floor(((now / 1000) * 3 + i * 0.7) % FRAMES.idle);
      } else {
        k = sp < 1.35 ? 'walk' : 'run';
        S.phase[i] = (S.phase[i] + (sp * dSim) / (k === 'walk' ? WALK_CYCLE_M : RUN_CYCLE_M)) % 1;
        f = Math.floor(S.phase[i] * FRAMES[k]) % FRAMES[k];
      }
      let pitch = 0;
      let drop = 0;
      if (S.stumble[i] >= 0) {
        const u = (now - S.stumble[i]) / 850;
        if (u >= 1) S.stumble[i] = -1;
        else {
          const kk = Math.sin(Math.PI * u);
          pitch = kk * 0.5;
          drop = kk * 0.08;
        }
      }
      const tint = s === OCC.waiting ? TINT.waiting : s === OCC.goingBack ? TINT.back : TINT.normal;
      put(i, c, k, f, x, y, drop, pitch, tint);
    }
    ms.forEach((m, si) => {
      const mesh = m!;
      mesh.count = counts[si];
      mesh.visible = counts[si] > 0;
      if (counts[si] > 0) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    });
  });

  if (!run || n === 0) return null;
  return (
    <group key={`crowd${n}-${run.config.seed}-${run.config.ignitionCell}`}>
      {slots.map((s, i) => (
        <instancedMesh
          key={i}
          ref={(m) => {
            meshes.current[i] = m;
            if (m && !m.instanceColor) m.setColorAt(0, TINT.normal);
          }}
          args={[s.geom, mat, n]}
          frustumCulled={false}
          castShadow
          receiveShadow
        />
      ))}
    </group>
  );
}
