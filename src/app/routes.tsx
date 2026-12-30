import { lazy } from 'react';
import { Navigate, type RouteObject } from 'react-router-dom';
import { useSettingsStore } from '../store/settingsStore';
import { AppShell } from './AppShell';
import { isModePath } from './modes';
import NotFound from './NotFound';

const LabPage = lazy(() => import('../features/lab/LabPage'));
const DrillsPage = lazy(() => import('../features/drills/DrillsPage'));
const MissionsPage = lazy(() => import('../features/warroom/MissionsPage'));
const ChaosPage = lazy(() => import('../features/chaos/ChaosPage'));

function IndexRedirect() {
  const last = useSettingsStore((s) => s.lastRoute);
  return <Navigate to={isModePath(last) ? last : '/lab'} replace />;
}

/** Route table (design.md §4). Sub-routes are added by later task groups. */
export const routes: RouteObject[] = [
  {
    path: '/',
    element: <AppShell />,
    children: [
      { index: true, element: <IndexRedirect /> },
      { path: 'lab/*', element: <LabPage /> },
      { path: 'drills/*', element: <DrillsPage /> },
      { path: 'missions/*', element: <MissionsPage /> },
      { path: 'chaos', element: <ChaosPage /> },
      { path: '*', element: <NotFound /> },
    ],
  },
];
