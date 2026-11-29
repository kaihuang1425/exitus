import { useEffect, useMemo, useRef, useState as useStateSafe, type ReactNode } from 'react';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { CELL_SIZE_M, CAUSE_LABELS, OCC, decodeRuns, runsToMask, type BuildingModel, type RecordedRun, type Ward } from '@exitus/model';
import { applyWards, compile, type Compiled } from '@exitus/sim';
import { useStore } from '../store.ts';
import { useUi } from '../shell/ui.ts';
import { fireOnScreen } from '../shell/rules.ts';
import { CAUSE_COLOR, causeText, chokeNumbers, evalSpot, fireCellAt, groupChokepoints, one, personName, ringSpot, roomHeat, tagTarget, tagTopClearOf, type Box } from '../simulate/logic.ts';
import { fixKey, needAFix, placeAt } from '../simulate/fixes.ts';
import { ringOnPage, startFire } from '../simulate/fire.ts';
import { FIX_ICON } from '../shell/icons.tsx';
import { fmtTime, placeName } from '../format.ts';
import { playhead } from './playhead.ts';
import { greedyRects } from './meshing.ts';
import { WALL_H, frameAt, reduceMotion, toWorld, type Geo } from './geo.ts';
import { HOME_BACK, HOME_UP, homeDistance } from './home.ts';
import { Presses } from './press.ts';
import { DoorLeaves, Props, Windows } from './Fittings.tsx';
import { People } from './People.tsx';
import { useShots, shotAt } from './director.ts';
import { ghostFx, progress, syncGhostFx, RING_MS, RISE_MS, SINK_MS } from './ghostFx.ts';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { LOOK, exitSignTexture, flameMaterial, floorTexture, fontsReady, ghostBodyMaterial, ghostGeometry, ghostMaterial, personGeometry, smokeMaterial, sparkTexture, videoFlameMaterial } from './look.ts';
import { Crowd } from './Crowd.tsx';
import { characterOf, loadCrowd, type Character } from './crowd.ts';

const SMOKE_Y = 2.05;

const COLORS = {
  waiting: new THREE.Color(LOOK.waiting),
  moving: new THREE.Color(LOOK.person),
  goingBack: new THREE.Color(LOOK.back),
  ghost: new THREE.Color(LOOK.ghost),
  fallen: new THREE.Color(LOOK.fallen),
  lost: new THREE.Color(LOOK.lost),
  door: '#5A3F2C',
  fireDoor: '#9A4652',
  burnt: '#050304',
};

/** Repaint textures that carry text once the web fonts have arrived. */
function useFontsVersion() {
  const [v, setV] = useStateSafe(0);
  useEffect(() => {
    let live = true;
    void fontsReady.then(() => live && setV(1));
    return () => { live = false; };
  }, [setV]);
  return v;
}

/** Magma-like ramp: dark purple → rose → orange → pale yellow. Readable for colour-blind viewers. */
function heatColor(v: number): [number, number, number] {
  const stops: [number, number, number, number][] = [
    [0, 20, 11, 52],
    [0.3, 120, 28, 109],
    [0.55, 214, 69, 87],
    [0.8, 251, 155, 6],
    [1, 252, 255, 164],
  ];
  for (let i = 1; i < stops.length; i++) {
    if (v <= stops[i][0]) {
      const [a0, r0, g0, b0] = stops[i - 1];
      const [a1, r1, g1, b1] = stops[i];
      const u = (v - a0) / (a1 - a0);
      return [r0 + (r1 - r0) * u, g0 + (g1 - g0) * u, b0 + (b1 - b0) * u];
    }
  }
  return [252, 255, 164];
}


/**
 * The presses on the app's scene, judged by one ruler (press.ts): a click starts a fire, picks a person or places a fix
 * and leaves the camera alone; a drag takes the camera and does nothing else. (The landing page's hero keeps its own
 * ways: any press takes its camera.)
 */
const presses = new Presses();

/** `embedded`: a page section, not the app: the wheel scrolls the page instead of zooming, and the view can't be panned away. */
export function Scene({ embedded = false, frameloop = 'always' }: { embedded?: boolean; frameloop?: 'always' | 'demand' } = {}) {
  const model = useStore((s) => s.model);
  const runWards = useStore((s) => s.runWards);
  const sceneModel = useMemo(() => {
    if (!model) return null;
    // the "after" replay shows the building with its fixes (fire doors closed)
    if (runWards && runWards.length) return applyWards(model, runWards).model;
    return model;
  }, [model, runWards]);
  const compiled = useMemo(() => (sceneModel ? compile(sceneModel) : null), [sceneModel]);
  const [cast, setCast] = useStateSafe<Character[] | null>(null);
  useEffect(() => {
    let live = true;
    loadCrowd(import.meta.env.BASE_URL).then((c) => live && setCast(c)).catch((e) => console.warn('characters did not load; using simple figures', e));
    return () => { live = false; };
  }, []);
  if (!sceneModel || !compiled) return null;
  const W = sceneModel.width * CELL_SIZE_M;
  const H = sceneModel.height * CELL_SIZE_M;
  const geo: Geo = { W, H, ox: -W / 2, oz: -H / 2 };
  return (
    <div className="scene">
    <Canvas
      shadows
      frameloop={frameloop}
      camera={{ fov: 36, near: 0.1, far: 1000, position: [0, 40, 30] }}
      dpr={[1, 2]}
      gl={{ antialias: true, preserveDrawingBuffer: true, alpha: embedded }}
      onCreated={({ gl }) => {
        if (embedded) gl.setClearColor(0x000000, 0);
        gl.toneMapping = THREE.ACESFilmicToneMapping;
        gl.toneMappingExposure = 1.1;
        gl.shadowMap.type = THREE.PCFSoftShadowMap;
      }}
    >
      {!embedded && <color attach="background" args={[LOOK.bg]} />}
      <hemisphereLight args={['#8E7CC8', '#1C0F12', 0.7]} />
      <ambientLight intensity={0.18} />
      <KeyLight geo={geo} />
      <CameraRig geo={geo} embedded={embedded} />
      <Playback />
      <Building model={sceneModel} compiled={compiled} geo={geo} embedded={embedded} />
      <Heatmap model={sceneModel} geo={geo} />
      {!embedded && <RoomHeat compiled={compiled} geo={geo} />}
      <Fire compiled={compiled} geo={geo} />
      <Smoke compiled={compiled} geo={geo} />
      {cast ? <Crowd geo={geo} cast={cast} /> : <People geo={geo} />}
      <Props model={sceneModel} geo={geo} />
      <DoorLeaves model={sceneModel} geo={geo} />
      <DeathMarks geo={geo} />
      <Ghosts geo={geo} cast={cast} embedded={embedded} />
      <IgnitionMarker compiled={compiled} geo={geo} />
      <FloorCursor />
      <ExitSigns compiled={compiled} geo={geo} />
      <LabelProjector />
      <Bloom />
    </Canvas>
    <Labels model={sceneModel} compiled={compiled} geo={geo} embedded={embedded} />
    </div>
  );
}

/*
 * Labels: plain DOM in the page's own React tree, moved each frame by one projector inside the canvas.
 * (One React root per label raced with unmounting and threw when the scene closed.)
 */
interface Slot { key: string; x: number; y: number; z: number; clamp?: boolean; clear?: boolean }
const slots: { list: Slot[] } = { list: [] };
/**
 * Each label's element, by its key. A label keeps its element for as long as it is in the page, whatever re-renders
 * around it. (The elements used to sit in the slots themselves, which every render replaces: a re-render that kept a
 * label's element could leave its new slot without one, and the label then stood still while the scene moved, as when
 * the drawer opens beside the ring.)
 */
const labelEls = new Map<string, HTMLElement>();

/** How far above its point a person's tag sits (the `.sim-tag` rule in demo.css). */
const TAG_LIFT = 12;

/** The boxes of the HUD over the scene (the counts, the chips, "Whole building"), in the canvas's own pixels. */
function hudBoxes(canvas: HTMLElement): Box[] {
  const c = canvas.getBoundingClientRect();
  return [...document.querySelectorAll<HTMLElement>('.ex-hud:not(.off) > *')]
    .map((n) => n.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0)
    .map((r) => ({ l: r.left - c.left, r: r.right - c.left, t: r.top - c.top, b: r.bottom - c.top }));
}

