/**
 * The address follows what is on screen. There is one writer: it watches the app's state and the open layer, asks
 * links.ts `addressFor` for the one address that names what it sees, and puts it in the address bar (never a new
 * history entry), so a reload brings the same screen back. The landing page never starts it.
 */
import type { PresetId } from '@exitus/model';
import type { ShareState } from '@exitus/sim';
import { SIM_VERSION, useStore } from '../store.ts';
import { fixesKey, savedOnWorst } from '../simulate/logic.ts';
import { addressFor, type OnScreen } from './links.ts';
import { fireOnScreen } from './rules.ts';
import { useUi } from './ui.ts';

/**
 * The share link the page was opened with. Until a search around its fixes has finished here, the address keeps the
 * link's own score and version, so a reload in the middle checks the same link again.
 */
let opened: { share: ShareState; key: string; preset?: PresetId } | null = null;

export function openedFrom(share: ShareState, preset?: PresetId): void {
  opened = { share, key: fixesKey(share.wards), preset };
}

/** What is on screen now, as `addressFor` wants it. */
export function onScreen(): OnScreen {
  const s = useStore.getState();
  const ui = useUi.getState();
  const worst = s.tab === 'simulate' && ui.layer === 'results' && ui.view === 'worst';
  // on the worst place, the fixes on the plan; elsewhere, the ones the run on screen is played with
  const fixes = worst ? s.haunt.wards : s.runWards ?? [];
  const key = fixesKey(fixes);
  const usual = s.model?.preset ?? s.preset;
  const searched = !!s.haunt.after && key === fixesKey(s.haunt.afterWards);
  const link = !searched && opened && opened.share.planId === s.planId && opened.key === key && (opened.preset ?? usual) === s.preset ? opened.share : null;
  return {
    screen: s.tab,
    planId: s.planId,
    own: !!s.model && s.planId === null,
    firstId: s.samples[0]?.id ?? null,
    preset: s.preset,
    usual,
    worst,
    fixes,
    score: searched ? savedOnWorst(s.haunt.before, s.haunt.after) : link?.score ?? null,
    fire: fireOnScreen(s),
    seed: s.seed,
    run: s.run ? { preset: s.run.config.preset, cell: s.run.config.ignitionCell, seed: s.run.config.seed } : null,
    simVersion: link?.simVersion ?? SIM_VERSION,
  };
}

let following = false;
/** What was last written, and how the browser spelled it back. */
let wrote = { hash: '', read: '' };

function write(): void {
  if (!useStore.getState().syncUrl) return;
  const hash = addressFor(onScreen());
  if (hash === null || hash === location.hash || (hash === wrote.hash && location.hash === wrote.read)) return;
  try {
    // the bare address is the page itself, with whatever it was asked with and no hash
    history.replaceState(null, '', hash === '' ? location.pathname + location.search : hash);
    wrote = { hash, read: location.hash };
  } catch {
    /* a sandboxed host may refuse address changes; the app works the same */
  }
}

/** Start following (once). The page calls it when the screen its link named is open. */
export function followAddress(): void {
  if (following) return;
  following = true;
  useStore.subscribe((s, p) => {
    if (s.tab !== p.tab || s.planId !== p.planId || s.model !== p.model || s.preset !== p.preset || s.seed !== p.seed || s.samples !== p.samples || s.run !== p.run || s.running !== p.running || s.failure !== p.failure || s.runWards !== p.runWards || s.haunt !== p.haunt || s.syncUrl !== p.syncUrl) write();
  });
  useUi.subscribe((s, p) => {
    if (s.layer !== p.layer || s.view !== p.view) write();
  });
  write();
}
