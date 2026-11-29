/**
 * Placing, moving and removing fixes. Every change goes through the store's `setWards` and is confirmed by the one
 * toast with Undo; nothing changes while a search runs, and Undo or Remove during a Move first ends the Move.
 */
import type { Ward } from '@exitus/model';
import { useStore } from '../store.ts';
import { doorPlace, placeName } from '../format.ts';
import { canArm, evalSpot, FIX_NAME } from './logic.ts';
import { fx } from '../shell/fx.ts';
import { useUi } from '../shell/ui.ts';

const st = () => useStore.getState();

/** Leave any armed tool or Move before the fixes change, so an Undo or a Remove never lands mid-move. */
function beforeChange() {
  const s = st();
  if (s.wardTool || s.wardMove !== null) s.setWardTool(null);
}

/** Arm a fix (or put it down again when it is already armed). Never one the budget can't pay for. */
export function armTool(kind: Ward['kind']): void {
  const s = st();
  if (s.wardTool === kind && s.wardMove === null) return s.setWardTool(null);
  if (!canArm(kind, s.haunt.wards, !!s.haunt.searching)) return;
  // on a phone the sheet steps down to a strip while placing, and comes back at its usual height
  useUi.setState({ full: false });
  s.setWardTool(kind);
}

/** Where a placed fix sits, in words: the doorway, the room, or the spot. */
export function fixPlace(w: Ward): string {
  const { model, compiled } = st();
  if (!model || !compiled) return '';
  if (w.kind === 'fireDoor') return doorPlace(model, compiled, w.ref);
  if (w.kind === 'extinguisher') return model.rooms.find((r) => r.id === w.ref)?.label ?? 'A room';
  return w.x !== undefined && w.y !== undefined ? placeName(compiled, w.x, w.y) : '';
}

/** A click on the plan while a fix is armed: place it (or finish the Move), or say where it can go. */
export function placeAt(x: number, y: number): void {
  const s = st();
  const { model, compiled, wardTool: kind, wardMove: moving, haunt } = s;
  if (!model || !compiled || !kind) return;
  if (haunt.searching) return s.setWardTool(null);
  const spot = evalSpot(model, compiled, haunt.wards, kind, x, y, moving);
  if (!spot.ok) {
    s.showToast(spot.why, undefined, 'warn');
    return;
  }
  // extinguishers remember where they were put, so their mark stands there
  const ward: Ward = kind === 'extinguisher' ? { ...spot.ward, x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 } : spot.ward;
  const name = FIX_NAME[kind];
  if (moving !== null && haunt.wards[moving]) {
    const was = haunt.wards[moving];
    s.setWards(haunt.wards.map((w, i) => (i === moving ? ward : w)));
    s.setWardTool(null);
    s.showToast(`${name} moved.`, () => {
      beforeChange();
      const now = st().haunt.wards;
      const k = now.indexOf(ward);
      if (k >= 0) st().setWards(now.map((w, i) => (i === k ? was : w)));
    });
  } else {
    s.setWards([...haunt.wards, ward]);
    s.setWardTool(null);
    s.showToast(`${name} placed.`, () => {
      beforeChange();
      const now = st().haunt.wards;
      if (now.includes(ward)) st().setWards(now.filter((w) => w !== ward));
    });
  }
}

/** A click on the plan with no fix armed while the worst place is on show: the plan wants a fix first. */
export function needAFix(): void {
  st().showToast('Pick a fix first.', undefined, 'warn');
  fx.emit({ kind: 'nudge' });
}

export function removeFix(i: number): void {
  const s = st();
  if (s.haunt.searching) return;
  beforeChange();
  const w = st().haunt.wards[i];
  if (!w) return;
  st().setWards(st().haunt.wards.filter((_, k) => k !== i));
  st().showToast(`${FIX_NAME[w.kind]} removed.`, () => {
    beforeChange();
    const now = st().haunt.wards;
    if (now.includes(w)) return;
    const next = [...now];
    next.splice(Math.min(i, next.length), 0, w);
    st().setWards(next);
  });
}

export function moveFix(i: number): void {
  const s = st();
  if (s.haunt.searching) return;
  useUi.setState({ full: false });
  s.startMove(i);
}

/** A stable key for a placed fix's mark, so a fix that moves lands again. */
export const fixKey = (w: Ward) => `${w.kind}:${w.ref ?? ''}:${w.x ?? ''},${w.y ?? ''}`;
