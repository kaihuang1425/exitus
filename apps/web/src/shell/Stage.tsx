/**
 * The stage: the 3D scene is the page. What is over it depends only on whether a fire is on screen (rules.ts
 * `simulatorShows`). With none, the building stands still and the start strip sits where the dock will be: a tile per
 * building, "Your plan", and the one line that says what to do. With a fire, the strip becomes the dock in the same
 * place and the live counts show (top left). One floating layer at a time, and the one toast, either way. The building
 * fades in once its plan is read.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useStore } from '../store.ts';
import { Scene } from '../viewer/Scene.tsx';
import { useCounts } from '../viewer/Timeline.tsx';
import { fmtTime, roomOfFireCell } from '../format.ts';
import { T, X } from './icons.tsx';
import { dockMarks } from './marks.ts';
import { fireOnScreen, hintVisible, shouldOpenResults, simulatorShows } from './rules.ts';
import { closeLayer, openLayer, pickBuilding, useUi, wholeBuilding } from './ui.ts';
import { PLAN_ENTRY, sceneName, startLine, stripTiles } from './words.ts';
import { fx } from './fx.ts';
import { lossesBetween, personName, causeText } from '../simulate/logic.ts';
import { moveRing, startAtRing } from '../simulate/fire.ts';
import { Layer } from './Layer.tsx';
import { Toast } from './Toast.tsx';

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A media query, kept up to date. */
function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const m = matchMedia(query);
    const change = () => setOn(m.matches);
    change();
    m.addEventListener('change', change);
    return () => m.removeEventListener('change', change);
  }, [query]);
  return on;
}

