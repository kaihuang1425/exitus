/**
 * The shell's own state: which floating layer is open (one at a time) and which view the results show, whether the
 * phone sheet is pulled up, and what the scene is pointing at. It holds no run data; runs, the twelve crowds, the
 * search and the fixes stay in the app store (whether a fire is on screen is read from there: rules.ts `fireOnScreen`).
 */
import { create } from 'zustand';
import { useStore } from '../store.ts';
import { closesResults, type LayerKind, type ResultsView } from './rules.ts';
import { CUSTOM_ENTRY, PLAN_ENTRY } from './words.ts';

export type { LayerKind, ResultsView };

interface Ui {
  layer: LayerKind | null;
  /** What the results layer shows: the run, twelve crowds, or the worst place for a fire. */
  view: ResultsView;
  /** The phone sheet pulled up to full height. */
  full: boolean;
  /** The person closed the results themselves, so they don't come back on their own during this run. */
  userClosed: boolean;
  /** The toast is showing. */
  toastOn: boolean;
  /** Move focus into the layer once it has drawn (it was opened by a person, not by the run). */
  focusIn: boolean;
  /** The chokepoint row under the pointer or focus: its marks light up in the scene. */
  chokeHot: number | null;
  /** The chokepoint row clicked: the camera looks at it. */
  chokeSel: number | null;
  /** A point the camera flies to (a chokepoint row), in plan metres. */
  focusPoint: { x: number; y: number } | null;
  /** The heat map's mark under the pointer in the scene: an index into the twelve crowds' pooled lost, never the run's. */
  heatHot: number | null;
  /** Your plan was just carried into the scene: the camera starts overhead, as the plan was seen, and tilts into 3D. */
  carry: boolean;
  /**
   * How many pixels higher the scene is drawn. The start strip covers more of the stage's foot than the dock does, and
   * nothing is at the top then: the picture moves up by half of what the strip covers, so the whole building stays in
   * view. Zero once a fire is on screen.
   */
  lift: number;
  /** The room the ring was just moved into with the arrow keys, for the page's live region to say (`n` makes each one new). */
  ringSays: { text: string; n: number } | null;
}

export const useUi = create<Ui>(() => ({
  layer: null,
  view: 'run',
  full: false,
  userClosed: false,
  toastOn: false,
  focusIn: false,
  chokeHot: null,
  chokeSel: null,
  focusPoint: null,
  heatHot: null,
  carry: false,
  lift: 0,
  ringSays: null,
}));

/** Where focus goes back to when the layer closes. */
let opener: HTMLElement | null = null;

/** Nothing of the twelve crowds stays picked, lit or looked at. */
function clearPicks(): void {
  const u = useUi.getState();
  if (u.chokeHot !== null || u.chokeSel !== null || u.focusPoint !== null || u.heatHot !== null) useUi.setState({ chokeHot: null, chokeSel: null, focusPoint: null, heatHot: null });
}

// a new building, a new fire, or the twelve crowds going away: what was picked belonged to the old one
useStore.subscribe((s, p) => {
  if (s.model !== p.model || s.ignition !== p.ignition || s.haunting !== p.haunting) clearPicks();
});

/** Leaving the twelve crowds or the search (another view, another layer, closing) stops them: nothing runs unseen. */
function leaving(next: { layer: LayerKind | null; view: ResultsView }): void {
  const { layer, view } = useUi.getState();
  const st = useStore.getState();
  const was = layer === 'results' ? view : null;
  const now = next.layer === 'results' ? next.view : null;
  if (was !== now && (was === 'crowds' || was === 'worst')) st.haltBatches();
  if (now !== 'worst' && (st.wardTool || st.wardMove !== null)) st.setWardTool(null);
  if (was === 'crowds' && now !== 'crowds') clearPicks();
  // the worst place shows its own fire: the twelve crowds' heat map and its marks step aside
  if (now === 'worst' && was !== 'worst' && st.showHeat) st.toggleHeat();
}

export function openLayer(kind: LayerKind, opts: { quiet?: boolean; view?: ResultsView } = {}): void {
  if (!opts.quiet && document.activeElement instanceof HTMLElement && document.activeElement !== document.body) opener = document.activeElement;
  const view = kind === 'results' ? (opts.view ?? (useUi.getState().layer === 'results' ? useUi.getState().view : 'run')) : useUi.getState().view;
  leaving({ layer: kind, view });
  if (kind !== 'results' && useUi.getState().layer !== kind) useStore.getState().haltBatches();
  useUi.setState({ layer: kind, view, full: false, focusIn: !opts.quiet, ...(kind === 'results' ? { userClosed: false } : {}) });
}

