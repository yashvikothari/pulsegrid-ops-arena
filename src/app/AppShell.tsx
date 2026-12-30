import { Suspense, useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Toaster } from '../components/ui/Toaster';
import { MD_QUERY, useMediaQuery } from '../hooks/useMediaQuery';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { onStorageFallback } from '../store/safeStorage';
import { useSettingsStore } from '../store/settingsStore';
import { toast } from '../store/toastStore';
import { BottomTabs } from './BottomTabs';
import { MobileHeader } from './MobileHeader';
import { isModePath } from './modes';
import { SettingsSheet } from './SettingsSheet';
import { TopNav } from './TopNav';

export function RouteFallback() {
  return (
    <p role="status" className="py-12 text-center text-sm text-slate-400">
      Loading…
    </p>
  );
}

export function AppShell() {
  const isDesktop = useMediaQuery(MD_QUERY);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const location = useLocation();
  const setLastRoute = useSettingsStore((s) => s.setLastRoute);
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    if (isModePath(location.pathname)) setLastRoute(location.pathname);
  }, [location.pathname, setLastRoute]);

  useEffect(
    () =>
      onStorageFallback((reason) =>
        toast(`${reason} Progress is kept in memory for this tab. Use Export to save it.`, 'warn'),
      ),
    [],
  );

  useEffect(() => {
    document.documentElement.dataset.reducedMotion = String(reducedMotion);
  }, [reducedMotion]);

  const openSettings = () => setSettingsOpen(true);

  return (
    <div className="min-h-dvh bg-slate-950 text-slate-100">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-[70] focus:rounded focus:bg-cyan-500 focus:px-3 focus:py-2 focus:text-slate-950"
      >
        Skip to content
      </a>
      {isDesktop ? (
        <TopNav onOpenSettings={openSettings} />
      ) : (
        <MobileHeader onOpenSettings={openSettings} />
      )}
      <main
        id="main"
        tabIndex={-1}
        className="mx-auto max-w-7xl px-4 py-6 pb-[calc(88px+env(safe-area-inset-bottom))] focus:outline-none md:pb-10"
      >
        <Suspense fallback={<RouteFallback />}>
          <Outlet />
        </Suspense>
      </main>
      {!isDesktop && <BottomTabs />}
      <SettingsSheet open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <Toaster />
    </div>
  );
}
