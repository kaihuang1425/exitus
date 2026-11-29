/**
 * The results layer, as on the board: the run (one big number that counts with the playhead, the causes, a row per
 * loss as it happens), twelve crowds at the same fire, the worst place for a fire with the fixes, and the failure
 * that says so and tries again. Every view draws what simulate/logic.ts returns.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { SIM_VERSION, fixesChanged, useStore, type HauntRound } from '../store.ts';
import { fmtTime, placeName, roomOfFireCell } from '../format.ts';
import { X, FIX_ICON } from '../shell/icons.tsx';
import { shareHash } from '../shell/links.ts';
import { closeLayer, showView, useUi, wholeBuilding } from '../shell/ui.ts';
import { fx, replay } from '../shell/fx.ts';
import { afterSummary, budgetLeft, canArm, CAUSE_COLOR, causeText, COST, countdownValue, crowdsSummary, FAIL_TITLE, FIX_NAME, groupChokepoints, lostRowsAt, one, personName, resultsView, tallyAt, worstSoFar, BUDGET } from './logic.ts';
import { armTool, fixKey, fixPlace, moveFix, removeFix } from './fixes.ts';
import { reduceMotion } from '../viewer/geo.ts';

const KINDS = ['fireDoor', 'exitSign', 'extinguisher'] as const;
const prefersReduced = () => reduceMotion || matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Twelve crowds: open the view, and run them unless this fire's are already in. */
export function startCrowds(): void {
  const s = useStore.getState();
  if (s.selectedGhost !== null || useUi.getState().focusPoint) wholeBuilding();
  s.setHoverGhost(null);
  showView('crowds');
  if (s.crowds.status === 'done' && s.haunting) return;
  void s.startHaunting(12);
}

/** The worst place for a fire: open the view, and search unless it already has. */
export function startSearch(): void {
  const s = useStore.getState();
  if (s.selectedGhost !== null || useUi.getState().focusPoint) wholeBuilding();
  s.setHoverGhost(null);
  showView('worst');
  if (s.haunt.before || s.haunt.searching) return;
  void s.summon('before');
}

export function Results() {
  const view = useUi((s) => s.view);
  const failure = useStore((s) => s.failure);
  const v = resultsView(failure, view);
  if (v === 'fail') return <FailView />;
  if (v === 'crowds') return <CrowdsView />;
  if (v === 'worst') return <WorstView />;
  return <RunView />;
}

function Head({ back, children, kicker }: { back?: boolean; children: ReactNode; kicker?: boolean }) {
  return (
    <div className={`ex-lh${back ? ' sim-back' : ''}`}>
      {back && (
        <button className="ex-ib" type="button" aria-label="Back to this run" onClick={() => { showView('run'); requestAnimationFrame(() => document.getElementById('sim-go-crowds')?.focus()); }}>
          <X.Back />
        </button>
      )}
      {kicker ? <p className="sim-kick">{children}</p> : <h2 className="ex-title">{children}</h2>}
      <button className="ex-ib" type="button" aria-label="Close" onClick={() => closeLayer({ user: true })}><X.Close /></button>
    </div>
  );
}

/* ---------- the run ---------- */

