/**
 * The slim top bar: the logo (to the landing page), the building menu and, right beside it, the door to Your plan;
 * then who is inside, the auto camera and the 3D / Top view. On a phone the labels fold away and the icons stay, and
 * the bar has no room for one more button: there the building list leads with "Your plan" instead. On Your plan the
 * same bar shows "‹ Simulator" where the building menu sits, so the two read as one control that flips.
 */
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useStore } from '../store.ts';
import { canEditPlan } from '../import/editable.ts';
import { T, X, Mark } from './icons.tsx';
import { WHO, buildingName, menuEntries, PLAN_ENTRY } from './words.ts';
import { PLAN_SCREEN, focusOnScreen, openYourPlan, pickBuilding, toggleLayer, useUi } from './ui.ts';

const PHONE = '(max-width: 760px)';
/** Your plan's own bar (back to the simulator, the three steps, the plan chip, Run), loaded with the editor. */
const PlanBar = lazy(() => import('../import/PlanBar.tsx'));

export function TopBar() {
  const tab = useStore((s) => s.tab);
  const onPlan = tab === 'import';
  return (
    <header className={`ex-bar${onPlan ? ' plan-bar' : ''}`}>
      <a className="ex-mark" href="index.html" aria-label="EXITUS home">
        <Mark />
        <span>EXITUS</span>
      </a>
      <i className="ex-sep" aria-hidden="true" />
      {onPlan ? (
        <Suspense fallback={null}>
          <PlanBar />
        </Suspense>
      ) : (
        <>
          <BuildingMenu />
          <button className="ex-tb ex-door" id="ex-your-plan" type="button" aria-label="Your plan" onClick={openYourPlan}>
            <X.Upload />
            <span className="ex-lbl">Your plan</span>
          </button>
          <span className="ex-grow" />
          <SceneControls />
        </>
      )}
    </header>
  );
}

