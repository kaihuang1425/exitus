/**
 * Your plan: a three-step flow on one stage. 01 Drop it in (upload or a sample; errors said in place). 02 What it found
 * (the drawing drops in, a beam traces the walls, rooms fill, doors pop, exits glow, and the four figures count up).
 * 03 Fix and run (a tool strip floating on the plan, checks tied to the room they name, the plan layer). The plan is
 * the page; around it, the top bar, the tool strip, and one floating layer at a time.
 */
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { Layer } from '../shell/Layer.tsx';
import { Toast } from '../shell/Toast.tsx';
import { T, X } from '../shell/icons.tsx';
import { useUi } from '../shell/ui.ts';
import { takePlan } from './handoff.ts';
import { figureWords, figuresOf, isEstimate, parseLength, wideText, widthM, type Check, type Tool } from './logic.ts';
import {
  SAMPLES,
  applyScale,
  backToPlan,
  closePlanLayer,
  closeScale,
  focusCheck,
  hintText,
  loadFile,
  loadSample,
  openPlanLayer,
  openSaved,
  openScale,
  planFx,
  redo,
  reduced,
  savedPlan,
  setBrush,
  setTool,
  undo,
  usePlan,
} from './plan.ts';
import { PlanLayer } from './PlanLayer.tsx';
import { PlanView } from './view.ts';

let handoffChecked = false;
const ACCEPT = '.png,.jpg,.jpeg,.pdf,.json,image/png,image/jpeg,application/pdf,application/json';

