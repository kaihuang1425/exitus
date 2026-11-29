/**
 * People with legs and arms. Each figure walks or runs at the speed the simulation recorded,
 * leans into a run, stumbles when the crowd stops it dead, and falls when the fire gets it.
 * The gait is drawn from the recorded positions; the stumble is a visual reading of a sudden stop.
 */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { OCC } from '@exitus/model';
import { useStore } from '../store.ts';
import { playhead } from './playhead.ts';
import { ghostFx, progress, SINK_MS } from './ghostFx.ts';
import { frameAt, reduceMotion, toWorld, type Geo } from './geo.ts';
import { LOOK } from './look.ts';

const COL = {
  waiting: new THREE.Color(LOOK.waiting),
  moving: new THREE.Color(LOOK.person),
  back: new THREE.Color(LOOK.back),
  fallen: new THREE.Color(LOOK.fallen),
};

// body parts, each built so its pivot sits at the local origin
function partGeometries() {
  const torso = new THREE.CapsuleGeometry(0.15, 0.34, 6, 14);
  torso.scale(1.2, 1, 0.72); // shoulders wider than deep
  const head = new THREE.SphereGeometry(0.108, 16, 12);
  const leg = new THREE.CapsuleGeometry(0.068, 0.56, 4, 8);
  leg.translate(0, -0.35, 0); // pivot at the hip
  const arm = new THREE.CapsuleGeometry(0.052, 0.4, 4, 8);
  arm.translate(0, -0.25, 0); // pivot at the shoulder
  return { torso, head, leg, arm };
}

// party clothes, trousers and skin, picked per guest so a crowd reads as people, not tokens
const CLOTHES = ['#7B4FB8', '#B8455A', '#3E8C8A', '#C99A3C', '#4B5A8C', '#8C5A3C', '#5E8C4B', '#9A96AE', '#B86B2E', '#3A3946', '#8E3A6E', '#2F6E9A'].map((c) => new THREE.Color(c));
const TROUSERS = ['#2A2433', '#33303B', '#3B3242', '#24283A', '#3A2E28', '#1F2A24'].map((c) => new THREE.Color(c));
const SKIN = ['#F0D2BC', '#E8C4A8', '#D8AE8A', '#C99A78', '#A87452', '#7A5038'].map((c) => new THREE.Color(c));
const pick = <T,>(list: T[], i: number, salt: number) => list[Math.abs(Math.floor(Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453)) % list.length];

const HIP_Y = 0.72;
const TORSO_Y = 1.0;
const SHOULDER_Y = 1.22;
const HEAD_Y = 1.47;