function BuildingMenu() {
  const samples = useStore((s) => s.samples);
  const planId = useStore((s) => s.planId);
  const model = useStore((s) => s.model);
  const tab = useStore((s) => s.tab);
  // a building just picked, its plan still on its way: its entry is the chosen one at once
  const picking = useStore((s) => s.picking);
  const onPlan = tab === 'import';
  const [open, setOpen] = useState(false);
  const [kb, setKb] = useState(0);
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  // a phone's bar has no "Your plan" button, so its list leads with it
  const [phone, setPhone] = useState(() => matchMedia(PHONE).matches);
  useEffect(() => {
    const m = matchMedia(PHONE);
    const change = () => setPhone(m.matches);
    m.addEventListener('change', change);
    return () => m.removeEventListener('change', change);
  }, []);
  const entries = menuEntries(samples, planId, model, onPlan, phone, picking);
  const name = buildingName(samples, planId, model, onPlan);

  const show = () => {
    setKb(Math.max(0, entries.findIndex((e) => e.selected)));
    setOpen(true);
  };
  const hide = (focusButton: boolean) => {
    setOpen(false);
    if (focusButton) btn.current?.focus();
  };
  useEffect(() => {
    if (open) list.current?.focus();
  }, [open]);
  // a press anywhere else closes the menu
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest?.('.ex-pick')) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  const choose = (key: string) => {
    hide(true);
    // "Your plan" leaves with the simulator's bar (focus goes on to the plan); a building opens standing quiet
    pickBuilding(key);
  };

  const onKey = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setKb((i) => Math.min(entries.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1))));
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      setKb(e.key === 'Home' ? 0 : entries.length - 1);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (entries[kb]) choose(entries[kb].key);
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      hide(true);
    }
  };

  return (
    <div className="ex-pick">
      <button
        ref={btn}
        className="ex-bld"
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls="ex-bld-menu"
        aria-label={`Building: ${name}`}
        onClick={() => (open ? hide(true) : show())}
      >
        <span>{name}</span>
        <X.Chevron />
      </button>
      {open && (
        <ul ref={list} className="ex-menu" id="ex-bld-menu" role="listbox" aria-label="Building" tabIndex={-1} aria-activedescendant={`ex-opt-${entries[kb]?.key}`} onKeyDown={onKey}>
          {entries.map((e, i) => (
            <li
              key={e.key}
              id={`ex-opt-${e.key}`}
              role="option"
              aria-selected={e.selected}
              data-key={e.key}
              className={`${i === kb ? 'kb' : ''}${e.key === PLAN_ENTRY ? ' ex-to-plan' : ''}`}
              onPointerEnter={() => setKb(i)}
              onClick={() => choose(e.key)}
            >
              <b>{e.name}</b>
              <span>{e.meta}</span>
              <X.Check />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SceneControls() {
  const preset = useStore((s) => s.preset);
  const director = useStore((s) => s.director);
  const topDown = useStore((s) => s.topDown);
  const layer = useUi((s) => s.layer);
  const loaded = useStore((s) => !!s.model);
  // a plan of your own (run from Your plan, or an exported .json) can go back to be edited, every edit kept
  // (a loaded building the editor could not hand back unchanged, one with furniture or windows, is not offered)
  const own = useStore((s) => s.planId === null && canEditPlan(s.model));
  const seg = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLElement>(null);
  const who = WHO[preset];

  // the pill slides under the pressed view
  useLayoutEffect(() => {
    const place = () => {
      const on = seg.current?.querySelector<HTMLElement>('button[aria-pressed="true"]');
      if (!on || !pill.current) return;
      pill.current.style.width = `${on.offsetWidth - 8}px`;
      pill.current.style.transform = `translateX(${on.offsetLeft + 4}px)`;
    };
    place();
    // the buttons change size when the web fonts arrive and when the bar folds on a phone
    const ro = new ResizeObserver(place);
    seg.current?.querySelectorAll('button').forEach((b) => ro.observe(b));
    void document.fonts?.ready.then(place);
    return () => ro.disconnect();
  }, [topDown]);

  const view = (top: boolean) => {
    const st = useStore.getState();
    // a phone shows only the current view: pressing it switches to the other one
    const want = matchMedia(PHONE).matches ? !st.topDown : top;
    if (want !== st.topDown) st.toggleTop();
    requestAnimationFrame(() => seg.current?.querySelector<HTMLElement>('button[aria-pressed="true"]')?.focus());
  };

  return (
    <>
      {own && (
        <button className="ex-tb" id="ex-edit-plan" type="button" aria-label="Edit plan" onClick={() => void import('../import/plan.ts').then((m) => {
          m.editPlan();
          // this button leaves with the simulator's bar: focus goes on to the plan
          focusOnScreen(PLAN_SCREEN);
        })}>
          <T.Edit />
          <span className="ex-lbl">Edit plan</span>
        </button>
      )}
      <button className="ex-tb" id="ex-inside-btn" type="button" aria-expanded={layer === 'inside'} aria-controls="ex-layer" aria-label={`Who's inside: ${who.toLowerCase()}`} onClick={() => toggleLayer('inside')}>
        <X.People />
        <span className={loaded ? 'ex-lbl' : 'ex-lbl wait'}>{who}</span>
      </button>
      <button className="ex-tb" id="ex-auto-btn" type="button" aria-pressed={director} aria-label="Auto camera" onClick={() => useStore.getState().setDirector(!director)}>
        <X.Camera />
        <span className="ex-lbl">Auto camera</span>
        <i className="lamp" aria-hidden="true" />
      </button>
      <div className="ex-seg" role="group" aria-label="View" ref={seg}>
        <i className="ex-pill" aria-hidden="true" ref={pill} />
        <button type="button" data-v="3d" aria-pressed={!topDown} onClick={() => view(false)}>3D</button>
        <button type="button" data-v="top" aria-pressed={topDown} onClick={() => view(true)}>Top</button>
      </div>
    </>
  );
}