export function Stage() {
  const layer = useUi((s) => s.layer);
  const full = useUi((s) => s.full);
  const placing = useStore((s) => !!s.wardTool);
  const fire = useStore(fireOnScreen);
  const shows = simulatorShows(fire);
  const main = useRef<HTMLElement>(null);
  useResultsArrive();
  // results belong to a fire: with none on screen (another building was opened over them) they close
  useEffect(() => {
    if (!fire && useUi.getState().layer === 'results') closeLayer();
  }, [fire]);
  // the worst place is stamped with one short shake of the stage
  useEffect(() => fx.on((f) => {
    if (f.kind !== 'shake' || !main.current || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    main.current.classList.remove('sim-shake');
    void main.current.offsetWidth;
    main.current.classList.add('sim-shake');
  }), []);
  // the strip covers more of the scene's foot than the dock does, and nothing is at the top then: the picture is drawn
  // higher by half of what the strip covers (the scene eases to it), so the whole building stays in view
  useLayoutEffect(() => {
    const el = main.current;
    if (!el) return;
    const measure = () => {
      const dock = el.querySelector<HTMLElement>('.ex-dock');
      const scene = el.querySelector<HTMLElement>('.ex-scene');
      let lift = 0;
      if (shows.strip && dock && scene) {
        const height = parseFloat(getComputedStyle(el).getPropertyValue('--ex-dock-h')) || 0;
        const top = el.getBoundingClientRect().bottom - (parseFloat(getComputedStyle(dock).bottom) || 0) - height;
        lift = Math.round(Math.max(0, scene.getBoundingClientRect().bottom - top) / 2);
      }
      if (useUi.getState().lift !== lift) useUi.setState({ lift });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [shows.strip, layer, full]);
  const cls = ['ex-stage'];
  // the strip stands where the dock will be: while it does, the stage's dock height is the strip's
  if (shows.strip) cls.push('quiet');
  if (layer) cls.push('has-layer', 'has-sheet');
  if (layer === 'results' && placing) cls.push('sheet-placing');
  else if (layer && full) cls.push('sheet-full');
  else if (layer === 'inside') cls.push('sheet-fit');
  return (
    <main className={cls.join(' ')} id="ex-main" ref={main}>
      <SceneHost ring={shows.ring} />
      <Burst />
      <Hud on={shows.hud} />
      <Dock fire={fire} />
      <Layer />
      <Toast />
      <LiveLosses />
    </main>
  );
}

/** Where a fire was started: rings and sparks burst from the click, and the edges of the stage flush with heat. */
function Burst() {
  const [bursts, setBursts] = useState<{ id: number; x: number; y: number }[]>([]);
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => fx.on((f) => {
    if (f.kind !== 'burst' || !host.current || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const r = host.current.getBoundingClientRect();
    const id = performance.now();
    const b = { id, x: f.x - r.left, y: f.y - r.top };
    setBursts((list) => [...list.slice(-2), b]);
    setTimeout(() => setBursts((list) => list.filter((q) => q.id !== id)), 900);
  }), []);
  return (
    <div className="sim-bursts" ref={host} aria-hidden="true">
      {bursts.map((b) => (
        <div key={b.id} className="sim-burst" style={{ left: b.x, top: b.y }}>
          <i className="r1" />
          <i className="r2" />
          {Array.from({ length: 12 }, (_, k) => <i key={k} className="sp" style={{ ['--a' as string]: `${k * 30 + (k % 3) * 7}deg`, ['--d' as string]: `${38 + (k % 4) * 12}px` }} />)}
        </div>
      ))}
      {bursts.length > 0 && <div key={bursts[bursts.length - 1].id} className="sim-flash" style={{ ['--fx' as string]: `${bursts[bursts.length - 1].x}px`, ['--fy' as string]: `${bursts[bursts.length - 1].y}px` }} />}
    </div>
  );
}

/**
 * Each loss is said out loud as it happens. Losses that come close together (a batch, or fast playback) are gathered
 * for a moment (at most 350 ms) and said in one message, so none is cut off by the next.
 */
function LiveLosses() {
  const run = useStore((s) => s.run);
  const t = useStore((s) => s.t);
  const playing = useStore((s) => s.playing);
  const last = useRef({ run: null as unknown, t: 0 });
  const pending = useRef<string[]>([]);
  const timer = useRef(0);
  const [say, setSay] = useState('');
  useEffect(() => () => clearTimeout(timer.current), []);
  // before any fire, the same voice says the room the ring was moved into with the arrow keys
  const ring = useUi((s) => s.ringSays);
  useEffect(() => {
    if (ring) setSay(ring.text);
  }, [ring]);
  useEffect(() => {
    const was = last.current;
    last.current = { run, t };
    if (!run || was.run !== run || !playing) return;
    const fresh = lossesBetween(run, was.t, t);
    if (!fresh.length) return;
    pending.current.push(...fresh.map((i) => `${personName(run, i)}, ${fmtTime(run.ghosts[i].timeS)}, ${run.ghosts[i].causes.map(causeText).join(', ').toLowerCase()}.`));
    // said at most 350 ms after the first of them, so fast playback never holds them back for long
    if (timer.current) return;
    timer.current = window.setTimeout(() => {
      timer.current = 0;
      setSay(pending.current.join(' '));
      pending.current = [];
    }, 350);
  }, [run, t, playing]);
  return <p className="ex-sr" aria-live="polite" id="sim-live">{say}</p>;
}

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/**
 * The scene, fading in each time a building's plan has been read. While the ring stands on the suggested spot the
 * scene takes the keyboard too: Enter or Space starts the fire at the ring, and the arrow keys move the ring. (A click
 * on the floor is handled by the scene itself; both start the fire the same way, simulate/fire.ts.)
 */
function SceneHost({ ring }: { ring: boolean }) {
  const model = useStore((s) => s.model);
  const spot = useStore((s) => s.ignition >= 0);
  // the room the ring is in, for the scene's name
  const room = useStore((s) => roomOfFireCell(s.compiled, s.ignition));
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !model) return;
    el.classList.remove('in');
    void el.offsetWidth;
    el.classList.add('in');
  }, [model]);
  const keys = ring && !!model && spot;
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!keys || e.target !== e.currentTarget || e.altKey || e.ctrlKey || e.metaKey) return;
    const step = ARROWS[e.key];
    if (step) {
      e.preventDefault();
      moveRing(step[0], step[1]);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      startAtRing();
    }
  };
  return (
    <div
      className="ex-scene"
      ref={ref}
      // a tab stop only while there is something to do here by keyboard; it keeps the focus it has once the fire is on
      tabIndex={keys ? 0 : -1}
      role={keys ? 'button' : undefined}
      aria-label={keys ? sceneName(room) : undefined}
      onKeyDown={onKey}
      // assistive technology presses the scene itself; a pointer presses the floor inside it, which the scene handles
      onClick={(e) => {
        if (keys && e.target === e.currentTarget) startAtRing();
      }}
    >
      <Scene />
    </div>
  );
}