function LabelProjector() {
  const v = useMemo(() => new THREE.Vector3(), []);
  // the HUD's boxes, measured a few times a second and only while a person's tag is up
  const hud = useRef<{ at: number; boxes: Box[] }>({ at: 0, boxes: [] });
  useFrame(({ camera, size, gl }) => {
    for (const sl of slots.list) {
      const el = labelEls.get(sl.key);
      if (!el) continue;
      if (!el.isConnected) {
        labelEls.delete(sl.key);
        continue;
      }
      v.set(sl.x, sl.y, sl.z).project(camera);
      const on = v.z > -1 && v.z < 1;
      let px = ((v.x + 1) / 2) * size.width;
      let py = ((1 - v.y) / 2) * size.height;
      // a tag wider than the room left at the edge stays on screen (it is centred on its point)
      if (sl.clamp) {
        const tag = el.firstElementChild as HTMLElement | null;
        const w = tag?.offsetWidth ?? 0;
        px = Math.min(size.width - w / 2 - 8, Math.max(w / 2 + 8, px));
        // and a person's tag never sits under the HUD (on a phone, "Whole building" is right where the camera lands)
        if (sl.clear && tag) {
          const now = performance.now();
          if (now - hud.current.at > 200) hud.current = { at: now, boxes: hudBoxes(gl.domElement) };
          const h = tag.offsetHeight;
          py = tagTopClearOf(hud.current.boxes, { l: px - w / 2, r: px + w / 2, top: py - TAG_LIFT - h, h }) + h + TAG_LIFT;
        }
      }
      el.style.transform = `translate3d(${px}px, ${py}px, 0)`;
      el.style.visibility = on ? 'visible' : 'hidden';
    }
  });
  return null;
}

interface LabelSpec { key: string; at: [number, number, number]; layer: number; node: ReactNode; clamp?: boolean; clear?: boolean }

function Labels({ model, compiled, geo, embedded }: { model: BuildingModel; compiled: Compiled; geo: Geo; embedded: boolean }) {
  const run = useStore((s) => s.run);
  const haunting = useStore((s) => s.haunting);
  const showHeat = useStore((s) => s.showHeat);
  const hover = useStore((s) => s.hoverGhost);
  const selected = useStore((s) => s.selectedGhost);
  const haunt = useStore((s) => s.haunt);
  const runWards = useStore((s) => s.runWards);
  const t = useStore((s) => s.t);
  const layer = useUi((s) => s.layer);
  const view = useUi((s) => s.view);
  const chokeHot = useUi((s) => s.chokeHot);
  const chokeSel = useUi((s) => s.chokeSel);
  const heatHot = useUi((s) => s.heatHot);
  // before any fire (the app only): the ring on the suggested spot, where a fire would start
  const ringAt = useStore((s) => (!embedded && s.tab === 'simulate' && !fireOnScreen(s) ? s.ignition : -1));
  const groups = useMemo(() => (haunting ? groupChokepoints(haunting.chokepoints, (x, y) => placeName(compiled, x, y)) : []), [haunting, compiled]);
  const inView = (v: string) => !embedded && layer === 'results' && view === v;

  // room names are set into the floor and exits carry signs; only what you point at floats
  const list: LabelSpec[] = [];
  if (ringAt >= 0) {
    const p = fireCellAt(compiled, ringAt);
    const [x, z] = toWorld(geo, p.x, p.y);
    list.push({ key: 'ring', at: [x, 0.05, z], layer: 1, node: <span className="arr-ring"><i /></span> });
  }
  const heat = !!(showHeat && haunting);
  if (heat && !embedded) {
    // the places that go wrong, numbered by their row; a row under the pointer lights its marks and names its place
    const nums = chokeNumbers(groups, haunting!.chokepoints.length);
    const lit = chokeHot ?? chokeSel;
    haunting!.chokepoints.forEach((c, i) => {
      const [x, z] = toWorld(geo, c.x, c.y);
      const on = lit !== null && nums[i] === lit + 1;
      list.push({ key: `c${i}`, at: [x, 0.4, z], layer: 3, node: <span className={`sim-mark${on ? ' lit' : ''}`}>{nums[i]}</span> });
    });
    const g = inView('crowds') ? groups[lit ?? 0] : undefined;
    if (g) {
      const c = haunting!.chokepoints[g.idx[0]];
      const [x, z] = toWorld(geo, c.x, c.y);
      list.push({ key: 'ctag', at: [x, 0.4, z], layer: 4, clamp: true, node: <div className="sim-tag ctag"><i />{g.place}</div> });
    }
  }
  // a row or a picked person is one of the run's own lost, heat map or not; only the heat map's marks are the crowds'
  const who = tagTarget({ hover, selected, pooled: heatHot, heat, runLost: run?.ghosts.length ?? 0, poolLost: haunting?.ghosts.length ?? 0 });
  const g = !who ? undefined : who.from === 'crowds' ? haunting!.ghosts[who.i] : run!.ghosts[who.i];
  if (g && who && (who.from === 'crowds' || t >= g.timeS)) {
    const [x, z] = toWorld(geo, g.x, g.y);
    list.push({
      key: 'tip',
      at: [x, GHOST_Y + 0.4, z],
      layer: 4,
      clamp: true,
      clear: !embedded,
      node: embedded ? (
        <div className="tip">
          <i>// {g.epitaph}</i>
          {g.causes.map((c) => CAUSE_LABELS[c as keyof typeof CAUSE_LABELS]).join(' · ')}
        </div>
      ) : (
        <div className="sim-tag" style={{ ['--c' as string]: CAUSE_COLOR[g.causes[0]] }}>
          <i />{who.from === 'crowds' ? 'Lost' : personName(run!, who.i)} <span>{fmtTime(g.timeS)} · {causeText(g.causes[0])}</span>
        </div>
      ),
    });
  }
  // the worst place, stamped; struck through once the fixes have moved it, with the new one beside it
  const worstOn = inView('worst') && !haunt.searching;
  if (worstOn && haunt.before?.length) {
    const p = fireCellAt(compiled, haunt.before[0].cell);
    const [x, z] = toWorld(geo, p.x, p.y);
    const cold = !!haunt.after && haunt.replay === 'after';
    list.push({ key: `stampA${haunt.before[0].cell}`, at: [x, 0.3, z], layer: 2, node: <div className={`sim-stamp land${cold ? ' cold' : ''}`}><b>{one(haunt.before[0].meanGhosts)}</b></div> });
  }
  if (worstOn && haunt.after?.length && haunt.replay === 'after') {
    const p = fireCellAt(compiled, haunt.after[0].cell);
    const [x, z] = toWorld(geo, p.x, p.y);
    list.push({ key: `stampB${haunt.after[0].cell}-${one(haunt.after[0].meanGhosts)}`, at: [x, 0.3, z], layer: 2, node: <div className="sim-stamp land late"><b>{one(haunt.after[0].meanGhosts)}</b></div> });
  }
  // the fixes: on the plan while you place them, and on the "after" replay
  const fixes = inView('worst') ? haunt.wards : runWards ?? [];
  fixes.forEach((w) => {
    const at = fixAt(model, compiled, w);
    if (!at) return;
    const [x, z] = toWorld(geo, at.x, at.y);
    const Ic = FIX_ICON[w.kind];
    list.push({ key: `fix${fixKey(w)}`, at: [x, w.kind === 'fireDoor' ? WALL_H : 0.3, z], layer: 2, node: <span className={`sim-badge${w.kind === 'exitSign' ? ' out' : ''}`}><Ic /></span> });
  });

  slots.list = list.map((l) => ({ key: l.key, x: l.at[0], y: l.at[1], z: l.at[2], clamp: l.clamp, clear: l.clear }));
  // labels that have left the page give up their place in the register
  useEffect(() => {
    for (const [key, el] of labelEls) if (!el.isConnected) labelEls.delete(key);
  });
  return (
    <div className="labels" aria-hidden="true">
      {list.map((l) => (
        <div
          key={l.key}
          className={`lblw l${l.layer}`}
          ref={(el) => {
            if (el) labelEls.set(l.key, el);
          }}
        >
          {l.node}
        </div>
      ))}
    </div>
  );
}

