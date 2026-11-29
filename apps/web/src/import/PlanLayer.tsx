/**
 * The plan's floating layer (a drawer, or a bottom sheet on a phone), in the shell's one layer: the building's name,
 * who's inside, the rooms / exits / doors it found (rename, people, the main exit, open / closed / fire door, remove),
 * Download .json and Another plan, and, behind "Plan didn't read well?", the wall threshold and Invert.
 */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { PRESET_IDS } from '@exitus/model';
import { T, X } from '../shell/icons.tsx';
import { WHO } from '../shell/words.ts';
import type { ListKey } from './logic.ts';
import {
  closePlanLayer,
  commitName,
  commitRename,
  download,
  finishRead,
  goEmpty,
  liveRename,
  previewRead,
  removeItem,
  setDoor,
  setMain,
  setName,
  setPeople,
  setPreset,
  stepPeople,
  usePlan,
} from './plan.ts';

const TABS: { k: ListKey; label: string }[] = [
  { k: 'rooms', label: 'Rooms' },
  { k: 'exits', label: 'Exits' },
  { k: 'doors', label: 'Doors' },
];
const EMPTY: Record<ListKey, string> = {
  rooms: 'No rooms yet. Pick Room and tap inside one.',
  exits: 'No exits yet. Pick Exit and draw across an opening.',
  doors: 'No doors yet. Pick Door and draw across a doorway.',
};
const TINT = ['#9046FF', '#C59EFF'];

export function PlanLayer() {
  const name = usePlan((s) => s.name);
  const doc = usePlan((s) => s.doc);
  const tab = usePlan((s) => s.tab);
  const rdOpen = usePlan((s) => s.rdOpen);
  const model = usePlan((s) => !!s.raster?.model);
  const blank = usePlan((s) => !!s.plan?.blank);
  const layerFocus = usePlan((s) => s.layerFocus);
  const body = useRef<HTMLDivElement>(null);
  const dl = useRef<HTMLButtonElement>(null);

  // opened on a row (a click on the plan, a figure) or on the reading settings: focus goes there
  useEffect(() => {
    if (!layerFocus) return;
    const id = requestAnimationFrame(() => {
      const box = body.current;
      if (!box) return;
      let el: HTMLElement | null = null;
      if (layerFocus.id) el = box.querySelector<HTMLElement>(`.plan-row[data-id="${CSS.escape(layerFocus.id)}"]`);
      else if (layerFocus.reading) el = box.querySelector<HTMLElement>('#plan-rd');
      if (el) {
        reveal(box, el);
        if (layerFocus.id && !matchMedia('(prefers-reduced-motion: reduce)').matches)
          el.animate([{ background: 'rgba(197, 158, 255, 0.16)' }, { background: 'rgba(197, 158, 255, 0.16)', offset: 0.3 }, { background: 'transparent' }], { duration: 900 });
        el.querySelector<HTMLElement>(layerFocus.reading ? 'input' : 'input, button')?.focus({ preventScroll: true });
      }
      usePlan.setState({ layerFocus: null });
    });
    return () => cancelAnimationFrame(id);
  }, [layerFocus]);

  if (!doc) return null;
  const S = doc.S;
  return (
    <>
      <div className="ex-lh plan-lh">
        <input
          className="plan-bname"
          id="plan-bname"
          value={name}
          maxLength={40}
          autoComplete="off"
          spellCheck={false}
          aria-label="Building name"
          onChange={(e) => setName(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitName();
          }}
        />
        <button className="ex-ib" type="button" aria-label="Close" onClick={() => closePlanLayer(true)}>
          <X.Close />
        </button>
      </div>
      <div className="ex-lb plan-lb" ref={body}>
        <p className="plan-k" id="plan-who-l">Who’s inside</p>
        <Who />
        <Tabs counts={{ rooms: S.rooms.length, exits: S.exits.length, doors: S.doors.length }} tab={tab} />
        <Items tab={tab} />
        <div className="plan-foot">
          <button
            ref={dl}
            type="button"
            className="ex-btn line plan-sm"
            id="plan-dl"
            disabled={!model}
            onClick={() => {
              if (!download() && dl.current && !matchMedia('(prefers-reduced-motion: reduce)').matches) dl.current.animate([{ transform: 'translateX(-4px)' }, { transform: 'translateX(4px)' }, { transform: 'none' }], { duration: 300 });
            }}
          >
            Download .json
          </button>
          <button
            type="button"
            className="ex-btn line plan-sm"
            id="plan-another"
            onClick={() => {
              closePlanLayer();
              goEmpty();
              requestAnimationFrame(() => document.getElementById('plan-file')?.focus());
            }}
          >
            Another plan
          </button>
        </div>
        {!blank && (
          <>
            <button
              type="button"
              className="plan-disc"
              id="plan-disc"
              aria-expanded={rdOpen}
              aria-controls="plan-rd"
              onClick={() => {
                usePlan.setState({ rdOpen: !rdOpen });
                if (!rdOpen) requestAnimationFrame(() => body.current && reveal(body.current, document.getElementById('plan-rd')!));
              }}
            >
              Plan didn’t read well?
              <X.Chevron />
            </button>
            {rdOpen && <Reading />}
          </>
        )}
      </div>
    </>
  );
}

