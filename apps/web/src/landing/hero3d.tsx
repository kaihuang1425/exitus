/**
 * The landing page's hero: the simulator's own 3D scene, playing a fire in Blackthorn Manor with the
 * director's camera. Click the floor and the fire moves, exactly as in the app. It loops, rests when
 * it is off screen, and hands the director back after the visitor lets go of the camera.
 */
import { createRoot } from 'react-dom/client';
import { OCC, type RecordedRun } from '@exitus/model';
import type { Compiled } from '@exitus/sim';
import { Scene } from '../viewer/Scene.tsx';
import { useStore } from '../store.ts';
import { playhead } from '../viewer/playhead.ts';
import '../styles/hero3d.css';

const SPEED = 2.5;

export interface Hero {
  onRun(cb: (run: RecordedRun, compiled: Compiled) => void): void;
  showGhost(i: number): void;
  setMotion(on: boolean): void;
  time(): number;
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export async function mountHero(host: HTMLElement, ui: { stage: HTMLElement; t: HTMLElement; out: HTMLElement; ghosts: HTMLElement; ghostsWord?: HTMLElement; hint: HTMLElement; wait: HTMLElement; toast: HTMLElement }, reduce: boolean, still = false): Promise<Hero> {
  const probe = document.createElement('canvas');
  if (!probe.getContext('webgl2') && !probe.getContext('webgl')) throw new Error('no webgl');

  useStore.setState({ syncUrl: false, director: true, speed: SPEED });
  if (import.meta.env.DEV) Object.assign(window, { __exitus: useStore, __playhead: playhead });
  let visible = true;
  // a scene mounted behind the opening starts at rest; the page sets it moving when the opening hands over
  let motion = !reduce && !still;
  const root = createRoot(host);
  const render = () => root.render(<Scene embedded frameloop={visible && (motion || reduce) ? 'always' : 'demand'} />);
  render();

  // rest while off screen
  new IntersectionObserver(([e]) => {
    if (e.isIntersecting === visible) return;
    visible = e.isIntersecting;
    render();
  }).observe(host);

  // the camera is the visitor's while they use it; the director takes it back when they let go
  let lastTouch = 0;
  for (const ev of ['pointerdown', 'pointermove', 'wheel']) host.addEventListener(ev, () => (lastTouch = performance.now()), { passive: true });

  // three.js orbit controls claim every touch; on a phone the page must still scroll past the scene
  const loosen = () => host.querySelectorAll<HTMLElement>('*').forEach((n) => { if (n.style.touchAction === 'none') n.style.touchAction = 'pan-y'; });
  new MutationObserver(loosen).observe(host, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] });

  const st = useStore.getState();
  await st.loadSamples();
  await st.selectSample('blackthorn-manor');
  const firstFire = useStore.getState().ignition;

  const runs: ((run: RecordedRun, compiled: Compiled) => void)[] = [];
  let lastRun: RecordedRun | null = null;
  let hintGone = false;
  let movedOnce = false;
  let toastTimer = 0;
  let lastToast = -1;
  // each rise in a count lands: the number pops, a +n floats off it; a death shakes the frame
  let prevOut = -1;
  let prevLost = -1;
  let lastHit = 0;
  const bump = (b: HTMLElement, by: number) => {
    if (reduce || !motion) return;
    b.classList.remove('pop');
    void b.offsetWidth;
    b.classList.add('pop');
    const plus = document.createElement('i');
    plus.className = 'plus';
    plus.textContent = `+${by}`;
    b.parentElement?.append(plus);
    setTimeout(() => plus.remove(), 900);
  };
  const paint = () => {
    const s = useStore.getState();
    const run = s.run;
    if (run && run !== lastRun) {
      lastRun = run;
      ui.wait.classList.add('gone');
      if (reduce) {
        // no motion: rest on the moment someone doesn't make it
        const first = [...run.ghosts].sort((a, b) => a.timeS - b.timeS)[0];
        s.setPlaying(false);
        s.seek(Math.min(run.durationS, first ? first.timeS + 1 : 40));
      }
      runs.forEach((cb) => cb(run, s.compiled!));
      if (run.config.ignitionCell !== firstFire || movedOnce) {
        movedOnce = true;
        const C = s.compiled!;
        const room = C.rooms[C.fireRoom[run.config.ignitionCell]]?.label;
        if (room) s.showToast(`Fire moved to ${/^the /i.test(room) ? room : `the ${room.toLowerCase()}`}. New run.`);
      }
      prevOut = -1;
      prevLost = -1;
    }
    if (!hintGone && s.ignition !== firstFire) {
      hintGone = true;
      ui.hint.classList.add('gone');
    }
    if (s.toast && s.toast.id !== lastToast) {
      lastToast = s.toast.id;
      ui.toast.textContent = s.toast.text;
      ui.toast.classList.add('on');
      clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => ui.toast.classList.remove('on'), 2600);
    }
    if (!run) return;
    const k = Math.max(0, Math.min(run.frameCount - 1, Math.round(s.t / run.frameEveryS)));
    let out = 0;
    for (let i = 0; i < run.occupantCount; i++) if (run.states[k * run.occupantCount + i] === OCC.out) out++;
    ui.t.textContent = fmt(s.t);
    ui.out.textContent = String(out);
    const lost = run.ghosts.filter((g) => g.timeS <= s.t).length;
    ui.ghosts.textContent = String(lost);
    if (prevOut >= 0 && out > prevOut && s.playing) bump(ui.out, out - prevOut);
    if (prevLost >= 0 && lost > prevLost && s.playing) {
      bump(ui.ghosts, lost - prevLost);
      const now = performance.now();
      if (!reduce && motion && now - lastHit > 500) {
        lastHit = now;
        ui.stage.classList.remove('shake', 'hit');
        void ui.stage.offsetWidth;
        ui.stage.classList.add('shake', 'hit');
      }
    }
    prevOut = out;
    prevLost = lost;
    if (ui.ghostsWord) ui.ghostsWord.textContent = lost === 1 ? 'ghost' : 'ghosts';
  };
  useStore.subscribe(paint);
  paint();

  // loop the fire; a visitor who stops it gets it back after a rest
  let idle = 0;
  setInterval(() => {
    const s = useStore.getState();
    const quiet = performance.now() - lastTouch > 10000;
    if (quiet && !s.director && !reduce) s.setDirector(true);
    if (quiet && s.selectedGhost !== null) s.selectGhost(null);
    if (!motion || !visible || !s.run || s.running || s.playing) {
      idle = 0;
      return;
    }
    idle++;
    const ended = playhead.t >= s.run.durationS - 0.01;
    if ((ended && idle >= 4) || (quiet && idle >= 8)) {
      if (ended) s.seek(0);
      s.setPlaying(true);
      idle = 0;
    }
  }, 1000);

  return {
    onRun(cb) {
      runs.push(cb);
      if (lastRun) cb(lastRun, useStore.getState().compiled!);
    },
    showGhost(i) {
      lastTouch = performance.now();
      host.closest('figure')?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
      const s = useStore.getState();
      const g = s.run?.ghosts[i];
      s.selectGhost(i);
      // replay their last five seconds, with the camera on where they were lost
      if (g && !reduce) {
        s.seek(Math.max(0, g.timeS - 5));
        s.setPlaying(true);
      }
    },
    time: () => playhead.t,
    setMotion(on) {
      if (reduce || on === motion) return;
      motion = on;
      const s = useStore.getState();
      if (!on) s.setPlaying(false);
      else if (s.run && playhead.t < s.run.durationS - 0.01) s.setPlaying(true);
      render();
    },
  };
}