/** The results come by themselves with the first loss or at the end, until the person closes them during this run. */
function useResultsArrive() {
  const run = useStore((s) => s.run);
  const t = useStore((s) => s.t);
  const tab = useStore((s) => s.tab);
  const layer = useUi((s) => s.layer);
  const userClosed = useUi((s) => s.userClosed);
  const failure = useStore((s) => s.failure);
  useEffect(() => {
    useUi.setState({ userClosed: false });
  }, [run]);
  // a failure always says so, in the results
  useEffect(() => {
    if (failure && useStore.getState().tab === 'simulate' && useUi.getState().layer !== 'results') openLayer('results', { quiet: true });
  }, [failure]);
  const lostSoFar = run ? run.ghosts.filter((g) => g.timeS <= t + 1e-6).length : 0;
  const ended = !!run && t >= run.durationS - 0.01;
  useEffect(() => {
    if (shouldOpenResults({ tab, layer, userClosed, hasRun: !!run, lostSoFar, ended })) openLayer('results', { quiet: true });
  }, [tab, layer, userClosed, run, lostSoFar, ended]);
}

/** A count that rolls when it changes, and pops with "+n" when it rises during play. */
function useCount(value: number, playing: boolean) {
  const prev = useRef(value);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  const [fx, setFx] = useState<{ key: number; cls: string; plus: { id: number; n: number }[] }>({ key: 0, cls: '', plus: [] });
  useEffect(() => {
    const was = prev.current;
    prev.current = value;
    if (value === was) return;
    const rise = playing && value > was;
    const id = performance.now();
    setFx((f) => ({ key: f.key + 1, cls: rise ? 'ex-pop' : 'ex-roll', plus: rise ? [...f.plus.slice(-2), { id, n: value - was }] : f.plus }));
    if (rise) setTimeout(() => live.current && setFx((f) => ({ ...f, plus: f.plus.filter((p) => p.id !== id) })), 650);
  }, [value, playing]);
  return fx;
}