/** Scrolls the layer's own body to an element, never the stage around it. */
function reveal(box: HTMLElement, el: HTMLElement | null) {
  if (!el) return;
  const b = box.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  if (r.top < b.top || r.bottom > b.bottom) box.scrollTop += r.top - b.top - 24;
}

function Who() {
  const preset = usePlan((s) => s.doc?.preset);
  const box = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const place = () => {
      const on = box.current?.querySelector<HTMLElement>('button[aria-pressed="true"]');
      if (!on || !pill.current) return;
      pill.current.style.width = `${on.offsetWidth}px`;
      pill.current.style.transform = `translateX(${on.offsetLeft}px)`;
    };
    place();
    const ro = new ResizeObserver(place);
    if (box.current) ro.observe(box.current);
    return () => ro.disconnect();
  }, [preset]);
  return (
    <div className="plan-seg plan-who" role="group" aria-labelledby="plan-who-l" ref={box}>
      {PRESET_IDS.map((p) => (
        <button key={p} type="button" data-p={p} aria-pressed={preset === p} onClick={() => setPreset(p)}>
          {WHO[p]}
        </button>
      ))}
      <i className="pill" aria-hidden="true" ref={pill} />
    </div>
  );
}

function Tabs({ counts, tab }: { counts: Record<ListKey, number>; tab: ListKey }) {
  const box = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const place = () => {
      const on = box.current?.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!on || !line.current) return;
      line.current.style.width = `${on.offsetWidth - 16}px`;
      line.current.style.transform = `translateX(${on.offsetLeft + 8}px)`;
    };
    place();
    const ro = new ResizeObserver(place);
    if (box.current) ro.observe(box.current);
    return () => ro.disconnect();
  }, [tab, counts.rooms, counts.exits, counts.doors]);
  const onKey = (e: KeyboardEvent) => {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    let i = TABS.findIndex((t) => t.k === tab);
    i = e.key === 'Home' ? 0 : e.key === 'End' ? 2 : (i + (e.key === 'ArrowRight' ? 1 : 2)) % 3;
    usePlan.setState({ tab: TABS[i].k });
    requestAnimationFrame(() => document.getElementById(`plan-t-${TABS[i].k}`)?.focus());
  };
  return (
    <div className="plan-tabs" role="tablist" aria-label="In this plan" ref={box} onKeyDown={onKey}>
      {TABS.map((t) => (
        <button
          key={t.k}
          type="button"
          role="tab"
          id={`plan-t-${t.k}`}
          aria-controls="plan-items"
          aria-selected={tab === t.k}
          tabIndex={tab === t.k ? 0 : -1}
          onClick={() => usePlan.setState({ tab: t.k })}
        >
          {t.label}
          <b>{counts[t.k]}</b>
        </button>
      ))}
      <i className="plan-tab-line" aria-hidden="true" ref={line} />
    </div>
  );
}

