/**
 * The top bar on Your plan: "‹ Simulator" (at every width; the arrow alone where the bar is tight), the three steps (a
 * tick on each one done, a dot under the current one; on a phone, a thin progress line), the building chip (opens the
 * plan layer) and "Run this plan →" (a badge with the number of blockers; a shake when pressed while blocked). The logo
 * comes from the shell's bar.
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import { X } from '../shell/icons.tsx';
import { useUi } from '../shell/ui.ts';
import { blockers, stepOf } from './logic.ts';
import { backToPlan, backToSimulator, closePlanLayer, goEmpty, openPlanLayer, reduced, replayReveal, runPlan, say, usePlan } from './plan.ts';

const STEPS = ['Drop it in', 'What it found', 'Fix and run'];

export default function PlanBar() {
  const phase = usePlan((s) => s.phase);
  const doc = usePlan((s) => !!s.doc);
  const name = usePlan((s) => s.name);
  const checks = usePlan((s) => s.checks);
  const ok = usePlan((s) => !!s.raster?.model);
  const layer = useUi((s) => s.layer);
  const step = stepOf(phase);
  const nav = useRef<HTMLElement>(null);
  const dot = useRef<HTMLElement>(null);
  const run = useRef<HTMLButtonElement>(null);
  // the steps already done when the bar first draws don't stamp again (coming back from the simulator, say)
  const done = useRef<Set<number>>(new Set(Array.from({ length: Math.max(0, stepOf(usePlan.getState().phase) - 1) }, (_, i) => i)));

  // the dot slides under the current step; a step that is done stamps its tick
  useLayoutEffect(() => {
    const place = () => {
      const cur = nav.current?.querySelector<HTMLElement>('[aria-current="step"]');
      if (!cur || !dot.current) return;
      dot.current.style.opacity = '1';
      dot.current.style.width = `${cur.offsetWidth}px`;
      dot.current.style.transform = `translateX(${cur.offsetLeft}px)`;
    };
    place();
    const ro = new ResizeObserver(place);
    if (nav.current) ro.observe(nav.current);
    void document.fonts?.ready.then(place);
    nav.current?.querySelectorAll<HTMLElement>('.plan-step').forEach((b, i) => {
      const isDone = i + 1 < step;
      if (isDone && !done.current.has(i)) {
        done.current.add(i);
        const n = b.querySelector('.n');
        if (n && !reduced()) n.animate([{ transform: 'scale(1.5) rotate(-6deg)', opacity: 0.2 }, { transform: 'scale(0.94) rotate(1deg)', opacity: 1, offset: 0.55 }, { transform: 'none' }], { duration: 550, easing: 'cubic-bezier(0.34, 1.45, 0.5, 1)' });
      }
      if (!isDone) done.current.delete(i);
    });
    return () => ro.disconnect();
  }, [step]);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    say(`Step ${step} of 3`);
  }, [step]);

  // Run unlocks with a small spring and a shine once nothing blocks it
  const wasOk = useRef(ok);
  useEffect(() => {
    if (!wasOk.current && ok && phase === 'edit' && run.current && !reduced()) {
      run.current.animate([{ transform: 'scale(1.12)' }, { transform: 'scale(0.97)', offset: 0.6 }, { transform: 'none' }], { duration: 550, easing: 'cubic-bezier(0.34, 1.45, 0.5, 1)' });
      run.current.querySelector('.shine')?.animate([{ transform: 'translateX(-130%)' }, { transform: 'translateX(130%)' }], { duration: 900, easing: 'ease-in-out' });
    }
    wasOk.current = ok;
  }, [ok, phase]);

  const n = blockers(checks).length;
  const showRun = phase === 'edit' || phase === 'reveal';
  const blocked = phase !== 'edit' || !ok;
  const go = (k: number) => {
    if (k === 1) {
      if (phase !== 'empty') goEmpty();
      requestAnimationFrame(() => document.getElementById('plan-file')?.focus());
    } else if (k === 2) {
      if (phase === 'empty') backToPlan();
      replayReveal();
    } else if (phase === 'empty') backToPlan();
  };
  return (
    <>
      <button type="button" className="plan-back" aria-label="Back to the simulator" onClick={backToSimulator}>
        <X.Back />
        <span className="lb">Simulator</span>
      </button>
      <nav className="plan-steps" aria-label="Steps" ref={nav}>
        {STEPS.map((t, i) => {
          const k = i + 1;
          return (
            <button
              key={k}
              type="button"
              className={`plan-step${k < step ? ' done' : ''}`}
              aria-current={k === step ? 'step' : undefined}
              disabled={k > 1 && !doc}
              onClick={() => go(k)}
            >
              <span className="n" aria-hidden="true">
                <b>0{k}</b>
                <X.Check />
              </span>
              <span className="lb">{t}</span>
              {k < step && <span className="ex-sr">, done</span>}
            </button>
          );
        })}
        <i className="plan-step-dot" aria-hidden="true" ref={dot} />
      </nav>
      <div className="plan-top-r" data-phase={phase}>
        {(phase === 'edit' || phase === 'reveal') && (
          <button
            type="button"
            id="plan-bchip"
            className="plan-bchip"
            aria-haspopup="dialog"
            aria-expanded={layer === 'plan'}
            aria-controls="ex-layer"
            disabled={phase !== 'edit'}
            onClick={() => (layer === 'plan' ? closePlanLayer(true) : openPlanLayer())}
          >
            <span>{name.trim() || 'My building'}</span>
            <X.Chevron />
          </button>
        )}
        {showRun && (
          <button
            ref={run}
            type="button"
            id="plan-run"
            className={`ex-btn pri plan-run${blocked ? ' blocked' : ''}`}
            aria-disabled={blocked || undefined}
            aria-label={blocked && n ? `Run this plan. ${n === 1 ? 'One thing' : `${n} things`} to fix first` : 'Run this plan'}
            onClick={() => {
              if (phase !== 'edit') return;
              if (runPlan()) return;
              if (run.current && !reduced()) run.current.animate([{ transform: 'none' }, { transform: 'translateX(-4px)' }, { transform: 'translateX(4px)' }, { transform: 'translateX(-4px)' }, { transform: 'translateX(2px)' }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(0.36, 0.07, 0.19, 0.97)' });
              const b = blockers(usePlan.getState().checks)[0];
              if (b) requestAnimationFrame(() => document.querySelector<HTMLElement>(`.plan-chk[data-key="${CSS.escape(b.key)}"]`)?.focus());
            }}
          >
            <i className="clip" aria-hidden="true">
              <i className="shine" />
            </i>
            Run this plan <span className="arr" aria-hidden="true">→</span>
            {blocked && phase === 'edit' && n > 0 && (
              <i className="plan-badge" aria-hidden="true">
                {n}
              </i>
            )}
          </button>
        )}
      </div>
      <div className="plan-fuse" aria-hidden="true">
        {[1, 2, 3].map((k) => (
          <i key={k} className={k < step ? 'done' : k === step ? 'on' : ''} />
        ))}
      </div>
    </>
  );
}