export function usePhone() {
  const [phone, setPhone] = useState(() => matchMedia('(max-width: 760px)').matches);
  useEffect(() => {
    const m = matchMedia('(max-width: 760px)');
    const on = () => setPhone(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return phone;
}
const shake = (el: Element | null | undefined) => {
  if (el && !reduced()) el.animate([{ transform: 'none' }, { transform: 'translateX(-4px)' }, { transform: 'translateX(4px)' }, { transform: 'translateX(-3px)' }, { transform: 'translateX(2px)' }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(0.36, 0.07, 0.19, 0.97)' });
};
const focusPlan = () => document.getElementById('plan-cv')?.focus({ preventScroll: true });

export default function ImportEditor() {
  const phase = usePlan((s) => s.phase);
  const tool = usePlan((s) => s.tool);
  const name = usePlan((s) => s.name);
  const doc = usePlan((s) => s.doc);
  const label = usePlan((s) => s.label);
  const layer = useUi((s) => s.layer);
  const full = useUi((s) => s.full);
  const [over, setOver] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const view = useRef<PlanView | null>(null);

  useEffect(() => {
    const v = new PlanView(stage.current!, cv.current!, labels.current!);
    view.current = v;
    return () => {
      v.destroy();
      view.current = null;
    };
  }, []);

  // a plan dropped on the landing page opens here, once
  useEffect(() => {
    if (handoffChecked) return;
    handoffChecked = true;
    void takePlan().then((f) => f && loadFile(f));
  }, []);

  // keys: Undo / Redo anywhere but a text field; Escape lets go of one thing at a time
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        const t = e.target as HTMLInputElement | null;
        if (t?.tagName === 'INPUT' && t.type !== 'range') return;
        if (usePlan.getState().phase !== 'edit') return;
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const st = usePlan.getState();
      if (st.scalePop) {
        closeScale();
        focusPlan();
        return;
      }
      if (view.current?.abort()) return;
      if (useUi.getState().layer === 'plan') return closePlanLayer(true);
      if (st.focusKey) usePlan.setState({ focusKey: null });
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  // a file dragged anywhere over the page: the stage says where to drop it
  useEffect(() => {
    let depth = 0;
    const has = (e: DragEvent) => !!e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
    const enter = (e: DragEvent) => {
      if (!has(e)) return;
      e.preventDefault();
      depth++;
      setOver(true);
    };
    const overFn = (e: DragEvent) => {
      if (!has(e)) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = 'copy';
      setOver(true);
    };
    const leave = (e: DragEvent) => {
      if (!has(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth || !e.relatedTarget) setOver(false);
    };
    const drop = (e: DragEvent) => {
      if (!has(e)) return;
      e.preventDefault();
      depth = 0;
      setOver(false);
      void loadFile(e.dataTransfer!.files[0]);
    };
    addEventListener('dragenter', enter);
    addEventListener('dragover', overFn);
    addEventListener('dragleave', leave);
    addEventListener('drop', drop);
    return () => {
      removeEventListener('dragenter', enter);
      removeEventListener('dragover', overFn);
      removeEventListener('dragleave', leave);
      removeEventListener('drop', drop);
    };
  }, []);

  const summary = useMemo(() => (doc && phase !== 'empty' ? PlanView.summary(name, doc.S, doc.widthLine, isEstimate(doc.auto, doc.S.scale)) : 'Floor plan'), [doc, name, phase]);
  const cls = ['plan-stage'];
  if (over) cls.push('over');
  if (layer === 'plan') cls.push('has-layer');
  if (layer === 'plan' && full) cls.push('sheet-full');
  return (
    <main className="plan-main" id="ex-main">
      <div className={cls.join(' ')} ref={stage} data-phase={phase} data-tool={tool}>
        <canvas id="plan-cv" className="plan-cv" ref={cv} tabIndex={0} role="img" aria-label={summary} />
        <div className="plan-labels" ref={labels} aria-hidden="true" />
        <ScaleLabel />
        {phase === 'empty' && <Drop />}
        <p className="plan-over" aria-hidden="true">Drop it here</p>
        <p className="plan-reading" hidden={phase !== 'reading'}>Reading {label}…</p>
        <Figures />
        <Checks />
        <ScalePop />
        <Dock />
        <Layer plan={<PlanLayer />} />
        <Toast />
        <Live />
      </div>
    </main>
  );
}

/** What the screen says to screen readers: each step, each check, Undo. */
function Live() {
  const say = usePlan((s) => s.say);
  const [text, setText] = useState('');
  useEffect(() => {
    setText('');
    const id = setTimeout(() => setText(say.text), 30);
    return () => clearTimeout(id);
  }, [say]);
  return <p className="ex-sr" aria-live="polite" id="plan-live">{text}</p>;
}

/* ---------------- 01 drop it in ---------------- */

function Drop() {
  const error = usePlan((s) => s.error);
  const doc = usePlan((s) => s.doc);
  const name = usePlan((s) => s.name);
  const saved = useMemo(() => (doc ? null : savedPlan()), [doc]);
  const box = useRef<HTMLDivElement>(null);
  const sec = useRef<HTMLElement>(null);
  useEffect(() => {
    if (error) shake(box.current);
  }, [error]);
  // this step leaves once a plan is chosen (a sample, a file, "Back to …"): the control that was pressed goes with it,
  // so focus moves on to the plan (asked just before the step is taken down, while it can still be seen to hold focus).
  // Only when the step really leaves: React also runs this clean-up when it re-mounts the same step (StrictMode does,
  // a frame later), and then focus belongs where it is.
  useLayoutEffect(() => {
    const el = sec.current;
    return () => {
      if (usePlan.getState().phase !== 'empty' && el?.contains(document.activeElement)) focusPlan();
    };
  }, []);
  return (
    <section className="plan-drop" aria-labelledby="plan-drop-h" ref={sec}>
      <div className="plan-drop-in" ref={box}>
        <h1 id="plan-drop-h">
          Drop in your floor plan. <span className="turn">It finds the rooms, doors and exits.</span>
        </h1>
        <div className="plan-drop-act">
          <label className="ex-btn pri plan-file">
            Upload floor plan <span className="arr" aria-hidden="true">↑</span>
            <input
              type="file"
              id="plan-file"
              accept={ACCEPT}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                void loadFile(f);
              }}
            />
          </label>
          <div className="plan-samples">
            {SAMPLES.map((s) => (
              <button key={s.id} type="button" className="plan-sample" data-sample={s.id} onClick={() => void loadSample(s.id)}>
                <Thumb id={s.id} />
                <span>{s.name}</span>
              </button>
            ))}
          </div>
        </div>
        {(doc || saved) && (
          <button type="button" className="ex-btn line plan-back-plan" id="plan-back-plan" onClick={() => (doc ? backToPlan() : openSaved())}>
            <X.Back />
            Back to {doc ? name : saved!.name}
          </button>
        )}
        {error && (
          <p className="plan-err" role="alert">
            <i aria-hidden="true" />
            <span>{error}</span>
          </p>
        )}
        <p className="plan-fine">It never leaves your device.</p>
      </div>
    </section>
  );
}

/** A sample drawing's thumbnail: its ink in lilac. */
function Thumb({ id }: { id: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const img = new Image();
    img.src = `${import.meta.env.BASE_URL}samples/${id}/plan.png`;
    let live = true;
    img
      .decode()
      .then(() => {
        const c = ref.current;
        if (!live || !c) return;
        const t = document.createElement('canvas');
        t.width = img.naturalWidth;
        t.height = img.naturalHeight;
        const tg = t.getContext('2d', { willReadFrequently: true })!;
        tg.drawImage(img, 0, 0);
        const im = tg.getImageData(0, 0, t.width, t.height);
        for (let i = 0; i < im.data.length; i += 4) {
          const v = im.data[i];
          im.data[i] = 197;
          im.data[i + 1] = 158;
          im.data[i + 2] = 255;
          im.data[i + 3] = 255 - v;
        }
        tg.putImageData(im, 0, 0);
        const g = c.getContext('2d')!;
        const s = Math.min((c.width - 16) / t.width, (c.height - 16) / t.height);
        g.drawImage(t, (c.width - t.width * s) / 2, (c.height - t.height * s) / 2, t.width * s, t.height * s);
      })
      .catch(() => {
        /* a thumbnail is a nicety */
      });
    return () => {
      live = false;
    };
  }, [id]);
  return <canvas ref={ref} width={112} height={80} aria-hidden="true" />;
}

/* ---------------- 02 what it found: four figures, counting up as their part lands ---------------- */

function useFigure(value: number | null, plus: boolean) {
  const prev = useRef(value);
  const [fx, setFx] = useState<{ key: number; plus: { id: number; n: number }[] }>({ key: 0, plus: [] });
  useEffect(() => {
    const was = prev.current;
    prev.current = value;
    if (value == null || was == null || value === was || reduced()) return;
    if (!plus && value < was) return;
    const id = performance.now() + Math.random();
    setFx((f) => ({ key: f.key + 1, plus: plus ? [...f.plus.slice(-2), { id, n: value - was }] : f.plus }));
    if (plus) setTimeout(() => setFx((f) => ({ ...f, plus: f.plus.filter((p) => p.id !== id) })), 900);
  }, [value, plus]);
  return fx;
}

function Fig({ k, value, text, caption, plus, onClick, label }: { k: string; value: number | null; text: string; caption: string; plus: boolean; onClick(): void; label: string }) {
  const fx = useFigure(value, plus);
  return (
    <button type="button" className={`plan-fs${k === 'exits' ? ' ex' : ''}`} data-fig={k} onClick={onClick} aria-label={label}>
      <b key={fx.key} className={fx.key ? 'ex-pop' : ''}>{text}</b>
      <span>{caption}</span>
      {fx.plus.map((p) => (
        <i key={p.id} className={`ex-plus${p.n < 0 ? ' neg' : ''}`} aria-hidden="true">
          {p.n > 0 ? `+${p.n}` : `−${-p.n}`}
        </i>
      ))}
    </button>
  );
}

function Figures() {
  const phase = usePlan((s) => s.phase);
  const doc = usePlan((s) => s.doc);
  const shown = usePlan((s) => s.shown);
  if (!doc || (phase !== 'reveal' && phase !== 'edit')) return <div className="plan-hud" hidden />;
  const f = figuresOf(doc.S, doc.widthLine);
  const est = isEstimate(doc.auto, doc.S.scale);
  const edit = phase === 'edit';
  const v = edit ? f : { ...f, rooms: shown.rooms, doors: shown.doors, exits: shown.exits };
  const w = widthM(doc.S, doc.widthLine);
  const k = edit ? 1 : shown.wideK;
  const wv = w == null ? null : w * (1 - (1 - k) ** 3);
  const wt = edit ? wideText(w, est) : w == null ? (k > 0 ? '? m' : '0 m') : wideText(wv, est && k > 0);
  const words = figureWords(f);
  const live = edit;
  return (
    <div className="plan-hud" role="group" aria-label="What it found">
      <Fig k="rooms" value={v.rooms} text={String(v.rooms)} caption={words.rooms} plus={live} label={`${v.rooms} ${words.rooms}. Show them`} onClick={() => openPlanLayer({ tab: 'rooms' })} />
      <Fig k="doors" value={v.doors} text={String(v.doors)} caption={words.doors} plus={live} label={`${v.doors} ${words.doors}. Show them`} onClick={() => openPlanLayer({ tab: 'doors' })} />
      <Fig k="exits" value={v.exits} text={String(v.exits)} caption={words.exits} plus={live} label={`${v.exits} ${words.exits}. Show them`} onClick={() => openPlanLayer({ tab: 'exits' })} />
      <Fig
        k="wide"
        value={edit ? w : k >= 1 ? w : null}
        text={wt}
        caption="wide"
        plus={false}
        label={`${wt.replace('≈', 'about ')} wide. Set the scale`}
        onClick={() => setTool('scale', { hint: true, force: true })}
      />
    </div>
  );
}

/** The width along the building's top edge: click to retype it in place. Placed by the canvas each frame. */
function ScaleLabel() {
  const doc = usePlan((s) => s.doc);
  const phase = usePlan((s) => s.phase);
  const t = doc ? wideText(widthM(doc.S, doc.widthLine), isEstimate(doc.auto, doc.S.scale)) : '';
  return (
    <div className="plan-scale-wrap" id="plan-scale-wrap" style={{ visibility: 'hidden' }}>
      <button type="button" className="plan-scale-l" disabled={phase !== 'edit'} aria-label={`Building width ${t.replace('≈', 'about ')}. Retype it`} onClick={() => openScale({ mode: 'width' })}>
        <span>{t}</span>
      </button>
    </div>
  );
}

/** The scale, typed in place: any decimal, in metres or feet. */
function ScalePop() {
  const pop = usePlan((s) => s.scalePop);
  const doc = usePlan((s) => s.doc);
  const [v, setV] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const was = useRef(false);
  useEffect(() => {
    if (pop) {
      setV('');
      requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
    } else if (was.current && document.activeElement === document.body) focusPlan();
    was.current = !!pop;
  }, [pop]);
  if (!pop || !doc) return null;
  const w = widthM(doc.S, doc.widthLine);
  const width = pop.mode === 'width';
  return (
    <form
      ref={form}
      id="plan-scale-pop"
      className="plan-scale-pop"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const unit = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'ft' ? 'ft' : 'm';
        const m = parseLength(v, unit);
        if (m == null) {
          shake(form.current);
          input.current?.focus({ preventScroll: true });
          return;
        }
        applyScale(m);
        focusPlan();
      }}
    >
      <input
        ref={input}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        value={v}
        onChange={(e) => setV(e.target.value)}
        placeholder={width ? (w ? String(Math.round(w * 10) / 10) : 'Width') : 'Length'}
        aria-label={width ? 'Building width' : 'Real length of this line'}
      />
      <button type="submit" className="u m" value="m" aria-label="Set in metres">m</button>
      <button type="submit" className="u" value="ft" aria-label="Set in feet">ft</button>
    </form>
  );
}

/* ---------------- checks: pills tied to the room they name ---------------- */

type Pill = { c: Check; state: 'live' | 'done' | 'gone' };

/** The pills on screen: a fixed check ticks green, then leaves; one that comes back is live again. */
function usePills(checks: Check[], gen: number, active: boolean): Pill[] {
  const [list, setList] = useState<Pill[]>([]);
  const cur = useRef<Pill[]>([]);
  const timers = useRef(new Map<string, number>());
  const seen = useRef({ gen, active });
  const put = (next: Pill[]) => {
    cur.current = next;
    setList(next);
  };
  useEffect(() => {
    const restart = seen.current.gen !== gen || seen.current.active !== active;
    seen.current = { gen, active };
    if (restart || !active) {
      for (const t of timers.current.values()) clearTimeout(t);
      timers.current.clear();
      return put(active ? checks.map((c) => ({ c, state: 'live' })) : []);
    }
    const byKey = new Map(checks.map((c) => [c.key, c]));
    for (const c of checks) {
      const t = timers.current.get(c.key);
      if (t) {
        clearTimeout(t);
        timers.current.delete(c.key);
      }
    }
    // every pill keeps its place: a fixed one ticks green where it stood; new ones come in at their rank
    const next: Pill[] = [];
    const placed = new Set<string>();
    for (const p of cur.current) {
      const c = byKey.get(p.c.key);
      if (c) {
        next.push({ c, state: 'live' });
        placed.add(c.key);
        continue;
      }
      if (p.state === 'live') {
        // fixed: a green tick, its room flashes, then it goes
        if (p.c.at) planFx.emit({ kind: 'cleared', at: p.c.at });
        usePlan.setState({ say: { text: 'Fixed.', n: usePlan.getState().say.n + 1 }, ...(usePlan.getState().focusKey === p.c.key ? { focusKey: null } : {}) });
        const key = p.c.key;
        const r = reduced();
        timers.current.set(
          key,
          window.setTimeout(() => {
            put(cur.current.map((x) => (x.c.key === key && x.state === 'done' ? { ...x, state: 'gone' } : x)));
            timers.current.set(
              key,
              window.setTimeout(() => {
                timers.current.delete(key);
                const had = document.activeElement?.closest(`.plan-chk[data-key="${CSS.escape(key)}"]`);
                put(cur.current.filter((x) => !(x.c.key === key && x.state !== 'live')));
                if (had) requestAnimationFrame(focusPlan);
              }, r ? 0 : 260),
            );
          }, r ? 700 : 950),
        );
        next.push({ ...p, state: 'done' });
      } else next.push(p);
    }
    checks.forEach((c, i) => {
      if (placed.has(c.key)) return;
      // a new check goes in before the first live one it outranks (blockers first, as the reader lists them)
      const after = checks.slice(i + 1).map((x) => x.key);
      const at = next.findIndex((p) => p.state === 'live' && after.includes(p.c.key));
      next.splice(at < 0 ? next.length : at, 0, { c, state: 'live' });
    });
    put(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checks, gen, active]);
  useEffect(() => () => {
    for (const t of timers.current.values()) clearTimeout(t);
  }, []);
  return list;
}

function Checks() {
  const phase = usePlan((s) => s.phase);
  const checks = usePlan((s) => s.checks);
  const gen = usePlan((s) => s.gen);
  const focusKey = usePlan((s) => s.focusKey);
  const needRead = usePlan((s) => !!s.doc && !!s.plan && !s.plan.blank && (!s.doc.auto || s.doc.dark > 0.6));
  const layerOpen = useUi((s) => s.layer === 'plan');
  const phone = usePhone();
  const pills = usePills(checks, gen, phase === 'edit');
  const live = pills.filter((p) => p.state === 'live');
  const bad = live.some((p) => p.c.block);
  return (
    <div className="plan-checks" role="group" aria-label="Checks" hidden={phase !== 'edit'}>
      {phone && layerOpen && live.length > 0 && (
        <button
          type="button"
          className={`plan-chk plan-sum ${bad ? 'bad' : 'warn'}`}
          aria-label={`${live.length} ${live.length === 1 ? 'check' : 'checks'}. Close the panel to see ${live.length === 1 ? 'it' : 'them'}`}
          onClick={() => {
            closePlanLayer();
            requestAnimationFrame(() => document.querySelector<HTMLElement>('.plan-chk.live:not(.plan-sum)')?.focus());
          }}
        >
          <span className="mk" aria-hidden="true">
            <T.Bang />
          </span>
          <span className="msg">
            {live.length} {live.length === 1 ? 'check' : 'checks'}
          </span>
        </button>
      )}
      {pills.map((p) => (
        <button
          key={p.c.key}
          type="button"
          data-key={p.c.key}
          className={`plan-chk ${p.c.block ? 'bad' : 'warn'} ${p.state}${focusKey === p.c.key && p.state === 'live' ? ' on' : ''}`}
          aria-label={p.state === 'live' ? undefined : `Fixed: ${p.c.message}`}
          onClick={() => p.state === 'live' && focusCheck(p.c)}
          onMouseEnter={() => p.c.at && usePlan.setState({ hoverAt: p.c.at })}
          onMouseLeave={() => usePlan.setState({ hoverAt: null })}
        >
          <span className="mk" aria-hidden="true">
            <span className="glyph">{p.c.block ? <T.Bang /> : <T.Ask />}</span>
            <svg className="tick" viewBox="0 0 24 24">
              <path d="M5 12.5l4.2 4.2L19 7" />
            </svg>
          </span>
          <span className="msg">{p.c.message}</span>
        </button>
      ))}
      {needRead && (
        <button type="button" className="plan-chk warn read" id="plan-read-pill" onClick={() => openPlanLayer({ reading: true })}>
          <span className="mk" aria-hidden="true">
            <span className="glyph">
              <T.Ask />
            </span>
          </span>
          <span className="msg">Plan didn’t read well?</span>
        </button>
      )}
    </div>
  );
}

/* ---------------- 03 fix and run: the tool strip, floating on the plan ---------------- */

const TOOLS: { t: Tool; label: string; Icon: () => ReactElement; desk?: boolean }[] = [
  { t: 'wall', label: 'Paint wall', Icon: T.Wall },
  { t: 'erase', label: 'Erase wall', Icon: T.Erase, desk: true },
  { t: 'door', label: 'Door', Icon: T.Door },
  { t: 'exit', label: 'Exit', Icon: T.Exit },
  { t: 'main', label: 'Main entrance', Icon: T.Main, desk: true },
  { t: 'room', label: 'Room', Icon: T.Room },
  { t: 'scale', label: 'Scale', Icon: T.Scale },
];

function Dock() {
  const phase = usePlan((s) => s.phase);
  const tool = usePlan((s) => s.tool);
  const hint = usePlan((s) => s.hint);
  const brush = usePlan((s) => s.brush);
  const wallMode = usePlan((s) => s.wallMode);
  const exitMode = usePlan((s) => s.exitMode);
  const past = usePlan((s) => s.hist.past.length);
  const future = usePlan((s) => s.hist.future.length);
  const phone = usePhone();
  const dock = useRef<HTMLDivElement>(null);
  const undoB = useRef<HTMLButtonElement>(null);
  const redoB = useRef<HTMLButtonElement>(null);
  // the toast sits above the dock, whatever it holds
  useLayoutEffect(() => {
    const el = dock.current;
    if (!el) return;
    const put = () => el.parentElement?.style.setProperty('--plan-dock-h', `${el.offsetHeight}px`);
    put();
    const ro = new ResizeObserver(put);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Undo or Redo can't keep focus once there is nothing left to undo: it moves to the other, else the plan
  useEffect(() => {
    const a = document.activeElement;
    if (a === undoB.current && !past) (future ? redoB.current : document.getElementById('plan-cv'))?.focus();
    if (a === redoB.current && !future) (past ? undoB.current : document.getElementById('plan-cv'))?.focus();
  }, [past, future]);
  const wallish = tool === 'wall' || tool === 'erase';
  const exitish = phone && (tool === 'exit' || tool === 'main');
  const pressed = (t: Tool) => t === tool || (phone && ((t === 'wall' && tool === 'erase') || (t === 'exit' && tool === 'main')));
  const pick = (t: Tool) => {
    if (phone && t === 'wall') t = wallMode;
    if (phone && t === 'exit') t = exitMode;
    setTool(t, { hint: true });
  };
  return (
    <div className="plan-dock" ref={dock} hidden={phase !== 'edit'}>
      {hint && (
        <p className="plan-hint" key={hint}>
          <span className="plan-tap" aria-hidden="true">
            <i />
          </span>
          <span>{hintText(hint)}</span>
        </p>
      )}
      {(wallish || exitish) && (
        <div className="plan-opts">
          {phone && wallish && (
            <Seg label="Wall" value={tool} options={[['wall', 'Paint'], ['erase', 'Erase']]} onPick={(t) => setTool(t, { hint: true })} />
          )}
          {exitish && (
            <Seg label="Exit" value={tool} options={[['exit', 'Exit'], ['main', 'Main entrance']]} onPick={(t) => setTool(t, { hint: true })} />
          )}
          {wallish && (
            <label className={`plan-brush${tool === 'erase' ? ' erase' : ''}`}>
              <span className="bp" aria-hidden="true">
                <i style={{ ['--d' as string]: `${Math.max(4, Math.min(28, brush * 0.7 + 3))}px` }} />
              </span>
              <input
                type="range"
                min={1}
                max={40}
                value={brush}
                aria-label="Brush size"
                aria-valuetext={`${brush} px`}
                style={{ ['--pct' as string]: `${((brush - 1) / 39) * 100}%` }}
                onChange={(e) => setBrush(Number(e.target.value))}
              />
            </label>
          )}
        </div>
      )}
      <div className="plan-strip" role="toolbar" aria-label="Plan tools">
        <button type="button" className="plan-tool" data-tool="pan" data-tip="Move" aria-label="Move" aria-pressed={tool === 'pan'} onClick={() => pick('pan')}>
          <T.Pan />
        </button>
        <i className="plan-sep" aria-hidden="true" />
        {TOOLS.map(({ t, label, Icon, desk }) => (
          <Fragment key={t}>
            {t === 'door' && <i className="plan-sep" aria-hidden="true" />}
            <button type="button" className={`plan-tool${desk ? ' plan-desk' : ''}`} data-tool={t} data-tip={label} aria-label={label} aria-pressed={pressed(t)} onClick={() => pick(t)}>
              <Icon />
            </button>
          </Fragment>
        ))}
        <i className="plan-sep" aria-hidden="true" />
        <button ref={undoB} type="button" className="plan-tool" id="plan-undo" data-tip="Undo · Ctrl+Z" aria-label="Undo" aria-keyshortcuts="Control+Z" disabled={!past} onClick={undo}>
          <T.Undo />
        </button>
        <button ref={redoB} type="button" className="plan-tool" id="plan-redo" data-tip="Redo · Ctrl+Shift+Z" aria-label="Redo" aria-keyshortcuts="Control+Shift+Z" disabled={!future} onClick={redo}>
          <T.Redo />
        </button>
      </div>
    </div>
  );
}

function Seg<V extends string>({ label, value, options, onPick }: { label: string; value: string; options: [V, string][]; onPick(v: V): void }) {
  const box = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const on = box.current?.querySelector<HTMLElement>('button[aria-pressed="true"]');
    if (!pill.current) return;
    if (!on) {
      pill.current.style.width = '0px';
      return;
    }
    pill.current.style.width = `${on.offsetWidth}px`;
    pill.current.style.transform = `translateX(${on.offsetLeft}px)`;
  }, [value]);
  return (
    <div className="plan-seg" role="group" aria-label={label} ref={box}>
      {options.map(([v, t]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => onPick(v)}>
          {t}
        </button>
      ))}
      <i className="pill" aria-hidden="true" ref={pill} />
    </div>
  );
}
export { Seg };