/** Switch the results layer to a view (opening it if needed). */
export function showView(view: ResultsView, opts: { quiet?: boolean } = {}): void {
  if (useUi.getState().layer !== 'results') return openLayer('results', { view, quiet: opts.quiet });
  leaving({ layer: 'results', view });
  useUi.setState({ view, focusIn: !opts.quiet });
}

export function closeLayer(opts: { user?: boolean } = {}): void {
  const { layer } = useUi.getState();
  if (!layer) return;
  leaving({ layer: null, view: useUi.getState().view });
  useUi.setState({ layer: null, full: false, ...(closesResults(layer, !!opts.user) ? { userClosed: true } : {}) });
  if (opts.user) {
    const back = opener && document.contains(opener) && opener.getClientRects().length ? opener : document.querySelector<HTMLElement>('.ex-read.lost, .ex-bld, #plan-bchip');
    opener = null;
    back?.focus();
  }
}

export function toggleLayer(kind: LayerKind): void {
  if (useUi.getState().layer === kind) closeLayer({ user: true });
  else openLayer(kind);
}

/** Each screen has its own layers: the simulator's close on Your plan, and the plan's on the simulator. */
export function syncLayerWithTab(tab: string): void {
  const { layer } = useUi.getState();
  if (layer && (tab === 'import') !== (layer === 'plan')) useUi.setState({ layer: null, full: false });
}

/** Back to the whole building: no person picked, no chokepoint looked at. */
export function wholeBuilding(): void {
  useStore.getState().selectGhost(null);
  useUi.setState({ chokeSel: null, focusPoint: null });
}

/**
 * Your plan, once it has drawn (`ready`), and its first thing to act on: the plan itself while editing, the file to
 * drop in (or a sample) before that; else the bar.
 */
export const PLAN_SCREEN = {
  ready: '.plan-stage[data-phase]',
  focus: ['.plan-stage[data-phase="edit"] #plan-cv', '.plan-stage[data-phase="empty"] #plan-file', '.plan-stage[data-phase="empty"] .plan-sample', '.plan-back', '#plan-bchip', '.ex-mark'],
};

/**
 * Into Your plan, from any of its doors (the top bar's button, the start strip's tile, the building list's entry): the
 * simulator's layer closes, and focus goes on to the plan's first thing to act on, since the pressed control leaves
 * with the simulator.
 */
export function openYourPlan(): void {
  const st = useStore.getState();
  if (st.tab === 'import') return;
  closeLayer();
  st.setTab('import');
  focusOnScreen(PLAN_SCREEN);
}

/**
 * A building picked from the menu or a tile. "Your plan" opens Your plan; the building on screen stays as it is;
 * another sample is opened, standing quiet. The latest pick wins: picking the building on screen also calls off a
 * building picked before it whose plan is still on its way. A toast belongs to the building it was raised on, so it
 * leaves when another one is picked.
 */
export function pickBuilding(key: string): void {
  if (key === PLAN_ENTRY) return openYourPlan();
  const st = useStore.getState();
  if (st.tab === 'import') st.setTab('simulate');
  if (key === CUSTOM_ENTRY || key === st.planId) return st.keep();
  if (st.toast) useStore.setState({ toast: null });
  void st.selectSample(key);
}

/**
 * A switch of screens takes the pressed control away with the old screen. Focus then lands on the new screen's first
 * sensible thing (the first of `focus` that is drawn and takes focus), never on the page. The new screen may still be
 * loading, so this waits for it (a few seconds at most), and stops as soon as focus is anywhere else.
 */
export function focusOnScreen(screen: { ready: string; focus: readonly string[] }, forMs = 4000): void {
  const until = performance.now() + forMs;
  // the control that was pressed: while it is still there, focus is where it should be
  const from = document.activeElement;
  const look = () => {
    const a = document.activeElement;
    const nowhere = !a || a === document.body || !document.contains(a);
    if (!nowhere && a !== from) return;
    const late = performance.now() >= until;
    if (nowhere && (late || document.querySelector(screen.ready))) {
      for (const q of screen.focus) {
        const el = [...document.querySelectorAll<HTMLElement>(q)].find((n) => n.getClientRects().length > 0 && !n.matches(':disabled'));
        el?.focus({ preventScroll: true });
        if (el && document.activeElement === el) return;
      }
    }
    if (!late) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}
