import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FIXTURE_FIX, FIXTURE_MISSION, FIXTURE_PATH } from '../../../tests/helpers/fixtureMission';
import { routes } from '../../app/routes';
import { registerMission } from '../../data/missions';
import { emptyProgress, useProgressStore } from '../../store/progressStore';
import { resetSimForTests, useSimStore } from '../../store/simStore';

let unregister = () => {};
beforeAll(() => {
  unregister = registerMission(FIXTURE_MISSION);
});
afterAll(() => unregister());

beforeEach(() => {
  resetSimForTests();
  useProgressStore.setState(emptyProgress());
});

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return router;
}

async function startIncident() {
  const user = userEvent.setup();
  const router = renderAt('/missions/fixture-scale');
  const brief = await screen.findByRole('dialog', {
    name: 'Mission 1: Fixture: scale stage pulse-web',
  });
  expect(within(brief).getByText('PAGE fixture: pulse-web stage saturated')).toBeInTheDocument();
  expect(useSimStore.getState().world.mission?.status).toBe('briefing');
  await user.click(within(brief).getByRole('button', { name: /Start incident/ }));
  expect(useSimStore.getState().world.mission?.status).toBe('active');
  return { user, router };
}

describe('mission list (R20.4)', () => {
  it('lists registered missions with best results and upcoming ones', async () => {
    useProgressStore.setState({
      missionBests: { 'fixture-scale': { rank: 'A', mttrSec: 95, completedAt: 1 } },
    });
    renderAt('/missions');
    await screen.findByRole('heading', { level: 1, name: 'War-Room Missions' });
    expect(screen.getByText('Best A · 01:35')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Play again/ })).toHaveAttribute(
      'href',
      '/missions/fixture-scale',
    );
    expect(screen.getAllByText('Coming next')).toHaveLength(2);
  });
});

describe('mission flow (task 14.3, 14.4)', () => {
  it('runs briefing → objectives → checkpoint → postmortem and saves the best rank', async () => {
    const { user } = await startIncident();
    expect(screen.getByText('stage pulse-web runs 3 ready replicas')).toBeInTheDocument();
    expect(screen.getByText('Pending')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Hints/ }));
    await user.click(screen.getByRole('button', { name: /Show Level 1/ }));
    expect(useSimStore.getState().world.mission?.hintsUsed['replicas']).toBe(1);

    act(() => {
      const s = useSimStore.getState();
      s.stop();
      s.dispatch({
        type: 'git/commitAndPush',
        path: FIXTURE_PATH,
        content: FIXTURE_FIX,
        message: 'scale stage pulse-web to 3',
      });
      s.dispatch({ type: 'argo/syncComplete', app: 'pulse-web-stage' }, { source: 'system' });
      for (let i = 0; i < 10; i++) s.tickOnce();
    });

    const cp = await screen.findByRole('dialog', { name: 'Root cause checkpoint' });
    expect(within(cp).getByRole('button', { name: 'See postmortem' })).toBeDisabled();
    await user.click(within(cp).getByRole('radio', { name: /Git is the desired state/ }));
    expect(useSimStore.getState().world.mission?.status).toBe('complete');
    await user.click(within(cp).getByRole('button', { name: 'See postmortem' }));

    expect(await screen.findByLabelText('Rank S')).toBeInTheDocument();
    expect(screen.getByText('✓ Avoided: Scaled with kubectl')).toBeInTheDocument();
    expect(screen.getByText(/Extra credit: Fixed it through git/)).toBeInTheDocument();
    expect(useProgressStore.getState().missionBests['fixture-scale']?.rank).toBe('S');
  });

  it('flags anti-patterns live in the objectives panel', async () => {
    await startIncident();
    act(() => {
      const s = useSimStore.getState();
      s.stop();
      s.dispatch(
        { type: 'kube/scale', env: 'stage', name: 'pulse-web', replicas: 3 },
        { source: 'cli', raw: 'kubectl scale' },
      );
      s.tickOnce();
    });
    expect(screen.getByRole('region', { name: 'Flags' })).toHaveTextContent('Scaled with kubectl');
  });

  it('abandon records no rank and returns to the list (R16.7)', async () => {
    const { user, router } = await startIncident();
    await user.click(screen.getByRole('button', { name: /Abandon/ }));
    await user.click(screen.getByRole('button', { name: 'Abandon (no rank)' }));
    expect(router.state.location.pathname).toBe('/missions');
    expect(useSimStore.getState().world.mission?.status).toBe('abandoned');
    expect(useProgressStore.getState().missionBests).toEqual({});
  });

  it('shows a not-found message for unknown missions', async () => {
    renderAt('/missions/nope');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Mission not found' }),
    ).toBeInTheDocument();
  });
});