/** A door's name: the rooms it joins ("Bedroom 1 · hallway"), else its number. */
function useDoorNames() {
  const doc = usePlan((s) => s.doc);
  const raster = usePlan((s) => s.raster);
  const stroke = usePlan((s) => s.stroke);
  if (!doc) return [] as string[];
  const G = raster?.grid;
  const S = doc.S;
  const regionAt = (p: [number, number]) => {
    if (!G) return -1;
    const cx = Math.floor(p[0] / G.pxPerCell);
    const cy = Math.floor(p[1] / G.pxPerCell);
    if (cx < 0 || cy < 0 || cx >= G.w || cy >= G.h) return -1;
    return G.room[cy * G.w + cx];
  };
  const seeded = new Map<number, string>();
  for (const r of S.rooms) {
    const ri = regionAt(r.seed);
    if (ri >= 0 && !seeded.has(ri)) seeded.set(ri, r.label);
  }
  return S.doors.map((d, i) => {
    if (!G) return `Door ${i + 1}`;
    const m: [number, number] = [(d.a[0] + d.b[0]) / 2, (d.a[1] + d.b[1]) / 2];
    const horiz = Math.abs(d.b[0] - d.a[0]) >= Math.abs(d.b[1] - d.a[1]);
    const off = stroke + G.pxPerCell * 1.5;
    const names = [-1, 1]
      .map((s) => regionAt(horiz ? [m[0], m[1] + s * off] : [m[0] + s * off, m[1]]))
      .map((ri) => (ri < 0 ? null : seeded.get(ri) ?? 'hallway'))
      .filter((x): x is string => !!x);
    if (names.length === 2 && names[0] !== names[1]) return `${names[0]} · ${names[1]}`;
    return names[0] ?? `Door ${i + 1}`;
  });
}

function Items({ tab }: { tab: ListKey }) {
  const S = usePlan((s) => s.doc?.S);
  const doorNames = useDoorNames();
  const box = useRef<HTMLDivElement>(null);
  // focus never falls to the page when the row that held it goes (Undo, Redo, a re-read)
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const out = (e: FocusEvent) => {
      if (e.relatedTarget) return;
      requestAnimationFrame(() => {
        if (document.activeElement !== document.body) return;
        (el.querySelector<HTMLElement>('.plan-row button, .plan-row input') ?? document.getElementById(`plan-t-${usePlan.getState().tab}`))?.focus({ preventScroll: true });
      });
    };
    el.addEventListener('focusout', out);
    return () => el.removeEventListener('focusout', out);
  }, []);
  if (!S) return null;
  const hover = (id: string | null) => usePlan.setState({ hover: id ? { key: tab, id } : null });
  /** Remove a row: focus goes to the next row's remove (else the one before, else the tab), and the toast offers Undo. */
  const remove = (id: string) => {
    const list = S[tab] as { id: string }[];
    const i = list.findIndex((x) => x.id === id);
    const next = list[i + 1] ?? list[i - 1];
    removeItem(tab, id);
    requestAnimationFrame(() => (next ? document.querySelector<HTMLElement>(`.plan-row[data-id="${CSS.escape(next.id)}"] .plan-rm`) : document.getElementById(`plan-t-${tab}`))?.focus());
  };
  const list = S[tab];
  return (
    <div className="plan-items" id="plan-items" role="tabpanel" aria-labelledby={`plan-t-${tab}`} ref={box} onMouseLeave={() => !box.current?.contains(document.activeElement) && hover(null)}>
      {!list.length && <p className="plan-empty">{EMPTY[tab]}</p>}
      {tab === 'rooms' &&
        S.rooms.map((r, i) => (
          <div key={r.id} className="plan-row" data-id={r.id} onMouseEnter={() => hover(r.id)} onFocus={() => hover(r.id)}>
            <i className="sw" style={{ ['--c' as string]: TINT[i % 2] }} aria-hidden="true" />
            <NameInput kind="rooms" id={r.id} value={r.label} label={`Room ${i + 1} name`} />
            <div className="plan-stp">
              <button type="button" className="ex-ib dec" aria-label={`One fewer person in ${r.label}`} disabled={r.occupants <= 0} onClick={() => stepPeople(r.id, -1)}>
                <T.Minus />
              </button>
              <PeopleInput id={r.id} value={r.occupants} label={`People in ${r.label}`} />
              <button type="button" className="ex-ib inc" aria-label={`One more person in ${r.label}`} onClick={() => stepPeople(r.id, 1)}>
                <T.Plus />
              </button>
            </div>
            <button type="button" className="ex-ib plan-rm" aria-label={`Remove ${r.label}`} onClick={() => remove(r.id)}>
              <X.Close />
            </button>
          </div>
        ))}
      {tab === 'exits' &&
        S.exits.map((e, i) => (
          <div key={e.id} className="plan-row" data-id={e.id} onMouseEnter={() => hover(e.id)} onFocus={() => hover(e.id)}>
            <button type="button" className="plan-star" aria-pressed={e.isMain} aria-label={`${e.name}: main entrance`} onClick={() => setMain(e.id)}>
              <T.Main />
            </button>
            <NameInput kind="exits" id={e.id} value={e.name} label={`Exit ${i + 1} name`} />
            <button type="button" className="ex-ib plan-rm" aria-label={`Remove ${e.name}`} onClick={() => remove(e.id)}>
              <X.Close />
            </button>
          </div>
        ))}
      {tab === 'doors' &&
        S.doors.map((d, i) => (
          <div key={d.id} className="plan-row door" data-id={d.id} onMouseEnter={() => hover(d.id)} onFocus={() => hover(d.id)}>
            <span className="dn">
              {doorNames[i]}
              <small>{i + 1}</small>
            </span>
            <button type="button" className="ex-ib plan-rm" aria-label={`Remove door ${i + 1}, ${doorNames[i]}`} onClick={() => remove(d.id)}>
              <X.Close />
            </button>
            <div className="plan-seg" role="group" aria-label={`Door ${i + 1}, ${doorNames[i]}`}>
              <button type="button" aria-pressed={d.open} onClick={() => setDoor(d.id, 'open')}>Open</button>
              <button type="button" aria-pressed={!d.open} onClick={() => setDoor(d.id, 'closed')}>Closed</button>
              <button type="button" className="fire" aria-pressed={d.kind === 'fire'} onClick={() => setDoor(d.id, 'fire')}>Fire door</button>
            </div>
          </div>
        ))}
    </div>
  );
}

