/**
 * Click or drag: one ruler for everything a press on the scene can mean.
 * A press that strays past its allowance, at its farthest, is a drag: it takes the camera and is no click, even when it
 * comes back to where it started. Within the allowance it is a click: the fire starts (or a person is picked, or a fix
 * is placed) and the camera is left as it was. The fire and the camera used to measure this differently, so a press
 * that wobbled a few pixels could do both.
 * No three.js and no DOM here: the scene feeds it pointer events.
 */

/** How far a press may stray and still be a click, in pixels: a mouse as before; a finger or a pen rarely lifts where it landed. */
export function reachFor(pointerType: string): number {
  return pointerType === 'mouse' ? 4 : 10;
}

/**
 * Past the allowance? The distance counts in whole pixels, as the floor's click always counted it: a mouse that strays
 * 4.4 px has clicked, one that strays 4.6 px has dragged.
 */
export function isDrag(strayPx: number, pointerType: string): boolean {
  return Math.round(strayPx) > reachFor(pointerType);
}

interface Press {
  x: number;
  y: number;
  type: string;
  drag: boolean;
}

/** The presses on the scene: which pointers are down, and whether the latest press was a click or a drag. */
export class Presses {
  private down = new Map<number, Press>();
  private latest: Press | null = null;

  /** A pointer went down. With another already down (a pinch) both are drags. True when this press is a drag from the start. */
  press(id: number, x: number, y: number, pointerType: string): boolean {
    const p: Press = { x, y, type: pointerType, drag: this.down.size > 0 };
    if (p.drag) for (const other of this.down.values()) other.drag = true;
    this.down.set(id, p);
    this.latest = p;
    return p.drag;
  }

  /** A pointer that is down moved. True the moment its press becomes a drag (once): the caller takes the camera then. */
  move(id: number, x: number, y: number): boolean {
    const p = this.down.get(id);
    if (!p || p.drag || !isDrag(Math.hypot(x - p.x, y - p.y), p.type)) return false;
    p.drag = true;
    return true;
  }

  /** A pointer lifted (or was taken away). What its press was stays known for the click that follows. */
  lift(id: number): void {
    this.down.delete(id);
  }

  /** The latest press was a drag: the click event that follows it is not a click on the scene. */
  get dragged(): boolean {
    return !!this.latest?.drag;
  }
}
