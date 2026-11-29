// Click or drag (review finding A7): one ruler decides it for the fire, for the other clicks on the scene and for the
// camera. The numbers are the ones the review measured: a mouse press that wobbles (3, 3) or (4, 2) px is a click, one
// that moves (5, 0) is a drag; a finger gets about 10 px; a drag out and back is a drag.
import { describe, expect, it } from 'vitest';
import { Presses, isDrag, reachFor } from './press.ts';

/** One press from (100, 100) through these offsets, lifted at the last: did it take the camera, and is it a click? */
function gesture(type: string, path: [number, number][]) {
  const p = new Presses();
  let took = p.press(1, 100, 100, type) ? 1 : 0;
  for (const [dx, dy] of path) if (p.move(1, 100 + dx, 100 + dy)) took++;
  p.lift(1);
  return { camera: took, click: !p.dragged };
}
const CLICK = { camera: 0, click: true };
const DRAG = { camera: 1, click: false };

describe('the allowance', () => {
  it('a mouse keeps the 4 px it always had; a finger or a pen gets 10', () => {
    expect(reachFor('mouse')).toBe(4);
    expect(reachFor('touch')).toBe(10);
    expect(reachFor('pen')).toBe(10);
  });

  it('is counted in whole pixels, the way the floor always counted a click', () => {
    expect(isDrag(0, 'mouse')).toBe(false);
    expect(isDrag(4, 'mouse')).toBe(false);
    expect(isDrag(Math.hypot(3, 3), 'mouse')).toBe(false); // 4.24
    expect(isDrag(Math.hypot(4, 2), 'mouse')).toBe(false); // 4.47
    expect(isDrag(4.5, 'mouse')).toBe(true);
    expect(isDrag(5, 'mouse')).toBe(true);
    expect(isDrag(10, 'touch')).toBe(false);
    expect(isDrag(10.49, 'touch')).toBe(false);
    expect(isDrag(10.5, 'touch')).toBe(true);
    expect(isDrag(11, 'pen')).toBe(true);
  });
});

describe('one press, one answer: a click (the action happens, the camera is left alone) or a drag (the camera is taken, nothing else)', () => {
  it('a plain mouse click, and one that wobbles within 4 px, is a click', () => {
    expect(gesture('mouse', [])).toEqual(CLICK);
    expect(gesture('mouse', [[1, 0]])).toEqual(CLICK);
    expect(gesture('mouse', [[2, 1]])).toEqual(CLICK);
    expect(gesture('mouse', [[4, 0]])).toEqual(CLICK);
    // the two the review caught starting a fire and switching Auto camera off at once
    expect(gesture('mouse', [[3, 3]])).toEqual(CLICK);
    expect(gesture('mouse', [[4, 2]])).toEqual(CLICK);
  });

  it('a mouse press that moves 5 px or more is a drag', () => {
    expect(gesture('mouse', [[5, 0]])).toEqual(DRAG);
    expect(gesture('mouse', [[10, 3], [20, 7], [30, 10], [40, 13], [50, 17], [60, 20]])).toEqual(DRAG);
  });

  it('a drag out and back to where it started is still a drag: it is judged by how far it strayed, not where it ended', () => {
    expect(gesture('mouse', [[10, 0], [25, 0], [40, 0], [25, 0], [10, 0], [0, 0]])).toEqual(DRAG);
    expect(gesture('touch', [[0, 30], [0, 0]])).toEqual(DRAG);
  });

  it('a tap with a finger’s slop is a click: 2, 4.2, 6 and 10 px', () => {
    expect(gesture('touch', [])).toEqual(CLICK);
    expect(gesture('touch', [[2, 0]])).toEqual(CLICK);
    expect(gesture('touch', [[3, 3]])).toEqual(CLICK);
    expect(gesture('touch', [[6, 0]])).toEqual(CLICK);
    expect(gesture('touch', [[8, 6]])).toEqual(CLICK);
    expect(gesture('pen', [[8, 6]])).toEqual(CLICK);
  });

  it('a finger that moves further is a drag', () => {
    expect(gesture('touch', [[11, 0]])).toEqual(DRAG);
    expect(gesture('touch', [[4, 0], [8, 0], [14, 0]])).toEqual(DRAG);
  });

  it('the camera is taken once per drag, at the moment the press passes the allowance', () => {
    const p = new Presses();
    p.press(1, 0, 0, 'mouse');
    expect(p.move(1, 3, 0)).toBe(false);
    expect(p.move(1, 6, 0)).toBe(true);
    expect(p.move(1, 30, 0)).toBe(false);
    expect(p.move(1, 0, 0)).toBe(false);
    expect(p.dragged).toBe(true);
  });

  it('two fingers at once (a pinch) are drags from the start, however little they move', () => {
    const p = new Presses();
    expect(p.press(1, 100, 100, 'touch')).toBe(false);
    expect(p.press(2, 140, 100, 'touch')).toBe(true);
    expect(p.dragged).toBe(true);
    p.lift(1);
    p.lift(2);
    expect(p.dragged).toBe(true);
  });

  it('each press is judged on its own: a click after a drag is a click again', () => {
    const p = new Presses();
    p.press(1, 0, 0, 'mouse');
    p.move(1, 50, 0);
    p.lift(1);
    expect(p.dragged).toBe(true);
    p.press(1, 50, 0, 'mouse');
    p.lift(1);
    expect(p.dragged).toBe(false);
  });

  it('a pointer that is not pressed on the scene moves nothing', () => {
    const p = new Presses();
    expect(p.move(7, 500, 500)).toBe(false);
    expect(p.dragged).toBe(false);
  });
});