function Hud({ on }: { on: boolean }) {
  const run = useStore((s) => s.run);
  // a fire just started has no run yet: the people standing there are the ones to count
  const people = useStore((s) => s.run?.occupantCount ?? s.still?.occupantCount ?? 0);
  const t = useStore((s) => s.t);
  const playing = useStore((s) => s.playing);
  const tab = useStore((s) => s.tab);
  const selected = useStore((s) => s.selectedGhost);
  const haunting = useStore((s) => s.haunting);
  const showHeat = useStore((s) => s.showHeat);
  const layer = useUi((s) => s.layer);
  const view = useUi((s) => s.view);
  const focusPoint = useUi((s) => s.focusPoint);
  const counts = useCounts();
  // at the end the run's own tally (the last frame can be taken just before the last one steps out)
  const atEnd = !!run && t >= run.durationS - 0.01;
  const out = atEnd ? run!.outCount : counts?.out ?? 0;
  const lost = run ? run.ghosts.filter((g) => g.timeS <= t + 1e-6).length : 0;
  const outFx = useCount(out, playing);
  const lostFx = useCount(lost, playing);
  const lostBox = useRef<HTMLButtonElement>(null);
  // a loss jolts its box
  const lastLost = useRef(lost);
  useEffect(() => {
    const was = lastLost.current;
    lastLost.current = lost;
    const el = lostBox.current;
    if (!el || !playing || lost <= was) return;
    el.classList.remove('ex-jolt');
    void el.offsetWidth;
    el.classList.add('ex-jolt');
  }, [lost, playing]);
  const ended = !!run && t >= run.durationS - 0.01;
  const chips = counts && !showHeat && !ended
    ? [
        { n: counts.waiting, c: '#8B8199', l: 'not moving' },
        { n: counts.moving, c: '#F2EAF8', l: 'heading out' },
        { n: counts.back, c: '#FFD66B', l: 'went back' },
      ].filter((x) => x.n > 0)
    : [];
  // it waits for its head count: a link that opens on a fire has nobody to count until its run is in
  const off = !on || people === 0;
  return (
    <div className={`ex-hud${off ? ' off' : ''}`} inert={off}>
      <span className="ex-read ok">
        <b key={outFx.key} className={outFx.cls}>{out}</b>
        <small>of {people} out</small>
        {outFx.plus.map((p) => <i key={p.id} className="ex-plus" aria-hidden="true">+{p.n}</i>)}
      </span>
      <button
        ref={lostBox}
        className={`ex-read lost${lost === 0 ? ' zero' : ''}`}
        type="button"
        aria-expanded={layer === 'results' && view === 'run'}
        aria-controls="ex-layer"
        aria-label={`${lost} lost. ${layer === 'results' && view === 'run' ? 'Hide' : 'Show'} who`}
        onClick={() => (layer === 'results' && view === 'run' ? closeLayer({ user: true }) : openLayer('results', { view: 'run' }))}
      >
        <b key={lostFx.key} className={lostFx.cls}>{lost}</b>
        <small>lost</small>
        {lostFx.plus.map((p) => <i key={p.id} className="ex-plus" aria-hidden="true">+{p.n}</i>)}
      </button>
      <span className="ex-read tm" aria-hidden="true"><b>{fmtTime(t)}</b></span>
      {chips.length > 0 && (
        <span className="ex-chips">
          {chips.map((x) => (
            <span key={x.l} className="ex-chip"><i style={{ ['--c' as string]: x.c }} /><b>{x.n}</b> {x.l}</span>
          ))}
        </span>
      )}
      <span className="ex-right">
        {(selected !== null || focusPoint !== null) && (
          <button className="ex-tb glass" type="button" id="ex-whole" onClick={() => {
            wholeBuilding();
            requestAnimationFrame(() => document.querySelector<HTMLElement>('.ex-read.lost')?.focus());
          }}><X.Whole />Whole building</button>
        )}
        {/* the twelve crowds' heat map, for their own fire; the worst place for a fire shows its own */}
        {haunting && tab === 'simulate' && !(layer === 'results' && view === 'worst') && (
          <button className="ex-tb glass" type="button" aria-pressed={showHeat} onClick={() => useStore.getState().toggleHeat()}><X.Heat />Heat map</button>
        )}
      </span>
    </div>
  );
}

/** How long the strip's own pieces take to fade while the box takes the dock's shape (demo.css `arr-gone`). */
const STRIP_LEAVES_MS = 180;

/**
 * One box at the foot of the stage. While nothing burns it is the start strip; when a fire starts it becomes the dock,
 * in the same place, in one short morph (the box changes shape, the strip's pieces fade as the dock's come in). It
 * happens on the click, not when the run is ready: until then the dock shows its spinner. With reduced motion the two
 * simply swap.
 */
function Dock({ fire }: { fire: boolean }) {
  const tiles = useStore((s) => (s.samples.length ? s.samples.length + (s.planId === null && s.model ? 1 : 0) + 1 : 5));
  // the strip that is leaving: it stays for the morph, fading, and takes no clicks and no focus
  const [leaving, setLeaving] = useState(false);
  const was = useRef(fire);
  useLayoutEffect(() => {
    if (was.current === fire) return;
    was.current = fire;
    if (!fire || reducedMotion()) return setLeaving(false);
    setLeaving(true);
    const id = window.setTimeout(() => setLeaving(false), STRIP_LEAVES_MS);
    return () => clearTimeout(id);
  }, [fire]);
  return (
    <div className={`ex-dock${fire ? '' : ' arr-strip'}`} role="group" aria-label={fire ? 'Playback' : 'Start'} style={{ ['--n' as string]: tiles }}>
      {fire ? <Playback /> : <Start />}
      {fire && leaving && <Start leaving />}
    </div>
  );
}