/** Where a fix's mark stands, in plan metres: its doorway's middle, or where it was put (an extinguisher without one sits mid-room). */
function fixAt(model: BuildingModel, C: Compiled, w: Ward): { x: number; y: number } | null {
  if (w.kind === 'fireDoor') {
    const d = model.doors.find((dd) => dd.id === w.ref);
    if (!d) return null;
    const cells = decodeRuns(d.cells);
    let sx = 0;
    let sy = 0;
    for (const c of cells) {
      sx += c % model.width;
      sy += Math.floor(c / model.width);
    }
    return { x: (sx / cells.length + 0.5) * CELL_SIZE_M, y: (sy / cells.length + 0.5) * CELL_SIZE_M };
  }
  if (w.x !== undefined && w.y !== undefined) return { x: w.x, y: w.y };
  const ri = model.rooms.findIndex((r) => r.id === w.ref);
  const room = C.rooms[ri];
  if (!room) return null;
  const c = room.cells[Math.floor(room.cells.length / 2)];
  return { x: ((c % model.width) + 0.5) * CELL_SIZE_M, y: (Math.floor(c / model.width) + 0.5) * CELL_SIZE_M };
}

/** One soft key light from the north-west, its shadow box sized to the building. */
function KeyLight({ geo }: { geo: Geo }) {
  const ref = useRef<THREE.DirectionalLight>(null);
  useEffect(() => {
    const l = ref.current;
    if (!l) return;
    const r = Math.max(geo.W, geo.H) * 0.62 + 4;
    const cam = l.shadow.camera;
    cam.left = -r;
    cam.right = r;
    cam.top = r;
    cam.bottom = -r;
    cam.near = 1;
    cam.far = 160;
    cam.updateProjectionMatrix();
    l.shadow.mapSize.set(2048, 2048);
    l.shadow.bias = -0.0006;
    l.shadow.normalBias = 0.03;
    l.shadow.radius = 4;
    l.target.position.set(0, 0, 0);
    l.target.updateMatrixWorld();
  }, [geo.W, geo.H]);
  return <directionalLight ref={ref} position={[-geo.W * 0.32, 42, -geo.H * 0.45]} intensity={1.35} color="#EFE6FF" castShadow />;
}

/** Bloom: fire, ghosts and exit signs glow; walls and floor stay matte. Takes over rendering. */
function Bloom() {
  const { gl, scene, camera, size } = useThree();
  const composer = useMemo(() => {
    const c = new EffectComposer(gl);
    c.addPass(new RenderPass(scene, camera));
    c.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), 0.42, 0.45, 0.88));
    c.addPass(new OutputPass());
    return c;
  }, [gl, scene, camera]);
  useEffect(() => {
    composer.setPixelRatio(gl.getPixelRatio());
    composer.setSize(size.width, size.height);
  }, [composer, gl, size.width, size.height]);
  useEffect(() => () => composer.dispose(), [composer]);
  useFrame((_, dt) => composer.render(dt), 1);
  return null;
}

/** A lit EXIT sign over every exit, readable from either side. */
function ExitSigns({ compiled, geo }: { compiled: Compiled; geo: Geo }) {
  const fontsV = useFontsVersion();
  const tex = useMemo(() => exitSignTexture(), [fontsV]);
  useEffect(() => () => tex.dispose(), [tex]);
  const signs = useMemo(
    () =>
      compiled.exits.map((e) => {
        let x0 = Infinity;
        let x1 = -Infinity;
        let y0 = Infinity;
        let y1 = -Infinity;
        for (const c of e.cells) {
          const x = c % compiled.w;
          const y = (c - x) / compiled.w;
          x0 = Math.min(x0, x);
          x1 = Math.max(x1, x);
          y0 = Math.min(y0, y);
          y1 = Math.max(y1, y);
        }
        const [x, z] = toWorld(geo, e.cx, e.cy);
        return { id: e.id, x, z, turn: x1 - x0 >= y1 - y0 ? 0 : Math.PI / 2 };
      }),
    [compiled, geo.W, geo.H],
  );
  return (
    <>
      {signs.map((s) => (
        <group key={s.id} position={[s.x, WALL_H - 0.35, s.z]} rotation-y={s.turn} userData={{ solid: 'sign' }}>
          <mesh>
            <boxGeometry args={[1.08, 0.42, 0.06]} />
            <meshStandardMaterial color="#121A0E" roughness={0.6} />
          </mesh>
          {[0, Math.PI].map((r) => (
            <mesh key={r} rotation-y={r} position={[0, 0, r ? -0.032 : 0.032]}>
              <planeGeometry args={[1, 0.375]} />
              <meshBasicMaterial map={tex} color={[1.7, 1.7, 1.7]} toneMapped={false} />
            </mesh>
          ))}
        </group>
      ))}
    </>
  );
}

/** Home: the whole plan in frame, from the line the opening view always stands on (home.ts). */
function homeView(geo: Geo, topDown: boolean, aspect = 1.6) {
  const d = homeDistance(geo.W, geo.H, aspect);
  return {
    target: new THREE.Vector3(0, 0, 0),
    pos: topDown ? new THREE.Vector3(0, d * 1.15, 0.01) : new THREE.Vector3(0, d * HOME_UP, d * HOME_BACK),
  };
}

