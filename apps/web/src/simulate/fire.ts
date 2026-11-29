/**
 * Starting a fire, the one way: a click on the floor and the keyboard (Enter on the scene, at the ring) both come here.
 * While no fire is on screen a ring marks where one would start; the arrow keys move it.
 */
import { useStore } from '../store.ts';
import { showView, useUi } from '../shell/ui.ts';
import { fx } from '../shell/fx.ts';
import { nextSpot } from './logic.ts';
import { roomOfFireCell } from '../format.ts';

/** The click is the action: the fire starts in this cell and its run plays, with a burst where it was started. */
export function startFire(cell: number, at: { x: number; y: number } | null): void {
  const st = useStore.getState();
  const ui = useUi.getState();
  if (at) fx.emit({ kind: 'burst', x: at.x, y: at.y });
  // a new fire shows its run (the one way to change the layer's view; it also lets go of the twelve crowds' picks)
  if (ui.layer === 'results' && ui.view !== 'run') showView('run', { quiet: true });
  st.setIgnition(cell);
  void st.runSim();
}

/** The ring on the page (its middle and radius), while it is drawn (the scene places it, and hides it off screen). */
export function ringOnPage(): { x: number; y: number; r: number } | null {
  const ring = document.querySelector<HTMLElement>('.arr-ring');
  if (!ring || ring.parentElement?.style.visibility !== 'visible') return null;
  const b = ring.getBoundingClientRect();
  return b.width > 0 ? { x: b.left + b.width / 2, y: b.top + b.height / 2, r: b.width / 2 } : null;
}

/** Enter or Space on the scene: the fire starts where the ring is. */
export function startAtRing(): void {
  const st = useStore.getState();
  if (st.tab !== 'simulate' || !st.model || st.ignition < 0) return;
  startFire(st.ignition, ringOnPage());
}

/**
 * An arrow key on the scene: the ring moves to the next place that way where a fire can start. When that takes it into
 * another room, the room is said (the page's live region; the scene's own name carries the room too).
 */
export function moveRing(dx: number, dy: number): void {
  const st = useStore.getState();
  if (!st.compiled || st.ignition < 0) return;
  const next = nextSpot(st.compiled, st.ignition, dx, dy);
  if (next === st.ignition) return;
  const from = roomOfFireCell(st.compiled, st.ignition);
  const into = roomOfFireCell(st.compiled, next);
  st.setIgnition(next);
  if (into !== from) useUi.setState({ ringSays: { text: into, n: (useUi.getState().ringSays?.n ?? 0) + 1 } });
}
