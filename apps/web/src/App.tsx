import { lazy, Suspense, useEffect } from 'react';
import { DISCLAIMER } from '@exitus/model';
import { useStore } from './store.ts';
import { TopBar } from './shell/TopBar.tsx';
import { Stage } from './shell/Stage.tsx';
import { closeLayer, syncLayerWithTab, useUi } from './shell/ui.ts';

const ImportEditor = lazy(() => import('./import/ImportEditor.tsx'));

/**
 * The frame both screens sit in: the slim top bar, then the simulator's stage (the scene, the dock, one floating layer,
 * the toast) or Your plan (the plan, its tool strip, one floating layer, the toast), then the disclaimer. There are no
 * tabs: Your plan opens from the building menu and #import, and the worst-fire search opens in the floating layer.
 */
export function App() {
  const tab = useStore((s) => s.tab);
  useShell();
  return (
    <div className="ex-app">
      <TopBar />
      {tab === 'import' ? (
        <Suspense fallback={<main className="plan-main" id="ex-main"><div className="plan-stage" /></main>}>
          <ImportEditor />
        </Suspense>
      ) : (
        <Stage />
      )}
      <footer className="ex-foot">
        <p><b>{DISCLAIMER}</b> Every plan here is fictional. Model parameters are illustrative, not calibrated.</p>
      </footer>
    </div>
  );
}

/** Keeps the shell in step with the store, and gives Escape one job at a time. */
function useShell() {
  useEffect(() => {
    let tab = useStore.getState().tab;
    syncLayerWithTab(tab);
    const unsub = useStore.subscribe((s) => {
      if (s.tab !== tab) syncLayerWithTab(s.tab);
      tab = s.tab;
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const st = useStore.getState();
      if (st.tab === 'import') return;
      if (st.wardTool) return st.setWardTool(null);
      if (st.selectedGhost !== null) return st.selectGhost(null);
      if (useUi.getState().layer) closeLayer({ user: true });
    };
    addEventListener('keydown', onKey);
    return () => {
      unsub();
      removeEventListener('keydown', onKey);
    };
  }, []);
}