/** Orbit controls, plus a gentle ease to a chosen ghost and back home when it's let go. */
function CameraRig({ geo, embedded }: { geo: Geo; embedded: boolean }) {
  const { camera, size, gl, scene } = useThree();
  // the dev server lets a browser proof click a point of the plan (plan metres → page pixels), and ask what the view
  // shows at a point of the page: the first solid thing a line from the camera meets there (the floor, a wall, a
  // window, furniture, a door), and where on the plan
  useEffect(() => {
    if (!import.meta.env.DEV || embedded) return;
    Object.assign(window, {
      __exitusScreen: (x: number, y: number) => {
        const [wx, wz] = toWorld(geo, x, y);
        const v = new THREE.Vector3(wx, 0, wz).project(camera);
        const r = gl.domElement.getBoundingClientRect();
        return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
      },
      __exitusUnder: (pageX: number, pageY: number) => {
        const r = gl.domElement.getBoundingClientRect();
        const ray = new THREE.Raycaster();
        camera.updateMatrixWorld();
        ray.setFromCamera(new THREE.Vector2(((pageX - r.left) / r.width) * 2 - 1, 1 - ((pageY - r.top) / r.height) * 2), camera);
        const solid: THREE.Object3D[] = [];
        scene.traverse((o) => {
          if (o.userData.solid) solid.push(o);
        });
        const kindOf = (o: THREE.Object3D | null): string | null => (o ? (o.userData.solid as string | undefined) ?? kindOf(o.parent) : null);
        const hit = ray.intersectObjects(solid, true)[0];
        return hit ? { kind: kindOf(hit.object), x: hit.point.x - geo.ox, y: hit.point.z - geo.oz, height: hit.point.y } : null;
      },
    });
  }, [camera, gl, geo, embedded, scene]);
  const aspect = Math.round((size.width / Math.max(1, size.height)) * 10) / 10;
  const controls = useRef<OrbitControlsImpl>(null);
  const topDown = useStore((s) => s.topDown);
  const selected = useStore((s) => s.selectedGhost);
  const run = useStore((s) => s.run);
  const goal = useRef<{ target: THREE.Vector3; pos: THREE.Vector3 } | null>(null);
  const away = useRef(false);
  const director = useStore((s) => s.director);
  const focusPoint = useUi((s) => s.focusPoint);
  const layer = useUi((s) => s.layer);
  const view = useUi((s) => s.view);
  const armed = useStore((s) => !!s.wardTool);
  // the twelve crowds, the worst place and placing a fix all want the whole building in view
  const overview = !embedded && (armed || (layer === 'results' && (view === 'crowds' || view === 'worst')));
  const shots = useShots(run, geo);
  const shot = useRef({ target: new THREE.Vector3(), pos: new THREE.Vector3() });
  // the person has turned the camera themselves since it was last put home
  const moved = useRef(false);
  useEffect(() => {
    const h = homeView(geo, topDown, aspect);
    camera.position.copy(h.pos);
    camera.lookAt(h.target);
    controls.current?.target.copy(h.target);
    controls.current?.update();
    goal.current = null;
    away.current = false;
    moved.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geo.W, geo.H, topDown, camera]);
  // Your plan was just run: the scene opens where the plan was seen, from overhead, and tilts down into 3D (the board's
  // "carry"). With reduced motion it opens straight on the 3D view.
  const carry = useUi((s) => s.carry);
  // while it tilts, the auto camera holds the whole building; then it picks its shots as usual
  const carryUntil = useRef(0);
  useEffect(() => {
    if (!carry || embedded) return;
    useUi.setState({ carry: false });
    if (topDown || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const over = homeView(geo, true, aspect);
    camera.position.copy(over.pos);
    camera.lookAt(over.target);
    controls.current?.target.copy(over.target);
    controls.current?.update();
    goal.current = homeView(geo, false, aspect);
    carryUntil.current = performance.now() + 1800;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [carry, geo]);
  // the stage changed shape (a drawer opened, the window turned): glide home to fit it, unless the camera is the
  // person's or the director's (the director frames each shot for the new shape by itself)
  const firstAspect = useRef(true);
  useEffect(() => {
    if (firstAspect.current) {
      firstAspect.current = false;
      return;
    }
    if (moved.current || away.current || useStore.getState().director) return;
    goal.current = homeView(geo, topDown, aspect);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aspect]);
  useEffect(() => {
    const c = controls.current;
    if (!c) return;
    const g = selected !== null ? run?.ghosts[selected] : undefined;
    const p = g ?? focusPoint;
    if (!p) {
      if (away.current) goal.current = homeView(geo, topDown, aspect);
      away.current = false;
      return;
    }
    const [x, z] = toWorld(geo, p.x, p.y);
    const target = new THREE.Vector3(x, g ? 1.4 : 0.6, z);
    const dir = camera.position.clone().sub(c.target).normalize();
    goal.current = { target, pos: target.clone().add(dir.multiplyScalar(g ? 13 : 16)) };
    away.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, run, focusPoint]);
  // the picture is drawn higher while the start strip stands under it (the shell says by how many pixels), and eases
  // back down when the strip becomes the dock. The camera itself doesn't move: only the view of it shifts.
  const lift = useRef({ at: 0, want: 0, since: 0, w: 0, h: 0, first: true });
  useFrame((_, dt) => {
    if (embedded) return;
    const L = lift.current;
    const want = useUi.getState().lift;
    const now = performance.now();
    if (want !== L.want) {
      L.want = want;
      L.since = now;
    }
    if (L.at === want && L.w === size.width && L.h === size.height) return;
    // coming down (a fire was just started), it waits for the burst where the fire was started, then settles
    const waits = want < L.at && now - L.since < 650;
    const near = Math.abs(want - L.at) < 0.5;
    if (L.first || reduceMotion || near) L.at = want;
    else if (!waits) L.at += (want - L.at) * (1 - Math.exp(-Math.min(dt, 0.05) * 5));
    L.w = size.width;
    L.h = size.height;
    L.first = false;
    const cam = camera as THREE.PerspectiveCamera;
    if (L.at === 0) cam.clearViewOffset();
    else cam.setViewOffset(size.width, size.height, 0, L.at, size.width, size.height);
  });
  // Taking the camera ends the auto camera's cut. In the app that takes a drag, a wheel or a pinch: a plain press on
  // the floor starts a fire (or picks someone), and the auto camera is there to show it. The same ruler that tells the
  // floor a click from a drag decides it (press.ts), so one press is never both.
  const take = () => {
    goal.current = null;
    moved.current = true;
    if (useStore.getState().director) useStore.getState().setDirector(false);
  };
  useEffect(() => {
    if (embedded) return;
    const el = gl.domElement;
    const onDown = (e: PointerEvent) => {
      // a second finger (a pinch) is a drag from the start
      if (presses.press(e.pointerId, e.clientX, e.clientY, e.pointerType)) take();
    };
    const onMove = (e: PointerEvent) => {
      // the moment the press strays past its allowance (wider for a finger than for a mouse)
      if (presses.move(e.pointerId, e.clientX, e.clientY)) take();
    };
    const onUp = (e: PointerEvent) => presses.lift(e.pointerId);
    el.addEventListener('pointerdown', onDown);
    // a press that began on the scene is followed wherever it goes
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    el.addEventListener('wheel', take, { passive: true });
    return () => {
      el.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      el.removeEventListener('wheel', take);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gl, embedded]);
  useFrame((_, dt) => {
    const c = controls.current;
    if (!c) return;
    // director: frame the shot for this moment of the run (the fire, a jam, a death, the busiest exit), or the whole building
    if (director && selected === null && !focusPoint && !topDown) {
      const sh = overview || performance.now() < carryUntil.current ? null : shotAt(shots, playhead.t);
      const home = homeView(geo, topDown, aspect);
      if (sh) {
        const [x, z] = toWorld(geo, sh.x, sh.y);
        shot.current.target.set(x, 0.9, z);
        const yaw = sh.yaw;
        shot.current.pos.set(x + Math.sin(yaw) * sh.d * 0.62, sh.d * 0.78, z + Math.cos(yaw) * sh.d * 0.62);
      } else {
        shot.current.target.copy(home.target);
        shot.current.pos.copy(home.pos);
      }
      const k = reduceMotion ? 1 : 1 - Math.exp(-Math.min(dt, 0.05) * (sh ? 1.5 : 1.1));
      c.target.lerp(shot.current.target, k);
      camera.position.lerp(shot.current.pos, k);
      c.update();
      return;
    }
    const g = goal.current;
    if (!g) return;
    const k = reduceMotion ? 1 : 1 - Math.exp(-Math.min(dt, 0.05) * 4.2);
    c.target.lerp(g.target, k);
    camera.position.lerp(g.pos, k);
    c.update();
    if (c.target.distanceTo(g.target) < 0.02 && camera.position.distanceTo(g.pos) < 0.05) goal.current = null;
  });
  return (
    <OrbitControls
      ref={controls}
      makeDefault
      enableDamping
      dampingFactor={0.12}
      enableZoom={!embedded}
      enablePan={!embedded}
      maxPolarAngle={Math.PI / 2.2}
      minDistance={4}
      maxDistance={Math.max(geo.W, geo.H) * 3 + 20}
      // the landing page's hero: any press takes the camera, as it always did there
      onStart={() => {
        if (embedded) take();
      }}
    />
  );
}

/** Advances the playhead while playing, runs the death-moment clock, and tells React the time ~10× a second. */
function Playback() {
  const last = useRef(0);
  useFrame((_, delta) => {
    const { playing, speed, run, setT, setPlaying } = useStore.getState();
    const now = performance.now();
    const before = playhead.t;
    if (run && playing) {
      playhead.t = Math.min(run.durationS, playhead.t + Math.min(delta, 0.1) * speed);
      if (playhead.t >= run.durationS) setPlaying(false);
    }
    const born = ghostFx.latest;
    syncGhostFx(run, before, playhead.t, !!run && playing, now);
    if (!run) return;
    // a death refreshes the panels at once, so the tombstone lands with the ghost
    if (now - last.current > 100 || !playing || ghostFx.latest !== born) {
      last.current = now;
      if (Math.abs(useStore.getState().t - playhead.t) > 1e-3) setT(playhead.t);
    }
  });
  return null;
}

function Building({ model, compiled, geo, embedded }: { model: BuildingModel; compiled: Compiled; geo: Geo; embedded: boolean }) {
  const wallRef = useRef<THREE.InstancedMesh>(null);
  const size = model.width * model.height;
  // windows and furniture are solid to the simulation but drawn as glass and as furniture
  const rects = useMemo(() => {
    const solid = Uint8Array.from(compiled.wall);
    const clear = (runs: number[] | undefined) => {
      if (!runs) return;
      const m = runsToMask(runs, size);
      for (let i = 0; i < m.length; i++) if (m[i]) solid[i] = 0;
    };
    clear(model.windows);
    model.props?.forEach((p) => clear(p.cells));
    return greedyRects(solid, model.width, model.height);
  }, [compiled, model, size]);
  const exitRects = useMemo(() => model.exits.flatMap((e) => greedyRects(runsToMask(e.cells, size), model.width, model.height).map((r) => ({ r, e }))), [model, size]);

  useEffect(() => {
    const m = wallRef.current;
    if (!m) return;
    const o = new THREE.Object3D();
    rects.forEach((r, i) => {
      const [x, z] = toWorld(geo, (r.x + r.w / 2) * CELL_SIZE_M, (r.y + r.h / 2) * CELL_SIZE_M);
      o.position.set(x, WALL_H / 2, z);
      o.scale.set(r.w * CELL_SIZE_M, WALL_H, r.h * CELL_SIZE_M);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
    });
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
  }, [rects, geo]);

  const fontsV = useFontsVersion();
  const floorTex = useMemo(() => floorTexture(compiled), [compiled, fontsV]);
  useEffect(() => () => floorTex.dispose(), [floorTex]);
  const wallMats = useMemo(() => {
    const side = new THREE.MeshStandardMaterial({ color: LOOK.wallSide, roughness: 0.88 });
    const top = new THREE.MeshStandardMaterial({ color: LOOK.wallTop, roughness: 0.7, emissive: '#2A1C44', emissiveIntensity: 0.55 });
    return [side, side, top, side, side, side];
  }, []);
  useEffect(() => () => { wallMats[0].dispose(); wallMats[2].dispose(); }, [wallMats]);

  const onFloorClick = (e: ThreeEvent<MouseEvent>) => {
    // a drag, not a click: in the app by the ruler the camera goes by too; the landing page's hero as it always did
    if (embedded ? e.delta > 4 : presses.dragged) return;
    e.stopPropagation();
    const x = e.point.x - geo.ox;
    const y = e.point.z - geo.oz;
    const st = useStore.getState();
    const cx = Math.floor(x / CELL_SIZE_M);
    const cy = Math.floor(y / CELL_SIZE_M);
    if (cx < 0 || cy < 0 || cx >= compiled.w || cy >= compiled.h) return;
    const nav = cy * compiled.w + cx;
    if (st.tab !== 'simulate') return;
    if (!embedded && st.wardTool) return placeAt(x, y);
    const ui = useUi.getState();
    // once the worst place is found, the plan is for fixes: a click asks for one, and while "Search again" runs (the
    // fixes are frozen) it does nothing. Only a first search still gives way to a new fire.
    if (!embedded && ui.layer === 'results' && ui.view === 'worst' && st.haunt.before) return st.haunt.searching ? undefined : needAFix();
    // before any fire a ring marks the suggested spot: a click inside the ring starts that fire (the one already
    // worked out), whatever cell of the same room is under the pointer
    const at = { x: e.nativeEvent.clientX, y: e.nativeEvent.clientY };
    const ring = !embedded && !fireOnScreen(st) ? ringOnPage() : null;
    const f = ring ? ringSpot(compiled, compiled.navToFire[nav], st.ignition, Math.hypot(at.x - ring.x, at.y - ring.y), ring.r) : compiled.navToFire[nav];
    if (!(ring && f === st.ignition) && !canIgnite(nav)) {
      st.showToast('Fires start on open floor, inside a room.', undefined, 'warn');
      return;
    }
    // the click is the action: the fire moves and the run plays, so nothing needs to say "now press Run"
    if (!embedded) return startFire(f, at);
    st.setIgnition(f);
    void st.runSim();
  };

  const canIgnite = (nav: number) => {
    const f = compiled.navToFire[nav];
    return !!compiled.fireFlammable[f] && compiled.fireRoom[f] >= 0 && !compiled.wall[nav];
  };

  /** A ghost of the click follows the pointer: an ember where a fire would start, the ward's colour where it would go. */
  const onFloorMove = (e: ThreeEvent<PointerEvent>) => {
    const st = useStore.getState();
    const el = e.nativeEvent.target as HTMLElement | null;
    const x = e.point.x - geo.ox;
    const y = e.point.z - geo.oz;
    const cx = Math.floor(x / CELL_SIZE_M);
    const cy = Math.floor(y / CELL_SIZE_M);
    const inside = cx >= 0 && cy >= 0 && cx < compiled.w && cy < compiled.h;
    const nav = cy * compiled.w + cx;
    let ok = false;
    floorCursor.x = e.point.x;
    floorCursor.z = e.point.z;
    let show = false;
    if (inside && !embedded && st.wardTool && st.model && st.compiled) {
      // where the fix would land (fire doors snap to the nearest doorway), lilac when it can go there
      const spot = evalSpot(st.model, st.compiled, st.haunt.wards, st.wardTool, x, y, st.wardMove);
      ok = spot.ok;
      show = true;
      [floorCursor.x, floorCursor.z] = toWorld(geo, spot.x, spot.y);
      floorCursor.color = ok ? '#C59EFF' : '#8B8199';
    } else if (inside && st.tab === 'simulate') {
      ok = canIgnite(nav);
      show = ok;
      floorCursor.color = '#FF8A3D';
    }
    floorCursor.on = show;
    floorCursor.dashed = show && !ok;
    if (el) el.style.cursor = st.wardTool && !embedded ? (ok ? 'crosshair' : 'not-allowed') : ok ? 'pointer' : '';
  };
  const onFloorOut = (e: ThreeEvent<PointerEvent>) => {
    floorCursor.on = false;
    const el = e.nativeEvent.target as HTMLElement | null;
    if (el) el.style.cursor = '';
  };

  return (
    <group>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0, 0]} onClick={onFloorClick} onPointerMove={onFloorMove} onPointerOut={onFloorOut} receiveShadow userData={{ solid: 'floor' }}>
        <planeGeometry args={[geo.W, geo.H]} />
        <meshStandardMaterial map={floorTex} roughness={0.93} metalness={0} />
      </mesh>
      <instancedMesh ref={wallRef} args={[undefined, wallMats, Math.max(1, rects.length)]} key={rects.length} castShadow receiveShadow userData={{ solid: 'wall' }}>
        <boxGeometry args={[1, 1, 1]} />
      </instancedMesh>
      <Windows model={model} geo={geo} wallMat={wallMats[0]} />
      {exitRects.map(({ r }, i) => {
        const [x, z] = toWorld(geo, (r.x + r.w / 2) * CELL_SIZE_M, (r.y + r.h / 2) * CELL_SIZE_M);
        return (
          <mesh key={`e${i}`} position={[x, 0.03, z]} rotation-x={-Math.PI / 2}>
            <planeGeometry args={[r.w * CELL_SIZE_M + 0.3, r.h * CELL_SIZE_M + 0.3]} />
            <meshBasicMaterial color={[0.95, 1.6, 0.55]} toneMapped={false} />
          </mesh>
        );
      })}
    </group>
  );
}


interface GhostView {
  occId?: number;
  x: number;
  y: number;
  timeS: number;
  epitaph: string;
  causes: string[];
  idx: number;
  small: boolean;
}

const GHOST_Y = 3.1; // above the walls (2.6 m) and the smoke layer, so they read from any angle

function Ghosts({ geo, cast, embedded }: { geo: Geo; cast: Character[] | null; embedded: boolean }) {
  const run = useStore((s) => s.run);
  const haunting = useStore((s) => s.haunting);
  const showHeat = useStore((s) => s.showHeat);
  const hover = useStore((s) => s.hoverGhost);
  const selected = useStore((s) => s.selectedGhost);
  const heatHot = useUi((s) => s.heatHot);
  const shape = useMemo(ghostGeometry, []);
  const mat = useMemo(ghostMaterial, []);
  const body = useMemo(ghostBodyMaterial, []);
  useEffect(() => () => { shape.dispose(); mat.dispose(); body.dispose(); }, [shape, mat, body]);
  const tmp = useMemo(() => new THREE.Object3D(), []);
  const col = useMemo(() => new THREE.Color(), []);
  const list: GhostView[] = useMemo(() => {
    if (showHeat && haunting) return haunting.ghosts.map((g, idx) => ({ ...g, idx, small: true, timeS: 0 }));
    return (run?.ghosts ?? []).map((g, idx) => ({ ...g, idx, small: false }));
  }, [run, haunting, showHeat]);
  // one instanced mesh per look: each guest's own character once the crowd has loaded
  const groups = useMemo(() => {
    const kinds = cast ? cast.length : 1;
    const out: GhostView[][] = Array.from({ length: kinds }, () => []);
    list.forEach((v) => out[cast && v.occId !== undefined ? characterOf(v.occId, cast.length) : 0].push(v));
    return out;
  }, [list, cast]);
  const refs = useRef<(THREE.InstancedMesh | null)[]>([]);
  useFrame(({ clock, camera }) => {
    const time = clock.getElapsedTime();
    const now = performance.now();
    mat.uniforms.time.value = reduceMotion ? 0 : time;
    body.uniforms.time.value = reduceMotion ? 0 : time;
    groups.forEach((gl, gi) => {
      const m = refs.current[gi];
      if (!m) return;
      gl.forEach((g, i) => {
        // single run: the death clock decides; a haunting shows every ghost at rest
        const u = g.small ? 1 : progress(g.idx, RISE_MS, now);
        if (u < 0) tmp.scale.setScalar(0);
        else {
          const [x, z] = toWorld(geo, g.x, g.y);
          const bob = reduceMotion ? 0 : Math.sin(time * 1.6 + i * 1.7 + gi) * 0.12 * u;
          const rise = reduceMotion ? 1 : 1 - (1 - u) ** 3; // ease out: quick lift, soft arrival
          // the heat map's marks are the twelve crowds' pooled lost: their own index, never the run's
          const lit = g.small ? heatHot === g.idx : hover === g.idx || selected === g.idx;
          tmp.rotation.set(0, Math.atan2(camera.position.x - x, camera.position.z - z), 0);
          if (cast) {
            // the guest's own shape lifts out of where they fell and floats over the walls
            tmp.position.set(x, (GHOST_Y - 0.9) * rise + bob, z);
            tmp.scale.setScalar((g.small ? 0.6 : 0.88) * (0.7 + 0.3 * rise) * (lit ? 1.15 : 1));
          } else {
            tmp.position.set(x, 1.0 + (GHOST_Y - 1.0) * rise + bob, z);
            tmp.scale.setScalar((g.small ? 0.8 : 1.3) * (0.45 + 0.55 * rise) * (lit ? 1.35 : 1));
          }
          col.copy(COLORS.ghost).multiplyScalar(g.small ? 0.75 : (0.35 + 0.65 * rise) * (lit ? 1.15 : 1));
          m.setColorAt(i, col);
        }
        tmp.updateMatrix();
        m.setMatrixAt(i, tmp.matrix);
      });
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    });
  });
  if (!list.length) return null;
  return (
    <>
      {groups.map((gl, gi) =>
        gl.length ? (
          <instancedMesh
            key={`gh${gi}-${gl.length}-${showHeat}-${cast ? 'c' : 's'}`}
            ref={(m) => {
              refs.current[gi] = m;
            }}
            args={[cast ? cast[gi].poses.idle[0] ?? shape : shape, cast ? body : mat, gl.length]}
            frustumCulled={false}
            renderOrder={12}
            onPointerMove={(e) => {
              e.stopPropagation();
              if (e.instanceId === undefined) return;
              const v = gl[e.instanceId];
              if (!v || playhead.t < v.timeS) return;
              // two lists, two indexes: the run's own lost go to the store, the heat map's pooled marks to the shell
              if (!v.small) useStore.getState().setHoverGhost(v.idx);
              else if (useUi.getState().heatHot !== v.idx) useUi.setState({ heatHot: v.idx });
            }}
            onPointerOut={() => {
              if (useUi.getState().heatHot !== null) useUi.setState({ heatHot: null });
              if (useStore.getState().hoverGhost !== null) useStore.getState().setHoverGhost(null);
            }}
            onClick={(e) => {
              if (e.instanceId === undefined || (embedded ? e.delta > 4 : presses.dragged)) return;
              e.stopPropagation();
              const v = gl[e.instanceId];
              if (!v || v.small || playhead.t < v.timeS) return;
              const st = useStore.getState();
              if (st.wardTool && !embedded) return;
              if (embedded) st.selectGhost(st.selectedGhost === v.idx ? null : v.idx);
              else if (st.selectedGhost === v.idx) st.selectGhost(null);
              else st.focusLost(v.idx);
            }}
          />
        ) : null,
      )}
    </>
  );
}

/**
 * Where someone fell: a rose ring pulses out across the floor as they die, then stays as a
 * faint mark; a thin trail of light follows the ghost up while it rises.
 */
function DeathMarks({ geo }: { geo: Geo }) {
  const run = useStore((s) => s.run);
  const showHeat = useStore((s) => s.showHeat);
  const rings = useRef<THREE.InstancedMesh>(null);
  const trails = useRef<THREE.InstancedMesh>(null);
  const tmp = useMemo(() => new THREE.Object3D(), []);
  const col = useMemo(() => new THREE.Color(), []);
  const n = run?.ghosts.length ?? 0;
  useFrame(() => {
    const rm = rings.current;
    const tm = trails.current;
    if (!rm || !tm || !run) return;
    const now = performance.now();
    for (let i = 0; i < n; i++) {
      const g = run.ghosts[i];
      const [x, z] = toWorld(geo, g.x, g.y);
      const u = progress(i, RING_MS, now);
      tmp.rotation.set(-Math.PI / 2, 0, 0);
      tmp.position.set(x, 0.04, z);
      if (u < 0) tmp.scale.setScalar(0);
      else if (u < 1 && !reduceMotion) {
        const e = 1 - (1 - u) ** 2;
        tmp.scale.setScalar(0.6 + 2.4 * e);
        col.copy(COLORS.lost).multiplyScalar((1 - u) ** 1.3);
      } else {
        tmp.scale.setScalar(0.55);
        col.copy(COLORS.lost).multiplyScalar(0.4);
      }
      tmp.updateMatrix();
      rm.setMatrixAt(i, tmp.matrix);
      rm.setColorAt(i, col);

      const r = progress(i, RISE_MS, now);
      tmp.rotation.set(0, 0, 0);
      if (r < 0 || r >= 1 || reduceMotion) tmp.scale.setScalar(0);
      else {
        const top = 1.0 + (GHOST_Y - 1.0) * (1 - (1 - r) ** 3);
        tmp.position.set(x, (0.1 + top) / 2, z);
        tmp.scale.set(0.05, Math.max(0.01, top - 0.1), 0.05);
        col.copy(COLORS.ghost).multiplyScalar(0.7 * (1 - r));
        tm.setColorAt(i, col);
      }
      tmp.updateMatrix();
      tm.setMatrixAt(i, tmp.matrix);
    }
    rm.instanceMatrix.needsUpdate = true;
    tm.instanceMatrix.needsUpdate = true;
    if (rm.instanceColor) rm.instanceColor.needsUpdate = true;
    if (tm.instanceColor) tm.instanceColor.needsUpdate = true;
  });
  if (!run || n === 0 || showHeat) return null;
  return (
    <>
      <instancedMesh ref={rings} args={[undefined, undefined, n]} key={`ring${n}-${run.config.seed}-${run.config.ignitionCell}`} frustumCulled={false} renderOrder={11}>
        <ringGeometry args={[0.32, 0.44, 40]} />
        <meshBasicMaterial transparent blending={THREE.AdditiveBlending} depthWrite={false} side={THREE.DoubleSide} />
      </instancedMesh>
      <instancedMesh ref={trails} args={[undefined, undefined, n]} key={`trail${n}-${run.config.seed}-${run.config.ignitionCell}`} frustumCulled={false} renderOrder={11}>
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial transparent blending={THREE.AdditiveBlending} depthWrite={false} />
      </instancedMesh>
    </>
  );
}

/** Rebuilds fire state at time t from the recorded changes; incremental while playing forward. */
function useFireState(run: RecordedRun | null, fsize: number) {
  const st = useRef({ state: new Uint8Array(fsize), idx: 0, t: -1, run: null as RecordedRun | null });
  return (t: number) => {
    const s = st.current;
    if (s.run !== run || t < s.t || s.state.length !== fsize) {
      s.state = new Uint8Array(fsize);
      s.idx = 0;
      s.run = run;
    }
    s.t = t;
    if (!run) return s.state;
    const ch = run.fireChanges;
    while (s.idx < ch.length && ch[s.idx] <= t + 1e-6) {
      s.state[ch[s.idx + 1]] = ch[s.idx + 2];
      s.idx += 3;
    }
    return s.state;
  };
}

/** One looping clip of real fire for every flame, started on first use. */
let footage: { el: HTMLVideoElement; tex: THREE.VideoTexture } | null = null;
function flameFootage() {
  if (footage) return footage;
  const el = document.createElement('video');
  el.src = `${import.meta.env.BASE_URL}fx/flames.mp4`;
  el.muted = true;
  el.loop = true;
  el.playsInline = true;
  el.preload = 'auto';
  el.setAttribute('playsinline', '');
  el.setAttribute('muted', '');
  void el.play().catch(() => {});
  const tex = new THREE.VideoTexture(el);
  tex.colorSpace = THREE.SRGBColorSpace;
  footage = { el, tex };
  return footage;
}

function Fire({ compiled, geo }: { compiled: Compiled; geo: Geo }) {
  const run = useStore((s) => s.run);
  const flames = useRef<THREE.InstancedMesh>(null);
  const burnt = useRef<THREE.InstancedMesh>(null);
  const light = useRef<THREE.PointLight>(null);
  const fireAt = useFireState(run, compiled.fsize);
  const tmp = useMemo(() => new THREE.Object3D(), []);
  const max = compiled.fsize;
  const mat = useMemo(flameMaterial, []);
  const film = useMemo(flameFootage, []);
  const filmMat = useMemo(() => videoFlameMaterial(film.tex), [film]);
  useEffect(() => () => filmMat.dispose(), [filmMat]);
  const geom = useMemo(() => {
    const g = new THREE.PlaneGeometry(1, 1);
    const seeds = new Float32Array(max);
    for (let i = 0; i < max; i++) seeds[i] = (Math.sin(i * 12.9898) * 43758.5453) % 1;
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));
    return g;
  }, [max]);
  const EMBERS = 240;
  const emberGeom = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(EMBERS * 3), 3));
    return g;
  }, []);
  const emberMat = useMemo(
    () => new THREE.PointsMaterial({ map: sparkTexture(), size: 0.2, color: '#FFC07A', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }),
    [],
  );
  // a soft glow around the flames, so the fire has body as well as tongues
  const GLOWS = 140;
  const glowGeom = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(GLOWS * 3), 3));
    return g;
  }, []);
  const glowMat = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const cg = c.getContext('2d')!;
    const gr = cg.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255, 200, 120, 1)');
    gr.addColorStop(0.25, 'rgba(255, 120, 40, 0.6)');
    gr.addColorStop(0.6, 'rgba(200, 50, 20, 0.18)');
    gr.addColorStop(1, 'rgba(120, 20, 10, 0)');
    cg.fillStyle = gr;
    cg.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return new THREE.PointsMaterial({ map: tex, size: 2.4, transparent: true, opacity: 0.32, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
  }, []);
  useEffect(() => () => { mat.dispose(); geom.dispose(); emberGeom.dispose(); emberMat.map?.dispose(); emberMat.dispose(); glowGeom.dispose(); glowMat.map?.dispose(); glowMat.dispose(); }, [mat, geom, emberGeom, emberMat, glowGeom, glowMat]);
  const burning = useRef<number[]>([]);
  useFrame(({ clock }) => {
    const fm = flames.current;
    const bm = burnt.current;
    if (!fm || !bm) return;
    const state = fireAt(playhead.t);
    const time = reduceMotion ? 0 : clock.getElapsedTime();
    mat.uniforms.time.value = time;
    const filmed = film.el.readyState >= 2;
    const want = filmed ? filmMat : mat;
    if (fm.material !== want) fm.material = want;
    // upload the clip's current frame even where the browser holds back video frame callbacks
    if (filmed && !film.el.paused) film.tex.needsUpdate = true;
    const list = burning.current;
    list.length = 0;
    let nb = 0;
    let sx = 0;
    let sz = 0;
    for (let f = 0; f < max; f++) {
      const s = state[f];
      if (s === 0) continue;
      const fx = f % compiled.fw;
      const fy = (f - fx) / compiled.fw;
      const [x, z] = toWorld(geo, fx * 0.5 + 0.25, fy * 0.5 + 0.25);
      // flames along the fire's edge and a sparse scatter inside it: a solid sheet of them reads as white
      const edge = s === 1 && ((fx > 0 && state[f - 1] !== 1) || (fx < compiled.fw - 1 && state[f + 1] !== 1) || (fy > 0 && state[f - compiled.fw] !== 1) || (fy < compiled.fh - 1 && state[f + compiled.fw] !== 1));
      if (s === 1 && (edge || (fx * 3 + fy * 5) % 4 === 0)) {
        const h = (edge ? 1.0 : 1.5) + 1.0 * Math.abs(Math.sin(f * 7.31));
        tmp.position.set(x, 0, z);
        tmp.rotation.set(0, 0, 0);
        tmp.scale.set(filmed ? 0.9 : 1.05, filmed ? h * 1.2 : h, 1);
        tmp.updateMatrix();
        fm.setMatrixAt(list.length, tmp.matrix);
        list.push(f);
        sx += x;
        sz += z;
      }
      tmp.position.set(x, 0.012, z);
      tmp.scale.set(0.5, 1, 0.5);
      tmp.updateMatrix();
      bm.setMatrixAt(nb++, tmp.matrix);
    }
    fm.count = list.length;
    bm.count = nb;
    fm.instanceMatrix.needsUpdate = true;
    bm.instanceMatrix.needsUpdate = true;
    // embers ride the heat up from burning cells and fade near the ceiling
    const pos = emberGeom.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < EMBERS; i++) {
      if (!list.length) { pos.setXYZ(i, 0, -50, 0); continue; }
      const f = list[(i * 7919) % list.length];
      const fx = f % compiled.fw;
      const fy = (f - fx) / compiled.fw;
      const [x, z] = toWorld(geo, fx * 0.5 + 0.25, fy * 0.5 + 0.25);
      const ph = (time * (0.22 + (i % 7) * 0.03) + i * 0.618) % 1;
      pos.setXYZ(i, x + Math.sin(i * 12.9 + time * 0.9) * 0.3 * (0.3 + ph), 0.25 + ph * 3.4, z + Math.cos(i * 4.1 + time * 0.7) * 0.3 * (0.3 + ph));
    }
    pos.needsUpdate = true;
    // points with nothing to show are not drawn at all (parked below the floor, they glowed under the building)
    emberGeom.setDrawRange(0, list.length ? EMBERS : 0);
    const gp = glowGeom.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < GLOWS; i++) {
      if (!list.length || i >= Math.max(6, list.length * 0.6)) { gp.setXYZ(i, 0, -50, 0); continue; }
      const f = list[(i * 7) % list.length];
      const fx = f % compiled.fw;
      const fy = (f - fx) / compiled.fw;
      const [x, z] = toWorld(geo, fx * 0.5 + 0.25, fy * 0.5 + 0.25);
      gp.setXYZ(i, x, 0.55 + 0.25 * Math.sin(time * 2.3 + i * 1.9), z);
    }
    gp.needsUpdate = true;
    glowGeom.setDrawRange(0, list.length ? Math.min(GLOWS, Math.max(6, Math.ceil(list.length * 0.6))) : 0);
    // the clip plays only while something is burning
    if (list.length) {
      if (film.el.paused) void film.el.play().catch(() => {});
    } else if (!film.el.paused) film.el.pause();
    glowMat.opacity = reduceMotion ? 0.3 : 0.26 + 0.08 * Math.sin(time * 9.1) * Math.sin(time * 3.7 + 1);
    const l = light.current;
    if (l) {
      if (list.length > 0) {
        l.position.set(sx / list.length, 1.4, sz / list.length);
        l.intensity = (3 + Math.sqrt(list.length) * 1.4) * (reduceMotion ? 1 : 0.8 + 0.2 * Math.sin(time * 11) * Math.sin(time * 4.3));
        l.distance = 5 + Math.sqrt(list.length) * 1.4;
      } else l.intensity = 0;
    }
  });
  return (
    <>
      <instancedMesh ref={flames} args={[geom, mat, max]} frustumCulled={false} renderOrder={10} />
      <instancedMesh ref={burnt} args={[undefined, undefined, max]} frustumCulled={false} receiveShadow>
        <boxGeometry args={[1, 0.01, 1]} />
        <meshStandardMaterial color={COLORS.burnt} roughness={1} />
      </instancedMesh>
      <points geometry={emberGeom} material={emberMat} frustumCulled={false} renderOrder={11} />
      <points geometry={glowGeom} material={glowMat} frustumCulled={false} renderOrder={9} />
      <pointLight ref={light} color="#FF8A3D" intensity={0} distance={10} decay={1.8} />
    </>
  );
}

