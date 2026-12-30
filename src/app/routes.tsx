import { lazy } from 'react';
import { type RouteObject } from 'react-router-dom';
import { AppShell } from './AppShell';
import { IndexRedirect } from './IndexRedirect';
import NotFound from './NotFound';

const LabPage = lazy(() => import('../features/lab/LabPage'));
const DrillsPage = lazy(() => import('../features/drills/DrillsPage'));
const MissionsPage = lazy(() => import('../features/warroom/MissionsPage'));
const ChaosPage = lazy(() => import('../features/chaos/ChaosPage'));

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
