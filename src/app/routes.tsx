import { lazy } from 'react';
import { type RouteObject } from 'react-router-dom';
import { AppShell } from './AppShell';
import { IndexRedirect } from './IndexRedirect';
import NotFound from './NotFound';

const LabPage = lazy(() => import('../features/lab/LabPage'));
const DrillsPage = lazy(() => import('../features/drills/DrillsPage'));
const MissionsPage = lazy(() => import('../features/warroom/MissionsPage'));
const ChaosPage = lazy(() => import('../features/chaos/ChaosPage'));
const MissionScreen = lazy(() => import('../features/warroom/MissionScreen'));

/** Route table (design.md §4). Sub-routes are added by later task groups. */
export const routes: RouteObject[] = [
  {
    path: '/',
    element: <AppShell />,
    children: [
      { index: true, element: <IndexRedirect /> },
      { path: 'lab', element: <LabPage /> },
      { path: 'lab/:pillarId', element: <LabPage /> },
      { path: 'lab/:pillarId/:conceptId', element: <LabPage /> },
      { path: 'drills', element: <DrillsPage /> },
      { path: 'drills/:kind/:drillId', element: <DrillsPage /> },
      { path: 'missions', element: <MissionsPage /> },
      { path: 'missions/:missionId', element: <MissionScreen /> },
      { path: 'chaos', element: <ChaosPage /> },
      { path: '*', element: <NotFound /> },
    ],
  },
];