function RunView() {
  const run = useStore((s) => s.run);
  const t = useStore((s) => s.t);
  const playing = useStore((s) => s.playing);
  const compiled = useStore((s) => s.compiled);
  const ignition = useStore((s) => s.ignition);
  const selected = useStore((s) => s.selectedGhost);
  const scroll = useRef<HTMLDivElement>(null);
  // a row under the pointer that goes away (another view) leaves no tooltip behind
  useEffect(() => () => useStore.getState().setHoverGhost(null), []);
  const seen = useRef<{ run: unknown; rows: Set<number> }>({ run: null, rows: new Set() });
  const room = roomOfFireCell(compiled, run?.config.ignitionCell ?? ignition);
  const tally = run ? tallyAt(run, t) : null;
  const rows = run ? lostRowsAt(run, t) : [];
  // rows that arrive while it plays drop in; rows reached by seeking are simply there
  if (seen.current.run !== run) seen.current = { run, rows: new Set(rows) };
  const fresh = new Set(playing ? rows.filter((i) => !seen.current.rows.has(i)) : []);
  useEffect(() => {
    seen.current.rows = new Set(rows);
    if (fresh.size && scroll.current) {
      const el = scroll.current.querySelector<HTMLElement>('.sim-who.in');
      if (el) scroll.current.scrollTo({ top: el.offsetTop - scroll.current.clientHeight + el.offsetHeight + 40, behavior: prefersReduced() ? 'auto' : 'smooth' });
    }
  });
  return (
    <section className="sim-sec" aria-label="This run">
      <Head kicker>Fire in the {room}.</Head>
      <div className="ex-lb sim-scroll" ref={scroll}>
        {run && tally && (
          <>
            <h2 className={`sim-tally${tally.everyone ? ' zero' : ''}`} aria-live="off">
              {tally.everyone ? (
                <span className="sim-all">Everyone got out.</span>
              ) : (
                <>
                  <b key={tally.lost} className="ex-roll">{tally.lost}</b>
                  <span><em>of {tally.total}</em> didn't get out</span>
                </>
              )}
            </h2>
            {tally.lastOut !== null && (
              <p className="sim-lastout"><b>{fmtTime(tally.lastOut)}</b>last one out</p>
            )}
            {tally.causes.length > 0 && (
              <div className="sim-czs">
                {tally.causes.map((c, k) => (
                  <span key={c.cause} className="ex-cz sim-cz" style={{ ['--c' as string]: CAUSE_COLOR[c.cause], ['--k' as string]: k }}>
                    <i />{causeText(c.cause)} <b>{c.n}</b>
                  </span>
                ))}
              </div>
            )}
            {rows.length > 0 && (
              <ol className="sim-people" aria-label="Who didn't get out. Pick one to see where.">
                {rows.map((i) => {
                  const g = run.ghosts[i];
                  return (
                    <li key={i}>
                      <button
                        type="button"
                        className={`sim-who${fresh.has(i) ? ' in' : ''}`}
                        data-i={i}
                        aria-pressed={selected === i}
                        onClick={() => (selected === i ? wholeBuilding() : useStore.getState().focusLost(i))}
                        onPointerEnter={() => useStore.getState().setHoverGhost(i)}
                        onPointerLeave={() => useStore.getState().setHoverGhost(null)}
                      >
                        <span className="nm">{personName(run, i)}</span>
                        <span className="tm">{fmtTime(g.timeS)}</span>
                        <span className="cl"><i style={{ ['--c' as string]: CAUSE_COLOR[g.causes[0]] }} />{g.causes.map(causeText).join(' · ')}</span>
                        <span className="pl">{compiled ? placeName(compiled, g.x, g.y) : ''}</span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            )}
          </>
        )}
      </div>
      <div className="sim-foot">
        <h3>Bad luck, or the building?</h3>
        <div className="sim-stack">
          <button className="ex-btn line sim-wide" type="button" id="sim-go-crowds" onClick={startCrowds}><X.Crowds />Run it with 12 different crowds<span className="arr" aria-hidden="true">→</span></button>
          <button className="ex-btn line sim-wide" type="button" id="sim-go-worst" onClick={startSearch}><span className="sim-fire"><X.Fire /></span>Find the worst place for a fire<span className="arr" aria-hidden="true">→</span></button>
        </div>
      </div>
    </section>
  );
}

/* ---------- twelve crowds ---------- */

function CrowdsView() {
  const crowds = useStore((s) => s.crowds);
  const haunting = useStore((s) => s.haunting);
  const run = useStore((s) => s.run);
  const showHeat = useStore((s) => s.showHeat);
  const compiled = useStore((s) => s.compiled);
  const chokeHot = useUi((s) => s.chokeHot);
  const chokeSel = useUi((s) => s.chokeSel);
  const groups = useMemo(() => (haunting && compiled ? groupChokepoints(haunting.chokepoints, (x, y) => placeName(compiled, x, y)) : []), [haunting, compiled]);
  const sumRef = useRef<HTMLParagraphElement>(null);
  const running = crowds.status === 'running';
  const done = crowds.status === 'done' && !!haunting;
  const lostAt = new Map(crowds.landed.map((l) => [l.k, l.lost]));
  const worst = Math.max(1, ...crowds.landed.map((l) => l.lost));
  const sum = haunting ? crowdsSummary(haunting.stats, fmtTime) : null;
  // when they all land, the summary takes focus from Cancel (which is gone)
  useEffect(() => {
    if (done && (document.activeElement === document.body || document.activeElement?.id === 'sim-c-cancel')) sumRef.current?.focus();
  }, [done]);
  const cancel = () => {
    useStore.getState().cancelBatch();
    requestAnimationFrame(() => document.getElementById('sim-c-start')?.focus());
  };
  return (
    <section className="sim-sec" aria-label="Run it with 12 different crowds">
      <Head back>Run it with 12 different crowds</Head>
      <div className="ex-lb sim-scroll">
        {running && (
          <div className="sim-prog">
            <div className="sim-line"><i style={{ width: `${(crowds.landed.length / crowds.n) * 100}%` }} /></div>
            <span className="n">{crowds.landed.length} of {crowds.n}</span>
            <button className="ex-btn text" type="button" id="sim-c-cancel" onClick={cancel}>Cancel</button>
          </div>
        )}
        {(crowds.status === 'cancelled' || crowds.status === 'idle') && (
          <div className="sim-idle">
            {crowds.status === 'cancelled' && <p className="sim-stopped">Stopped after {crowds.landed.length} of {crowds.n}.</p>}
            <button className="ex-btn pri" type="button" id="sim-c-start" onClick={() => void useStore.getState().startHaunting(12)}>Run it with 12 different crowds</button>
          </div>
        )}
        {done && sum && (
          <>
            <p className="sim-sum" tabIndex={-1} ref={sumRef}>
              {sum.lead ? <><b>{sum.lead.typical}</b> lost on a typical crowd. <b>{sum.lead.worst}</b> on the worst.</> : 'Nobody lost, in any of the twelve crowds.'}
            </p>
            {sum.last && <p className="sim-sum2">{sum.last}</p>}
          </>
        )}
        {(running || done) && (
          <div className="sim-crowds" role="group" aria-label="One bar per crowd. Pick one to replay it.">
            {Array.from({ length: crowds.n }, (_, k) => {
              const n = lostAt.get(k);
              const got = n !== undefined;
              const seed = haunting?.summaries[k]?.seed;
              const cur = done && !showHeat && run?.config.seed === seed;
              const isWorst = done && got && n === worst && n > 0;
              return (
                <button
                  key={k}
                  type="button"
                  className={`sim-crowd${got ? ' landed' : ' wait'}${isWorst ? ' worst' : ''}${cur ? ' cur' : ''}`}
                  style={{ ['--w' as string]: got ? `${(n / worst) * 100}%` : '0%' }}
                  disabled={!done}
                  aria-pressed={done ? cur : undefined}
                  aria-label={got ? `Crowd ${k + 1}: ${n} lost${done ? '. Replay it.' : '.'}` : `Crowd ${k + 1}: running`}
                  onClick={() => {
                    if (seed === undefined) return;
                    const s = useStore.getState();
                    s.setSeed(seed);
                    void s.runSim({ autoplay: true, keepHaunting: true });
                  }}
                >
                  <span className="bar" aria-hidden="true" />
                  <span className="rp" aria-hidden="true"><X.Play /></span>
                  <b>{got ? n : '·'}</b>
                </button>
              );
            })}
          </div>
        )}
        {done && groups.length > 0 && (
          <ol className="sim-chokes" aria-label="Where it goes wrong">
            {groups.map((g, k) => (
              <li key={g.place}>
                <button
                  type="button"
                  className={`sim-choke${chokeHot === k || chokeSel === k ? ' lit' : ''}`}
                  style={{ ['--k' as string]: k }}
                  aria-pressed={chokeSel === k}
                  onPointerEnter={() => useUi.setState({ chokeHot: k })}
                  onPointerLeave={() => useUi.setState({ chokeHot: null })}
                  onFocus={() => useUi.setState({ chokeHot: k })}
                  onBlur={() => useUi.setState({ chokeHot: null })}
                  onClick={() => {
                    if (!useStore.getState().showHeat) useStore.getState().toggleHeat();
                    useUi.setState({ chokeSel: k, focusPoint: { x: g.x, y: g.y } });
                  }}
                >
                  <span className={`k${g.idx.length > 1 ? ' many' : ''}`}>{k + 1}</span>
                  <span className="pl">{g.place}</span>
                  {g.causes.length > 0 && (
                    <span className="cl">{g.causes.map((c) => <span key={c}><i style={{ ['--c' as string]: CAUSE_COLOR[c] }} />{causeText(c)}</span>)}</span>
                  )}
                </button>
              </li>
            ))}
          </ol>
        )}
      </div>
      {done && (
        <div className="sim-foot">
          <button className="ex-btn line sim-wide" type="button" onClick={startSearch}><span className="sim-fire"><X.Fire /></span>Find the worst place for a fire<span className="arr" aria-hidden="true">→</span></button>
        </div>
      )}
    </section>
  );
}

/* ---------- the worst place for a fire ---------- */

/** "Search again" counts the number down from before to after, once per new result. */
function useCountdown(from: number | null, to: number | null, key: unknown): number | null {
  const [v, setV] = useState<number | null>(to);
  useEffect(() => {
    if (from === null || to === null) return setV(to);
    if (prefersReduced()) return setV(to);
    const t0 = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const f = (now - t0) / 820;
      setV(countdownValue(from, to, f));
      if (f < 1) raf = requestAnimationFrame(step);
    };
    setV(from);
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return v;
}

/** "Search again" has something to search: fixes on the plan that the result on show wasn't searched with. */
const canSearchAgain = (h: HauntRound) => h.wards.length > 0 && !h.searching && (!h.after || fixesChanged(h));

/*
 * "Search again", "Replay it" and Before / After are busy for a moment after they are pressed. They say so with
 * aria-disabled and refuse the press themselves: a button that disables itself drops the keyboard's focus to the page.
 */
function searchAgain(): void {
  const s = useStore.getState();
  if (canSearchAgain(s.haunt)) void s.summon('after');
}
function replayRound(round: 'before' | 'after'): void {
  const s = useStore.getState();
  if (!s.running) void s.replayHaunt(round);
}

function WorstView() {
  const haunt = useStore((s) => s.haunt);
  const compiled = useStore((s) => s.compiled);
  const planId = useStore((s) => s.planId);
  const running = useStore((s) => s.running);
  const wardTool = useStore((s) => s.wardTool);
  const wardMove = useStore((s) => s.wardMove);
  const placeRef = useRef<HTMLParagraphElement>(null);
  const tools = useRef<HTMLDivElement>(null);
  const roomName = (cell: number) => roomOfFireCell(compiled, cell);
  const searching = haunt.searching;
  const before = haunt.before;
  const after = haunt.after;
  const showAfter = !!after && haunt.replay === 'after';
  const summary = before && after ? afterSummary(before, after, roomName) : null;
  const count = useCountdown(summary ? summary.from : null, summary ? summary.to : null, after);
  const left = budgetLeft(haunt.wards);
  const frozen = !!searching;
  const again = canSearchAgain(haunt);

  // the stamp lands with one short shake of the stage; focus moves to what was found if it was on Cancel
  const lastBefore = useRef(before);
  useEffect(() => {
    if (before && before !== lastBefore.current) {
      fx.emit({ kind: 'shake' });
      if (document.activeElement === document.body || document.activeElement?.id === 'sim-w-cancel') placeRef.current?.focus();
    }
    lastBefore.current = before;
  }, [before]);
  useEffect(() => fx.on((f) => { if (f.kind === 'nudge') replay(tools.current, 'ex-jolt'); }), []);

  const cancel = () => {
    const round = useStore.getState().haunt.searching;
    useStore.getState().cancelBatch();
    requestAnimationFrame(() => document.getElementById(round === 'before' ? 'sim-w-start' : 'sim-again')?.focus());
  };

  const share = async () => {
    if (!planId || !summary) return;
    const s = useStore.getState();
    // who is inside goes along when it isn't the plan's usual crowd, so the link searches for the same people
    const who = s.model && s.preset !== s.model.preset ? s.preset : null;
    const url = `${location.origin}${location.pathname}${shareHash({ planId, wards: haunt.afterWards, simVersion: SIM_VERSION, score: summary.saved }, who)}`;
    try {
      await navigator.clipboard.writeText(url);
      s.showToast('Link copied. Opening it searches again and checks the score.');
    } catch {
      try {
        history.replaceState(null, '', url);
      } catch {
        /* a sandboxed host may refuse it */
      }
      s.showToast('The link is in the address bar.');
    }
  };

  const so = worstSoFar(haunt.tried);
  return (
    <section className="sim-sec" aria-label="Find the worst place for a fire">
      <Head back>Find the worst place for a fire</Head>
      <div className="ex-lb sim-scroll">
        {searching && (
          <div className="sim-prog">
            <div className="sim-line"><i style={{ width: `${(haunt.tried.length / Math.max(1, haunt.total)) * 100}%` }} /></div>
            <span className="n">{haunt.tried.length} of {haunt.total} places</span>
            <button className="ex-btn text" type="button" id="sim-w-cancel" onClick={cancel}>Cancel</button>
          </div>
        )}
        {searching === 'before' && so.length > 0 && (
          <ol className="sim-sofar" aria-label="Worst places so far">
            {so.map((s, k) => (
              <li key={s.cell} className={k === 0 ? 'lead' : ''}><span>{roomName(s.cell)}</span><b>{one(s.meanGhosts)}</b></li>
            ))}
          </ol>
        )}
        {!searching && !before && (
          <div className="sim-idle">
            {haunt.stopped !== null && <p className="sim-stopped">Stopped after {haunt.stopped} of {haunt.total} places.</p>}
            <button className="ex-btn pri" type="button" id="sim-w-start" onClick={() => void useStore.getState().summon('before')}>{haunt.stopped !== null ? 'Search again' : 'Find the worst place for a fire'}</button>
          </div>
        )}
        {before && (
          <div className="sim-found">
            {searching !== 'after' && (
              <>
                <p className="sim-place" tabIndex={-1} ref={placeRef}>{showAfter && summary ? summary.place : roomName(before[0].cell)}</p>
                {summary && after ? (
                  <>
                    <p className="sim-avg">
                      <s>{one(summary.from)}</s><span className="to" aria-hidden="true">→</span>
                      <b>{showAfter ? one(count ?? summary.to) : one(summary.from)}</b><span>on the worst spot</span>
                    </p>
                    <p className="sim-now">{showAfter ? summary.sentence : `Before the fixes, ${one(summary.from)} lost on average from a fire in the ${summary.was.toLowerCase()}.`}</p>
                  </>
                ) : (
                  <p className="sim-avg"><b>{one(before[0].meanGhosts)}</b><span>lost on average</span></p>
                )}
                <div className="sim-acts">
                  {!showAfter && (
                    <button className="ex-btn line" type="button" aria-disabled={running || undefined} onClick={() => replayRound('before')}><X.Replay />Replay it</button>
                  )}
                  {after && (
                    <div className="ex-seg sim-cmp" role="group" aria-label="Compare">
                      <button type="button" aria-pressed={haunt.replay === 'before'} aria-disabled={running || undefined} onClick={() => replayRound('before')}>Before</button>
                      <button type="button" aria-pressed={haunt.replay === 'after'} aria-disabled={running || undefined} onClick={() => replayRound('after')}>After</button>
                    </div>
                  )}
                  {after && planId && (
                    <button className="ex-btn line" type="button" onClick={() => void share()}><X.Link />Share</button>
                  )}
                </div>
              </>
            )}
            <div className="sim-fixes">
              <div className="sim-budget" role="img" aria-label={`${left} of ${BUDGET} left`}><Pips n={BUDGET} on={left} /></div>
              <div className="sim-tools" role="group" aria-label="Fixes" ref={tools}>
                {KINDS.map((k) => {
                  const Ic = FIX_ICON[k];
                  return (
                    <button
                      key={k}
                      type="button"
                      className="sim-tool"
                      data-k={k}
                      aria-pressed={wardTool === k && wardMove === null}
                      aria-label={`${FIX_NAME[k]}, costs ${COST[k]} of ${BUDGET}`}
                      disabled={!canArm(k, haunt.wards, frozen) && !(wardTool === k && wardMove === null)}
                      onClick={() => armTool(k)}
                    >
                      <Ic />
                      <span>{FIX_NAME[k]}</span>
                      <Pips n={COST[k]} on={COST[k]} />
                    </button>
                  );
                })}
              </div>
              {haunt.wards.length > 0 && (
                <ul className="sim-placed" aria-label="Placed fixes">
                  {haunt.wards.map((w, i) => {
                    const Ic = FIX_ICON[w.kind];
                    return (
                      <li key={fixKey(w)} className={`sim-fix${wardMove === i ? ' moving' : ''}`} data-k={w.kind}>
                        <Ic />
                        <span className="pl">{fixPlace(w)}</span>
                        <Pips n={COST[w.kind]} on={COST[w.kind]} />
                        <button className="ex-ib" type="button" data-act="move" aria-pressed={wardMove === i} aria-label={`Move the ${FIX_NAME[w.kind].toLowerCase()}`} disabled={frozen} onClick={() => moveFix(i)}><X.Move /></button>
                        <button className="ex-ib" type="button" data-act="remove" aria-label={`Remove the ${FIX_NAME[w.kind].toLowerCase()}`} disabled={frozen} onClick={() => {
                          removeFix(i);
                          requestAnimationFrame(() => (document.querySelector<HTMLElement>('.sim-placed [data-act="remove"]') ?? document.querySelector<HTMLElement>('.sim-tool:not(:disabled)'))?.focus());
                        }}><X.Trash /></button>
                      </li>
                    );
                  })}
                </ul>
              )}
              <button className="ex-btn pri sim-wide sim-again" type="button" id="sim-again" aria-disabled={!again || undefined} onClick={searchAgain}>
                Search again<span className="arr" aria-hidden="true">→</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

export function Pips({ n, on }: { n: number; on: number }) {
  // a spent pip flashes as it goes out
  const prev = useRef(on);
  const [spent, setSpent] = useState<[number, number] | null>(null);
  useLayoutEffect(() => {
    if (on < prev.current) setSpent([on, prev.current]);
    prev.current = on;
  }, [on]);
  return (
    <span className="sim-salt" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <i key={i} className={`${i < on ? '' : 'off'}${spent && i >= spent[0] && i < spent[1] ? ' spend' : ''}`} />
      ))}
    </span>
  );
}

/* ---------- a failure ---------- */

function FailView() {
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (document.activeElement === document.body || !document.activeElement?.closest('.ex-layer')) btn.current?.focus({ preventScroll: true });
  }, []);
  return (
    <section className="sim-sec" aria-label={FAIL_TITLE}>
      <Head>{FAIL_TITLE}</Head>
      <div className="ex-lb">
        <button className="ex-btn pri" type="button" id="sim-retry" ref={btn} onClick={() => useStore.getState().retry()}><X.Replay />Try again</button>
      </div>
    </section>
  );
}

/** The phone's strip while a fix is armed: the sheet steps down so the plan is free to tap. */
export function PlacingBar() {
  const wardTool = useStore((s) => s.wardTool);
  const wardMove = useStore((s) => s.wardMove);
  const wards = useStore((s) => s.haunt.wards);
  if (!wardTool) return null;
  const Ic = FIX_ICON[wardTool];
  return (
    <div className="sim-placing">
      <span className="what"><Ic />{wardMove !== null ? `Move the ${FIX_NAME[wardTool].toLowerCase()}` : FIX_NAME[wardTool]}</span>
      <Pips n={BUDGET} on={budgetLeft(wards)} />
      <button className="ex-btn text" type="button" id="sim-placing-done" onClick={() => {
        useStore.getState().setWardTool(null);
        requestAnimationFrame(() => document.querySelector<HTMLElement>('.sim-tool:not(:disabled)')?.focus());
      }}>Done</button>
    </div>
  );
}