function Smoke({ compiled, geo }: { compiled: Compiled; geo: Geo }) {
  const run = useStore((s) => s.run);
  const { fw, fh } = compiled;
  const tex = useMemo(() => {
    const t = new THREE.DataTexture(new Uint8Array(fw * fh), fw, fh, THREE.RedFormat, THREE.UnsignedByteType);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearFilter;
    t.unpackAlignment = 1;
    t.generateMipmaps = false;
    t.needsUpdate = true;
    return t;
  }, [fw, fh]);
  const mat = useMemo(() => smokeMaterial(tex), [tex]);
  const upper = useMemo(() => {
    const m2 = smokeMaterial(tex);
    m2.uniforms.layer.value = 1;
    return m2;
  }, [tex]);
  useEffect(() => () => { tex.dispose(); mat.dispose(); upper.dispose(); }, [tex, mat, upper]);
  useFrame(({ clock }) => {
    mat.uniforms.time.value = reduceMotion ? 0 : clock.getElapsedTime();
    upper.uniforms.time.value = mat.uniforms.time.value;
    const data = tex.image.data as Uint8Array;
    if (!run || run.smokeFrames.length === 0) {
      data.fill(0);
      tex.needsUpdate = true;
      return;
    }
    const f = Math.max(0, Math.min(run.smokeFrames.length - 1, playhead.t / run.smokeEveryS));
    const k0 = Math.floor(f);
    const k1 = Math.min(run.smokeFrames.length - 1, k0 + 1);
    const a = f - k0;
    const A = run.smokeFrames[k0];
    const B = run.smokeFrames[k1];
    for (let i = 0; i < data.length; i++) data[i] = A[i] + (B[i] - A[i]) * a;
    tex.needsUpdate = true;
  });
  const pw = fw * 0.5;
  const ph = fh * 0.5;
  return (
    <>
      <mesh rotation-x={-Math.PI / 2} position={[geo.ox + pw / 2, SMOKE_Y, geo.oz + ph / 2]} material={mat} renderOrder={5}>
        <planeGeometry args={[pw, ph]} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position={[geo.ox + pw / 2, SMOKE_Y + 0.4, geo.oz + ph / 2]} material={upper} renderOrder={6}>
        <planeGeometry args={[pw, ph]} />
      </mesh>
    </>
  );
}

