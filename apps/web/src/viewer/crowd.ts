/**
 * Real people for the scene: three rigged, animated characters (Quaternius, CC0) loaded from glTF.
 * A crowd of 144 skinned meshes would be slow, so each animation is sampled into a handful of frozen
 * poses once, at load; the scene then draws everyone in the same pose with one instanced draw call.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export type ClipKey = 'idle' | 'walk' | 'run' | 'death';
const CLIP_NAME: Record<ClipKey, string> = { idle: 'Idle', walk: 'Walk', run: 'Run', death: 'Death' };
export const FRAMES: Record<ClipKey, number> = { idle: 6, walk: 12, run: 12, death: 12 };
export const CLIP_KEYS: ClipKey[] = ['idle', 'walk', 'run', 'death'];
const MODELS = ['woman', 'punk', 'worker'];
const HEIGHT_M = 1.72;

export interface Character {
  name: string;
  poses: Record<ClipKey, THREE.BufferGeometry[]>;
  height: number;
}

let pending: Promise<Character[]> | null = null;

/** Loads and bakes the crowd once per page; the app and the landing page share it. */
export function loadCrowd(base: string): Promise<Character[]> {
  if (!pending) {
    const loader = new GLTFLoader();
    pending = Promise.all(MODELS.map((n) => loader.loadAsync(`${base}people/${n}.gltf.json`).then((g) => bake(n, g.scene, g.animations))));
  }
  return pending;
}

/** Which of the characters a person is, stable for the whole run. */
export const characterOf = (occId: number, count: number) => Math.abs(Math.floor(Math.sin(occId * 91.17 + 3.3) * 43758.5453)) % count;

function bake(name: string, root: THREE.Object3D, clips: THREE.AnimationClip[]): Character {
  const parts: THREE.SkinnedMesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) parts.push(o as THREE.SkinnedMesh);
  });
  // one merged index and one colour per vertex (each part's flat material colour), shared by every pose
  let total = 0;
  const offsets = parts.map((m) => {
    const o = total;
    total += m.geometry.attributes.position.count;
    return o;
  });
  const color = new Float32Array(total * 3);
  const index: number[] = [];
  parts.forEach((m, k) => {
    const c = (m.material as THREE.MeshStandardMaterial).color ?? new THREE.Color(0.6, 0.6, 0.6);
    const n = m.geometry.attributes.position.count;
    for (let i = 0; i < n; i++) color.set([c.r, c.g, c.b], (offsets[k] + i) * 3);
    const ix = m.geometry.index;
    if (ix) for (let i = 0; i < ix.count; i++) index.push(ix.getX(i) + offsets[k]);
    else for (let i = 0; i < n; i++) index.push(i + offsets[k]);
  });
  const colorAttr = new THREE.BufferAttribute(color, 3);
  const indexAttr = new THREE.BufferAttribute(total > 65535 ? new Uint32Array(index) : new Uint16Array(index), 1);

  const mixer = new THREE.AnimationMixer(root);
  const v = new THREE.Vector3();
  const toRoot = new THREE.Matrix4();
  const inv = new THREE.Matrix4();
  // the same placement for every pose: feet on the floor, centred, a person's height
  let fit: { s: number; x: number; z: number; y: number } | null = null;

  const sample = (): THREE.BufferGeometry => {
    root.updateMatrixWorld(true);
    inv.copy(root.matrixWorld).invert();
    const pos = new Float32Array(total * 3);
    parts.forEach((m, k) => {
      m.skeleton.update();
      toRoot.multiplyMatrices(inv, m.matrixWorld);
      const n = m.geometry.attributes.position.count;
      for (let i = 0; i < n; i++) {
        m.getVertexPosition(i, v);
        v.applyMatrix4(toRoot);
        pos.set([v.x, v.y, v.z], (offsets[k] + i) * 3);
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', colorAttr);
    g.setIndex(indexAttr);
    if (!fit) {
      g.computeBoundingBox();
      const b = g.boundingBox!;
      const s = HEIGHT_M / Math.max(0.01, b.max.y - b.min.y);
      fit = { s, x: (b.min.x + b.max.x) / 2, z: (b.min.z + b.max.z) / 2, y: b.min.y };
    }
    g.translate(-fit.x, -fit.y, -fit.z);
    g.scale(fit.s, fit.s, fit.s);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  };

  const find = (key: ClipKey) => clips.find((c) => c.name.split('|').pop() === CLIP_NAME[key]);
  const poses = {} as Record<ClipKey, THREE.BufferGeometry[]>;
  // the idle pose first, so the fit comes from someone standing
  for (const key of CLIP_KEYS) {
    const clip = find(key);
    poses[key] = [];
    if (!clip) continue;
    mixer.stopAllAction();
    const action = mixer.clipAction(clip);
    action.reset().play();
    const n = FRAMES[key];
    for (let f = 0; f < n; f++) {
      // death runs once, start to end; the loops sample one cycle without repeating the first frame
      const t = key === 'death' ? (clip.duration * f) / (n - 1) : (clip.duration * f) / n;
      action.time = Math.min(t, clip.duration - 1e-4);
      mixer.update(0);
      poses[key].push(sample());
    }
    action.stop();
  }
  return { name, poses, height: HEIGHT_M };
}
