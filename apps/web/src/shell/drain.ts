/**
 * The toast's clock: 5.2 s that stop while a pointer or the keyboard is on the toast, and 1.4 s after Undo turns into
 * "Undone". Time comes in from outside, so the rules are testable without a page.
 */
export const TOAST_MS = 5200;
export const UNDONE_MS = 1400;
/** A toast let go of with almost nothing left still stays long enough to read the end of it. */
export const MIN_AFTER_HOLD_MS = 600;

export class Drain {
  private left = 0;
  private since = 0;
  private held = false;
  /** Undo was pressed: only the "Undone" beat is left, and it can't be held. */
  private over = false;

  start(now: number, ms = TOAST_MS): void {
    this.left = ms;
    this.since = now;
    this.held = false;
    this.over = false;
  }

  /**
   * Undo pressed: what is left becomes the short "Undone" beat, held or not. The press itself always has the pointer
   * or the keyboard on the toast, so the hold ends here and nothing holds the beat afterwards.
   */
  undone(now: number): void {
    this.left = UNDONE_MS;
    this.since = now;
    this.held = false;
    this.over = true;
  }

  hold(now: number): void {
    if (this.held || this.over) return;
    this.left -= now - this.since;
    this.held = true;
  }

  release(now: number): void {
    if (!this.held) return;
    this.held = false;
    this.since = now;
    this.left = Math.max(MIN_AFTER_HOLD_MS, this.left);
  }

  get isHeld(): boolean {
    return this.held;
  }

  /** Milliseconds until the toast leaves; Infinity while it is held. */
  remaining(now: number): number {
    return this.held ? Infinity : Math.max(0, this.left - (now - this.since));
  }
}