function Heatmap({ model, geo }: { model: BuildingModel; geo: Geo }) {
  const haunting = useStore((s) => s.haunting);
  const show = useStore((s) => s.showHeat);
  const tex = useMemo(() => {
    if (!haunting) return null;
    const { width: w, height: h } = model;
    const data = new Uint8Array(w * h * 4);
    const max = haunting.maxDensity || 1;
    for (let i = 0; i < w * h; i++) {
      const v = haunting.density[i] / max;
      if (v <= 0.02) continue;
      const [r, g, b] = heatColor(Math.sqrt(v));
      data.set([r, g, b, Math.round(80 + 175 * Math.sqrt(v))], i * 4);
    }
    const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
    t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    t.flipY = false;
    return t;
  }, [haunting, model]);
  if (!tex || !show) return null;
  return (
    <mesh rotation-x={-Math.PI / 2} position={[0, 0.02, 0]} renderOrder={2}>
      <planeGeometry args={[geo.W, geo.H]} />
      <shaderMaterial
        transparent
        depthWrite={false}
        uniforms={{ map: { value: tex } }}
        vertexShader={'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }'}
        fragmentShader={`uniform sampler2D map; varying vec2 vUv; void main(){ vec4 c = texture2D(map, vec2(vUv.x, 1.0 - vUv.y)); gl_FragColor = vec4(c.rgb, c.a * 0.85); }`}
      />
    </mesh>
  );
}

