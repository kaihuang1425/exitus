/**
 * Moments the scene hands to the frame: the burst where a fire was started (screen coordinates), the stage's one
 * short shake when the worst place is stamped, and the nudge of the fix tools when a click needs a fix first.
 */
export type Fx = { kind: 'burst'; x: number; y: number } | { kind: 'shake' } | { kind: 'nudge' };

const subs = new Set<(f: Fx) => void>();

export const fx = {
  emit(f: Fx): void {
    subs.forEach((s) => s(f));
  },
  on(fn: (f: Fx) => void): () => void {
    subs.add(fn);
    return () => subs.delete(fn);
  },
};

/** Restart a CSS animation class on an element (remove, reflow, add). */
export function replay(el: Element | null, cls: string): void {
  if (!el) return;
  el.classList.remove(cls);
  void (el as HTMLElement).offsetWidth;
  el.classList.add(cls);
}
