/**
 * The one confirmation: a dark card with a short message, an optional Undo that turns into "Undone", and a 5.2 s
 * drain bar that stops while a pointer or the keyboard is on it. It sits above the dock, where nothing is counted.
 * Every caller goes through the store's `showToast`.
 */
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store.ts';
import { X } from './icons.tsx';
import { Drain, TOAST_MS } from './drain.ts';
import { useUi } from './ui.ts';

export function Toast() {
  const toast = useStore((s) => s.toast);
  const [on, setOn] = useState(false);
  const [undone, setUndone] = useState(false);
  const [run, setRun] = useState(0);
  const el = useRef<HTMLDivElement>(null);
  const drain = useRef(new Drain());
  const timer = useRef(0);
  const shown = useRef<number | null>(null);

  const schedule = () => {
    clearTimeout(timer.current);
    const left = drain.current.remaining(performance.now());
    if (left !== Infinity) timer.current = window.setTimeout(() => hide(), left);
  };
  const hide = () => {
    clearTimeout(timer.current);
    const had = !!el.current && el.current.contains(document.activeElement);
    setOn(false);
    useUi.setState({ toastOn: false });
    // focus never falls to the page: a fix the person can place next, else the play button (on Your plan, the plan)
    if (had) {
      const next = ['.sim-tool:not(:disabled)', '.ex-play:not(:disabled)', '.ex-bld', '#plan-cv'].map((q) => [...document.querySelectorAll<HTMLElement>(q)].find((n) => n.getClientRects().length > 0)).find(Boolean);
      next?.focus();
    }
  };

  // a new toast; one that arrived just before this screen mounted (the importer hands over to the simulator) still shows.
  // (A toast raised on the other screen never gets here: the store drops it when the screen changes.)
  useEffect(() => {
    // taken away (the person picked another building): it leaves at once, not as an empty card that waits for its timer
    if (!toast) {
      if (shown.current !== null) hide();
      shown.current = null;
      return;
    }
    if (shown.current === toast.id) return;
    shown.current = toast.id;
    const age = Date.now() - toast.id;
    if (age > TOAST_MS) return;
    drain.current.start(performance.now(), TOAST_MS - Math.max(0, age));
    setUndone(false);
    setOn(true);
    setRun((r) => r + 1);
    useUi.setState({ toastOn: true });
    schedule();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toast]);
  useEffect(() => () => {
    clearTimeout(timer.current);
    shown.current = null;
    useUi.setState({ toastOn: false });
  }, []);

  const hold = (h: boolean) => {
    // once it says "Undone" nothing holds it: the pointer or the keyboard is always still on it right after the press
    if (!on || undone) return;
    if (h) {
      drain.current.hold(performance.now());
      if (drain.current.isHeld) clearTimeout(timer.current);
    } else {
      drain.current.release(performance.now());
      schedule();
    }
  };

  const undo = () => {
    const u = toast?.undo;
    if (!u || undone) return;
    u();
    setUndone(true);
    drain.current.undone(performance.now());
    schedule();
  };

  const warn = toast?.tone === 'warn';
  return (
    <div
      ref={el}
      className={`ex-toast${on ? ' on' : ''}${warn ? ' warn' : ''}${toast?.undo ? '' : ' solo'}`}
      role="status"
      aria-live="polite"
      onPointerEnter={() => hold(true)}
      onPointerLeave={() => hold(false)}
      onFocus={() => hold(true)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) hold(false); }}
    >
      <span className="tic" aria-hidden="true">{warn ? <X.Warn /> : <X.Check />}</span>
      <span className="msg">{on ? toast?.text : ''}</span>
      {on && toast?.undo && (
        <button className={`undo${undone ? ' done' : ''}`} type="button" aria-disabled={undone || undefined} onClick={undo}>
          {undone ? 'Undone' : 'Undo'}
        </button>
      )}
      {/* after Undo the bar starts over as the short "Undone" beat, which nothing pauses */}
      <i key={undone ? `${run}u` : run} className={`drain run${undone ? ' fin' : ''}`} aria-hidden="true" />
    </div>
  );
}