const floorCursor = { on: false, x: 0, z: 0, color: '#FF8A3D', dashed: false };

function FloorCursor() {
  const ref = useRef<THREE.Mesh>(null);
  const mat = useRef<THREE.MeshBasicMaterial>(null);
  useFrame(({ clock }) => {
    const m = ref.current;
    if (!m || !mat.current) return;
    m.visible = floorCursor.on;
    if (!m.visible) return;
    m.position.set(floorCursor.x, 0.06, floorCursor.z);
    m.scale.setScalar(floorCursor.dashed || reduceMotion ? 1 : 1 + 0.08 * Math.sin(clock.getElapsedTime() * 5));
    mat.current.color.set(floorCursor.color);
    mat.current.opacity = floorCursor.dashed ? 0.35 : 0.6;
  });
  return (
    <mesh ref={ref} rotation-x={-Math.PI / 2} visible={false} renderOrder={6}>
      <ringGeometry args={[0.55, 0.8, 48]} />
      <meshBasicMaterial ref={mat} transparent opacity={0.5} depthWrite={false} />
    </mesh>
  );
}

function IgnitionMarker({ compiled, geo }: { compiled: Compiled; geo: Geo }) {
  const ignition = useStore((s) => s.ignition);
  const tab = useStore((s) => s.tab);
  const ref = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (!ref.current) return;
    const s = reduceMotion ? 1 : 1 + 0.15 * Math.sin(clock.getElapsedTime() * 3);
    ref.current.scale.set(s, s, s);
  });
  if (ignition < 0 || tab === 'import') return null;
  const fx = ignition % compiled.fw;
  const fy = Math.floor(ignition / compiled.fw);
  const [x, z] = toWorld(geo, fx * 0.5 + 0.25, fy * 0.5 + 0.25);
  return (
    <mesh ref={ref} position={[x, 0.05, z]} rotation-x={-Math.PI / 2}>
      <ringGeometry args={[0.45, 0.62, 40]} />
      <meshBasicMaterial color="#FF8A3D" transparent opacity={0.95} />
    </mesh>
  );
}

