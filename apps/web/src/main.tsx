import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/house.css';
import './styles/exitus.css';
import './styles/app.css';
import './styles/demo.css';
import { App } from './App.tsx';
import { SIM_VERSION, useStore } from './store.ts';
import { prewarm } from './sim/prewarm.ts';
import { FALLBACK_TOAST, opensOnFire, parseLink, resolveBoot, shareVerdict, warmFor } from './shell/links.ts';
import { openLayer, useUi } from './shell/ui.ts';
import { followAddress, openedFrom } from './shell/address.ts';
import { fixesKey, savedOnWorst } from './simulate/logic.ts';

// the suggested spot's fire (or the run a link names) starts in the worker now, before anything is drawn, the way the
// landing page does it
const link = parseLink(location.hash);
const warm = warmFor(link);
if (warm) prewarm(import.meta.env.BASE_URL, warm.planId, warm.run);
// the simulator opens a building quiet: nothing burns until the person starts a fire. A link that opens on a fire
// shows the dock from the first paint (its run is on its way), and a link to Your plan never draws the simulator first.
useStore.setState({ arriveQuiet: true, running: opensOnFire(link), ...(link.kind === 'import' ? { tab: 'import' as const } : {}) });

if (import.meta.env.DEV) Object.assign(window, { __exitus: useStore });
// a host may wrap this page in its own <html>/<body>, so the app sets what it relies on itself
document.body.classList.add('app');
document.documentElement.lang = 'en';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

async function boot() {
  const st = useStore.getState();
  await st.loadSamples();
  const boot = resolveBoot(link, useStore.getState().samples.map((s) => s.id));
  if (boot.screen === 'import') {
    // the landing page's "Use your own plan" opens the importer, which is on screen already (set before the first
    // paint). A sample is loaded behind it for the way back, and it lands only if nothing else has been asked for by
    // the time it arrives (a plan run, a building picked). Nothing here changes the screen: the visitor may have
    // gone on to the simulator, and stays there.
    followAddress();
    await st.selectSample(boot.planId);
    return;
  }
  if (boot.screen === 'haunt') {
    // #haunt and share links open Simulate on the worst place for a fire, the building's own first fire playing under
    // the search
    const share = boot.share;
    // (another building picked while this one was on its way is what opens instead: nothing of the link follows it)
    if (!(await st.selectSample(boot.planId, { preset: boot.preset, play: true }))) return;
    // a share link's fixes are on the plan from the start
    const fixes = share?.wards ?? [];
    if (share && fixes.length) {
      openedFrom(share, boot.preset);
      useStore.getState().setWards(fixes);
    }
    openLayer('results', { view: 'worst', quiet: true });
    followAddress();
    await useStore.getState().summon('before');
    // a share link with fixes: search again around them, and check its score when it carries one
    if (!share || !fixes.length) return;
    const key = fixesKey(fixes);
    const s = useStore.getState();
    const ui = useUi.getState();
    // only while its plan, its fixes and the worst place are still what is on screen, and no other building has been
    // picked (this second search is the link's doing, not the person's: it never calls off what they asked for)
    if (s.planId !== share.planId || s.picking !== null || !s.haunt.before || fixesKey(s.haunt.wards) !== key || ui.layer !== 'results' || ui.view !== 'worst') return;
    await s.summon('after');
    const now = useStore.getState();
    const say = shareVerdict(
      { planId: share.planId, simVersion: share.simVersion, score: share.score, fixes: key },
      { planId: now.planId, simVersion: SIM_VERSION, fixes: now.haunt.after ? fixesKey(now.haunt.afterWards) : null, saved: savedOnWorst(now.haunt.before, now.haunt.after) },
    );
    if (say) now.showToast(say.text, undefined, say.warn ? 'warn' : undefined);
    return;
  }
  if (boot.fallback) useStore.getState().showToast(FALLBACK_TOAST, undefined, 'warn');
  // a run link plays its run; any other way in stands quiet (with the crowd a link to a building may name)
  const r = boot.run;
  await st.selectSample(boot.planId, r ? { preset: r.preset, ignition: r.cell, seed: r.seed, t: r.t } : boot.crowd);
}

void boot()
  .catch((e) => {
    console.error(e);
    // Nothing arrived to open (the building list, or the first building's plan), so no run is on its way: the box at
    // the foot of the stage is the strip, as on the bare address, never a spinner that waits for good.
    const s = useStore.getState();
    if (!s.model && s.running) useStore.setState({ running: false });
  })
  // from here on the address names what is on screen (each branch above starts this once its own screen is open)
  .finally(followAddress);