/** The start strip's pieces: a tile per building (the one on screen selected), "Your plan", and the one line. */
function Start({ leaving = false }: { leaving?: boolean }) {
  const samples = useStore((s) => s.samples);
  const planId = useStore((s) => s.planId);
  const model = useStore((s) => s.model);
  const tab = useStore((s) => s.tab);
  // a tile just pressed shows as pressed at once, while its plan is on its way
  const picking = useStore((s) => s.picking);
  const touch = useMedia('(pointer: coarse)');
  // a phone's row is swiped, so it leads with "Your plan", as its building list does: on screen without swiping
  const phone = useMedia('(max-width: 760px)');
  // the tiles come with the building list; the box keeps their place until then
  const tiles = samples.length ? stripTiles(samples, planId, model, import.meta.env.BASE_URL, phone, picking) : [];
  const row = useRef<HTMLDivElement>(null);
  // Wherever the row is wider than its box it slides, and "Your plan" stays put at its end of it (demo.css). The tile
  // of the building on screen is kept wholly in view beside it, whenever the row or its box changes: a building picked,
  // the drawer opening beside the strip, the window turning.
  useLayoutEffect(() => {
    const box = row.current;
    if (!box) return;
    const fit = () => {
      box.toggleAttribute('data-over', box.scrollWidth > box.clientWidth + 1);
      const on = box.querySelector<HTMLElement>('[aria-pressed="true"]');
      if (on) bringIntoRow(box, on);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    return () => ro.disconnect();
  }, [planId, picking, samples, phone, tiles.length]);
  // a mouse wheel over the row moves it sideways (it has no bar); a sideways gesture already does
  useEffect(() => {
    const box = row.current;
    if (!box) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || box.scrollWidth <= box.clientWidth + 1 || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      const was = box.scrollLeft;
      box.scrollLeft += e.deltaMode === 1 ? e.deltaY * 40 : e.deltaMode === 2 ? e.deltaY * box.clientWidth : e.deltaY;
      // at either end the wheel is the page's again
      if (box.scrollLeft !== was) e.preventDefault();
    };
    box.addEventListener('wheel', onWheel, { passive: false });
    return () => box.removeEventListener('wheel', onWheel);
  }, []);
  const hint = hintVisible({ tab, hasModel: !!model, fire: false });
  return (
    <div className={`arr-row${leaving ? ' arr-out' : ''}`} aria-hidden={leaving || undefined} inert={leaving}>
      <div className={`arr-tiles${phone ? ' arr-lead' : ''}`} ref={row} role="group" aria-label="Building">
        {tiles.map((t) => (
          <button
            key={t.key}
            type="button"
            className={`arr-tile${t.key === PLAN_ENTRY ? ' arr-plan' : ''}`}
            data-key={t.key}
            aria-pressed={t.key === PLAN_ENTRY ? undefined : t.selected}
            onClick={() => pickBuilding(t.key)}
            // a tile reached by keyboard comes wholly into view, never left under "Your plan"
            onFocus={(e) => row.current && bringIntoRow(row.current, e.currentTarget)}
          >
            <span className="arr-thumb" aria-hidden="true">
              {t.key === PLAN_ENTRY ? <T.Plus /> : t.thumb ? <img src={t.thumb} alt="" decoding="async" draggable={false} /> : <WallsThumb />}
            </span>
            <span className="arr-name">{t.name}</span>
          </button>
        ))}
      </div>
      <p className={`ex-hint${hint ? '' : ' gone'}`} aria-hidden={!hint}>
        <span className="ex-tap" aria-hidden="true"><i /></span>
        <span className="ex-hint-t">{startLine(touch)}</span>
      </p>
    </div>
  );
}

/**
 * Slides the row just far enough that this tile shows whole in the part of it that is free: beside "Your plan", which
 * stays put at the row's end (its start on a phone) and covers what slides under it.
 */
function bringIntoRow(box: HTMLElement, tile: HTMLElement): void {
  const pin = box.querySelector<HTMLElement>('.arr-plan');
  if (!pin || tile === pin || box.scrollWidth <= box.clientWidth + 1) return;
  const before = pin === box.firstElementChild ? pin.offsetWidth : 0;
  const after = pin === box.lastElementChild ? pin.offsetWidth : 0;
  const left = tile.offsetLeft;
  const right = left + tile.offsetWidth;
  if (left < box.scrollLeft + before) box.scrollLeft = left - before;
  else if (right > box.scrollLeft + box.clientWidth - after) box.scrollLeft = right - box.clientWidth + after;
}