/**
 * The search lights each room as its places are tried (brighter the more were lost there), the newest one flaring;
 * once found, the worst room burns orange.
 */
function RoomHeat({ compiled, geo }: { compiled: Compiled; geo: Geo }) {
  const haunt = useStore((s) => s.haunt);
  const layer = useUi((s) => s.layer);
  const view = useUi((s) => s.view);
  const on = layer === 'results' && view === 'worst';
  const { w, h } = compiled;
  const tex = useMemo(() => {
    const t = new THREE.DataTexture(new Uint8Array(w * h * 4), w, h, THREE.RGBAFormat);
    t.magFilter = THREE.NearestFilter;
    t.minFilter = THREE.NearestFilter;
    t.flipY = false;
    t.needsUpdate = true;
    return t;
  }, [w, h]);
  useEffect(() => () => tex.dispose(), [tex]);
  const list = haunt.searching ? haunt.tried : haunt.after && haunt.replay === 'after' ? haunt.after : haunt.before ?? [];
  const heat = useMemo(() => roomHeat(list, (cell) => compiled.fireRoom[cell] ?? -1), [list, compiled]);
  const worst = !haunt.searching && list.length ? compiled.fireRoom[list[0].cell] ?? -1 : -1;
  const newest = haunt.searching && haunt.tried.length ? compiled.fireRoom[haunt.tried[haunt.tried.length - 1].cell] ?? -1 : -1;
  const flare = useRef({ room: -1, n: 0, at: 0 });
  if (haunt.tried.length !== flare.current.n) flare.current = { room: newest, n: haunt.tried.length, at: performance.now() };
  const max = Math.max(1, ...heat.values());
  const paint = (now: number) => {
    const data = tex.image.data as Uint8Array;
    data.fill(0);
    const f = reduceMotion ? 0 : Math.max(0, 1 - (now - flare.current.at) / 650);
    heat.forEach((v, r) => {
      const room = compiled.rooms[r];
      if (!room) return;
      const top = r === worst;
      const lit = r === flare.current.room ? f : 0;
      const a = top ? 190 : Math.round(45 + 90 * (v / max) + 110 * lit);
      const k = top ? 1 : 0.5 + 0.5 * (v / max);
      for (const c of room.cells) data.set([Math.round(255 * k), Math.round(122 * k + 50 * lit), Math.round(26 * k), a], c * 4);
    });
    tex.needsUpdate = true;
  };
  useEffect(() => paint(performance.now()));
  useFrame(() => {
    if (on && performance.now() - flare.current.at < 700) paint(performance.now());
  });
  if (!on || !heat.size) return null;
  return (
    <mesh rotation-x={-Math.PI / 2} position={[0, 0.025, 0]} renderOrder={2}>
      <planeGeometry args={[geo.W, geo.H]} />
      <shaderMaterial
        transparent
        depthWrite={false}
        uniforms={{ map: { value: tex } }}
        vertexShader={'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }'}
        fragmentShader={`uniform sampler2D map; varying vec2 vUv; void main(){ vec4 c = texture2D(map, vec2(vUv.x, 1.0 - vUv.y)); gl_FragColor = vec4(pow(c.rgb, vec3(2.2)), c.a); }`}
      />
    </mesh>
  );
}