/** A name shows on the plan as it is typed; the rename is one Undo step once the field is left (or Enter). */
function NameInput({ kind, id, value, label }: { kind: 'rooms' | 'exits'; id: string; value: string; label: string }) {
  const before = useRef<unknown[] | null>(null);
  const done = () => {
    if (!before.current) return;
    commitRename(kind, id, before.current);
    before.current = usePlan.getState().doc?.S[kind] ?? null;
  };
  return (
    <input
      className="plan-in nm"
      value={value}
      maxLength={40}
      autoComplete="off"
      aria-label={label}
      onFocus={() => (before.current = usePlan.getState().doc?.S[kind] ?? null)}
      onChange={(e) => liveRename(kind, id, e.target.value)}
      onBlur={() => {
        done();
        before.current = null;
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') done();
      }}
    />
  );
}

function PeopleInput({ id, value, label }: { id: string; value: number; label: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    setPeople(id, Number(draft));
    setDraft(null);
  };
  return (
    <input
      className="plan-in num"
      type="text"
      inputMode="numeric"
      value={draft ?? String(value)}
      aria-label={label}
      onChange={(e) => setDraft(e.target.value.replace(/[^\d]/g, '').slice(0, 4))}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
      }}
    />
  );
}

/** "Plan didn't read well?": read the drawing again with another wall threshold, or inverted. One Undo step each. */
function Reading() {
  const threshold = usePlan((s) => s.doc?.threshold ?? 128);
  const invert = usePlan((s) => !!s.doc?.invert);
  const dark = usePlan((s) => (s.doc?.dark ?? 0) > 0.6);
  const [v, setV] = useState(threshold);
  const range = useRef<HTMLInputElement>(null);
  const timer = useRef(0);
  useEffect(() => setV(threshold), [threshold]);
  // the native change event: the slider was let go (or a key settled it), so the read becomes one entry
  useEffect(() => {
    const el = range.current;
    if (!el) return;
    const done = () => {
      clearTimeout(timer.current);
      previewRead({ threshold: Number(el.value) });
      finishRead();
    };
    el.addEventListener('change', done);
    return () => el.removeEventListener('change', done);
  }, []);
  return (
    <div className="plan-rd" id="plan-rd">
      <label className="plan-sl">
        Wall threshold
        <input
          ref={range}
          type="range"
          min={10}
          max={245}
          value={v}
          style={{ ['--pct' as string]: `${((v - 10) / 235) * 100}%` }}
          onChange={(e) => {
            const t = Number(e.target.value);
            setV(t);
            clearTimeout(timer.current);
            timer.current = window.setTimeout(() => previewRead({ threshold: t }), 120);
          }}
        />
        <output>{v}</output>
      </label>
      <div>
        <button
          type="button"
          className="ex-btn line plan-sm"
          id="plan-invert"
          aria-pressed={invert}
          onClick={() => {
            previewRead({ invert: !invert });
            finishRead();
          }}
        >
          Invert
        </button>
      </div>
      {dark && <p className="plan-note">Most of this reads as wall. A dark drawing with light lines needs Invert.</p>}
    </div>
  );
}