export function People({ geo }: { geo: Geo }) {
  // before any fire, the people as they stand (the store's `still`: one frame, everyone waiting)
  const run = useStore((s) => s.run ?? s.still);
  const n = run?.occupantCount ?? 0;
  const geos = useMemo(partGeometries, []);
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ roughness: 0.62, metalness: 0, emissive: new THREE.Color('#16101E') }), []);
  useEffect(() => () => { Object.values(geos).forEach((g) => g.dispose()); mat.dispose(); }, [geos, mat]);

  const refs = {
    torso: useRef<THREE.InstancedMesh>(null),
    head: useRef<THREE.InstancedMesh>(null),
    legL: useRef<THREE.InstancedMesh>(null),
    legR: useRef<THREE.InstancedMesh>(null),
    armL: useRef<THREE.InstancedMesh>(null),
    armR: useRef<THREE.InstancedMesh>(null),
  };
  // per person: stride phase, heading, last speed, stumble clock
  const st = useRef({ phase: new Float32Array(0), head: new Float32Array(0), speed: new Float32Array(0), stumble: new Float32Array(0), cool: new Float32Array(0), lastT: 0 });

  const shades = useMemo(() => ({ a: new THREE.Color(), b: new THREE.Color(), c: new THREE.Color() }), []);
  const tmp = useMemo(
    () => ({ body: new THREE.Matrix4(), part: new THREE.Matrix4(), m: new THREE.Matrix4(), q: new THREE.Quaternion(), e: new THREE.Euler(), p: new THREE.Vector3(), s: new THREE.Vector3(1, 1, 1), zero: new THREE.Matrix4().makeScale(0, 0, 0) }),
    [],
  );

  useFrame((_, dt) => {
    const meshes = Object.values(refs).map((r) => r.current);
    if (!run || n === 0 || meshes.some((m) => !m)) return;
    const [torso, head, legL, legR, armL, armR] = meshes as THREE.InstancedMesh[];
    const S = st.current;
    if (S.phase.length !== n) {
      S.phase = Float32Array.from({ length: n }, (_, i) => i * 1.7);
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
    const time = now / 1000;

    const place = (mesh: THREE.InstancedMesh, i: number, local: THREE.Matrix4 | null) => {
      if (!local) mesh.setMatrixAt(i, tmp.zero);
      else mesh.setMatrixAt(i, tmp.m.multiplyMatrices(tmp.body, local));
    };
    const local = (x: number, y: number, z: number, rx: number, ry = 0, rz = 0) => {
      tmp.e.set(rx, ry, rz, 'YXZ');
      tmp.q.setFromEuler(tmp.e);
      tmp.p.set(x, y, z);
      return tmp.part.compose(tmp.p, tmp.q, tmp.s).clone();
    };

    for (let i = 0; i < n; i++) {
      const s = run.states[k0 * n + i];
      const s1 = run.states[k1 * n + i];
      let color = COL.moving;
      if (s === OCC.out || (a > 0.5 && s1 === OCC.out)) {
        for (const m of meshes as THREE.InstancedMesh[]) m.setMatrixAt(i, tmp.zero);
        continue;
      }
      let x: number;
      let y: number;
      let pitch = 0;
      let drop = 0;
      let legSwing = 0;
      let armSwing = 0;
      let armFwd = 0;
      let alive = true;
      if (s === OCC.ghost || (a > 0.5 && s1 === OCC.ghost)) {
        // the fall: forward onto the floor, then the body sinks as the ghost rises out of it
        const gi = ghostFx.occToGhost.get(i);
        const u = gi === undefined ? 1 : progress(gi, SINK_MS, now);
        if (gi === undefined || u < 0 || u >= 1) {
          for (const m of meshes as THREE.InstancedMesh[]) m.setMatrixAt(i, tmp.zero);
          continue;
        }
        const g = run.ghosts[gi];
        x = g.x;
        y = g.y;
        pitch = Math.min(1, u * 2.2) * 1.45;
        drop = Math.max(0, (u - 0.55) / 0.45) * 0.6;
        armFwd = -1.3 * Math.min(1, u * 2);
        alive = false;
        color = COL.fallen;
      } else {
        x = run.xs[k0 * n + i] * (1 - a) + run.xs[k1 * n + i] * a;
        y = run.ys[k0 * n + i] * (1 - a) + run.ys[k1 * n + i] * a;
        const vx = (run.xs[kv * n + i] - run.xs[k0 * n + i]) / run.frameEveryS;
        const vy = (run.ys[kv * n + i] - run.ys[k0 * n + i]) / run.frameEveryS;
        const speed = Math.hypot(vx, vy);
        if (speed > 0.08) {
          const target = Math.atan2(vx, vy);
          let diff = target - S.head[i];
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
        const stride = 1.2 + 0.35 * sp;
        S.phase[i] += (sp * dSim * Math.PI * 2) / stride;
        const amp = sp < 0.08 ? 0 : Math.min(0.95, 0.28 + 0.3 * sp);
        legSwing = Math.sin(S.phase[i]) * amp;
        armSwing = -Math.sin(S.phase[i]) * amp * 0.85;
        pitch = 0.04 + 0.1 * Math.min(1, sp / 2.2);
        drop = -Math.abs(Math.sin(S.phase[i])) * 0.045 * Math.min(1, sp);
        if (sp < 0.08) armSwing = Math.sin(time * 1.4 + i) * 0.04; // waiting: a small sway
        if (S.stumble[i] >= 0) {
          const u = (now - S.stumble[i]) / 850;
          if (u >= 1) S.stumble[i] = -1;
          else {
            const k = Math.sin(Math.PI * u);
            pitch += k * 0.65;
            drop += k * 0.12;
            armFwd = -1.25 * k;
            legSwing = 0.5 * k;
          }
        }
        color = s === OCC.waiting ? COL.waiting : s === OCC.goingBack ? COL.back : COL.moving;
      }
      const [wx, wz] = toWorld(geo, x, y);
      tmp.e.set(0, S.head[i], 0, 'YXZ');
      tmp.q.setFromEuler(tmp.e);
      tmp.p.set(wx, alive ? -drop : -drop, wz);
      tmp.body.compose(tmp.p, tmp.q, tmp.s);
      // lean or fall forward about the feet
      const lean = new THREE.Matrix4().makeRotationX(pitch);
      tmp.body.multiply(lean);
      place(torso, i, local(0, TORSO_Y, 0, 0));
      place(head, i, local(0, HEAD_Y, 0.02, 0));
      place(legL, i, local(-0.09, HIP_Y, 0, legSwing));
      place(legR, i, local(0.09, HIP_Y, 0, -legSwing));
      place(armL, i, local(-0.21, SHOULDER_Y, 0, armSwing + armFwd, 0, 0.08));
      place(armR, i, local(0.21, SHOULDER_Y, 0, -armSwing + armFwd, 0, -0.08));
      // the guest's own colours, tinted by what they're doing: dim while waiting, candle-lit going back, grey once fallen
      const shade = (base: THREE.Color, out: THREE.Color) => {
        out.copy(base);
        if (color === COL.fallen) out.lerp(COL.fallen, 0.75);
        else if (color === COL.back) out.lerp(COL.back, 0.45);
        else if (color === COL.waiting) out.multiplyScalar(0.62);
        return out;
      };
      shade(pick(CLOTHES, i, 1), shades.a);
      torso.setColorAt(i, shades.a);
      armL.setColorAt(i, shades.a);
      armR.setColorAt(i, shades.a);
      shade(pick(TROUSERS, i, 2), shades.b);
      legL.setColorAt(i, shades.b);
      legR.setColorAt(i, shades.b);
      head.setColorAt(i, shade(pick(SKIN, i, 3), shades.c));
    }
    for (const m of meshes as THREE.InstancedMesh[]) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  });

  if (!run || n === 0) return null;
  const key = `ppl${n}-${run.config.seed}-${run.config.ignitionCell}`;
  return (
    <group key={key}>
      <instancedMesh ref={refs.torso} args={[geos.torso, mat, n]} frustumCulled={false} castShadow />
      <instancedMesh ref={refs.head} args={[geos.head, mat, n]} frustumCulled={false} castShadow />
      <instancedMesh ref={refs.legL} args={[geos.leg, mat, n]} frustumCulled={false} castShadow />
      <instancedMesh ref={refs.legR} args={[geos.leg, mat, n]} frustumCulled={false} castShadow />
      <instancedMesh ref={refs.armL} args={[geos.arm, mat, n]} frustumCulled={false} castShadow />
      <instancedMesh ref={refs.armR} args={[geos.arm, mat, n]} frustumCulled={false} castShadow />
    </group>
  );
}
