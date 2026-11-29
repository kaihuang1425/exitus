/**
 * The one floating layer: a drawer on desktop, a bottom sheet with a grab handle at 760 px and under. One opens at a
 * time: the results (the run, twelve crowds, the worst place for a fire, or a failure) or who is inside.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PRESET_IDS } from '@exitus/model';
import { useStore } from '../store.ts';
import { Results, PlacingBar } from '../simulate/Results.tsx';
import { X, WHO_ICON } from './icons.tsx';
import { WHO } from './words.ts';
import { closeLayer, useUi, type LayerKind } from './ui.ts';

const LABEL: Record<LayerKind, string> = { results: 'Results', inside: "Who's inside", plan: 'This plan' };
const PHONE = '(max-width: 760px)';

/** `plan`: Your plan's body (passed in, so the plan editor's code stays in its own chunk). */
export function Layer({ plan }: { plan?: ReactNode } = {}) {
  const layer = useUi((s) => s.layer);
  const view = useUi((s) => s.view);
  const full = useUi((s) => s.full);
  const focusIn = useUi((s) => s.focusIn);
  const placing = useStore((s) => !!s.wardTool);
  const [phone, setPhone] = useState(() => matchMedia(PHONE).matches);
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    const m = matchMedia(PHONE);
    const on = () => setPhone(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  // opened by a person: focus goes in (the chosen option, else the first thing to press, else the close button)
  useEffect(() => {
    if (!layer || !focusIn || !box.current) return;
    useUi.setState({ focusIn: false });
    const f =
      box.current.querySelector<HTMLElement>('.ex-opt[aria-pressed="true"]') ??
      box.current.querySelector<HTMLElement>('#sim-c-cancel, #sim-w-cancel, #sim-retry') ??
      box.current.querySelector<HTMLElement>('.ex-lh .ex-ib:last-child');
    f?.focus();
  }, [layer, view, focusIn]);
  // focus never falls to the page when what held it goes away (Cancel, a tool, a row): it stays in the layer
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const out = (e: FocusEvent) => {
      if (e.relatedTarget) return;
      const lost = e.target as HTMLElement;
      requestAnimationFrame(() => {
        if (document.activeElement !== document.body || document.contains(lost) && lost.getClientRects().length) return;
        const next = el.querySelector<HTMLElement>('.sim-tool:not(:disabled), .ex-btn:not(:disabled), .ex-lh .ex-ib:last-child');
        next?.focus({ preventScroll: true });
      });
    };
    el.addEventListener('focusout', out);
    return () => el.removeEventListener('focusout', out);
  }, [layer]);
  if (!layer) return null;
  const strip = phone && placing && layer === 'results';
  return (
    <aside className={`ex-layer${strip ? ' sim-placing-on' : ''}`} id="ex-layer" aria-label={LABEL[layer]} ref={box} key={layer}>
      {strip ? (
        <PlacingBar />
      ) : (
        <>
          <button className="ex-grab" type="button" aria-label={full ? 'Show less' : 'Show more'} aria-expanded={full} onClick={() => useUi.setState({ full: !full })} />
          {layer === 'results' ? (
            <Results />
          ) : layer === 'plan' ? (
            plan
          ) : (
            <>
              <div className="ex-lh">
                <h2 className="ex-title">Who's inside</h2>
                <button className="ex-ib" type="button" aria-label="Close" onClick={() => closeLayer({ user: true })}><X.Close /></button>
              </div>
              <div className="ex-lb">
                <Inside />
              </div>
            </>
          )}
        </>
      )}
    </aside>
  );
}

/**
 * Who's inside: office day, home at night or an event crowd, and a new crowd of the same kind. A fire on screen is run
 * again with them at once; with none on screen the people change and nothing starts (store `crowdChanged`).
 */
function Inside() {
  const preset = useStore((s) => s.preset);
  const pick = (p: (typeof PRESET_IDS)[number]) => {
    const st = useStore.getState();
    if (p === st.preset) return;
    st.setPreset(p);
    st.crowdChanged();
  };
  const newCrowd = () => {
    const st = useStore.getState();
    st.setSeed(Math.floor(Math.random() * 100000));
    st.crowdChanged();
    st.showToast('A new crowd is inside.');
  };
  return (
    <>
      <div className="ex-opts" role="group" aria-label="Who's inside">
        {PRESET_IDS.map((p) => {
          const Ic = WHO_ICON[p];
          return (
            <button key={p} type="button" className="ex-opt" aria-pressed={preset === p} data-p={p} onClick={() => pick(p)}>
              <Ic />
              {WHO[p]}
              <i className="dot" aria-hidden="true" />
            </button>
          );
        })}
      </div>
      <button className="ex-btn line" type="button" id="ex-newcrowd" onClick={newCrowd}>
        <X.Dice />New crowd
      </button>
    </>
  );
}