/** A plan of your own has no drawing of its own here: its tile shows its walls. */
function WallsThumb() {
  const compiled = useStore((s) => s.compiled);
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    const g = cv?.getContext('2d');
    if (!cv || !g || !compiled) return;
    const { w, h, wall } = compiled;
    cv.width = w;
    cv.height = h;
    const img = g.createImageData(w, h);
    // the faces of the walls only: a plan read from a drawing keeps the ground outside as one solid block
    const open = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && !wall[y * w + x];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!wall[y * w + x] || !(open(x - 1, y) || open(x + 1, y) || open(x, y - 1) || open(x, y + 1))) continue;
        img.data.set([242, 234, 248, 255], (y * w + x) * 4);
      }
    }
    g.putImageData(img, 0, 0);
  }, [compiled]);
  return <canvas ref={ref} />;
}

const SPEEDS = [1, 4, 16];

function Playback() {
  const run = useStore((s) => s.run);
  const t = useStore((s) => s.t);
  const playing = useStore((s) => s.playing);
  const speed = useStore((s) => s.speed);
  const running = useStore((s) => s.running);
  const hover = useStore((s) => s.hoverGhost);
  const selected = useStore((s) => s.selectedGhost);
  const showHeat = useStore((s) => s.showHeat);
  const { setPlaying, setSpeed, seek } = useStore.getState();
  const marks = useMemo(() => (run ? dockMarks(run) : null), [run]);
  const dur = run?.durationS ?? 0;
  const pct = `${dur > 0 ? Math.min(100, (t / dur) * 100) : 0}%`;
  const error = useStore((s) => s.error);
  // a spinner from the moment a fire is started until its run is in, and whenever a new one is being worked out
  const busy = running || (!run && !error);
  return (
    <>
      <button className={`ex-play${busy ? ' busy' : ''}`} type="button" onClick={() => setPlaying(!useStore.getState().playing)} aria-label={busy ? 'Starting the run' : playing ? 'Pause' : 'Play'} disabled={!run || busy}>
        {playing ? <X.Pause /> : <X.Play />}
      </button>
      <div className="ex-track" style={{ ['--p' as string]: pct }}>
        <div className="ex-rail"><i /></div>
        {marks && (
          <div className="ex-marks" aria-hidden="true">
            <span className="ex-mk ign" style={{ ['--at' as string]: `${marks.ignition * 100}%` }} />
            {!showHeat && run!.ghosts.map((g, i) => (
              <span key={i} className={`ex-mk loss${g.timeS <= t + 1e-6 ? ' past' : ''}${hover === i || selected === i ? ' lit' : ''}`} style={{ ['--at' as string]: `${marks.ticks[i].at * 100}%` }} />
            ))}
            {marks.jams.map((at, i) => <span key={`j${i}`} className="ex-mk jam" style={{ ['--at' as string]: `${at * 100}%` }} />)}
            {marks.out !== null && <span className="ex-mk out" style={{ ['--at' as string]: `${marks.out * 100}%` }} />}
          </div>
        )}
        <div className="ex-knobs" aria-hidden="true"><i className="ex-knob" /></div>
        <input
          type="range"
          min={0}
          max={dur || 1}
          step="any"
          value={Math.min(t, dur || 1)}
          disabled={!run}
          aria-label="Time"
          aria-valuetext={fmtTime(t)}
          onChange={(e) => {
            setPlaying(false);
            seek(Number(e.target.value));
          }}
          onKeyDown={(e) => {
            if (e.key === ' ') {
              e.preventDefault();
              setPlaying(!useStore.getState().playing);
            }
          }}
        />
      </div>
      <span className="ex-time"><b>{fmtTime(t)}</b> / {fmtTime(dur)}</span>
      <div className="ex-speed" role="group" aria-label="Speed">
        {SPEEDS.map((s) => (
          <button key={s} type="button" aria-pressed={speed === s} onClick={() => setSpeed(s)}>{s}×</button>
        ))}
      </div>
    </>
  );
}
