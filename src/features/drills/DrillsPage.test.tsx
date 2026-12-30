import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { routes } from '../../app/routes';
import { blastScenarios, tracerScenarios } from '../../data/content';
import { hopBoard } from '../../sim/drills/tracer';
import { emptyProgress, useProgressStore } from '../../store/progressStore';
import { defaultSettings, useSettingsStore } from '../../store/settingsStore';

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return router;
}

beforeEach(() => {
  useProgressStore.setState(emptyProgress());
  useSettingsStore.setState({ ...defaultSettings });
});

describe('drills hub', () => {
  it('lists 10 tracer, 15 blast, and 12 command drills', async () => {
    renderAt('/drills');
    await screen.findByRole('heading', { level: 1, name: 'Fundamental Drills' });
    expect(screen.getByText('0/10 done')).toBeInTheDocument();
    expect(screen.getByText('0/15 done')).toBeInTheDocument();
    expect(screen.getByText('0/12 done')).toBeInTheDocument();
  });
});

describe('Request Flow Tracer (R7)', () => {
  it('rejects a wrong hop without advancing, then completes the path', async () => {
    const user = userEvent.setup();
    const t = tracerScenarios.find((x) => x.id === 'tracer.https-api');
    if (!t) throw new Error('missing');
    renderAt(`/drills/tracer/${t.id}`);
    await screen.findByRole('heading', { level: 1, name: t.title });
    const board = () => screen.getByRole('region', { name: 'Hop board' });
    const d = t.distractors[0];
    await user.click(within(board()).getByRole('button', { name: t.hops[d?.hop ?? '']?.label }));
    expect(screen.getByRole('alert')).toHaveTextContent(d?.feedback ?? '');
    expect(screen.getByText('Click the first hop the request reaches.')).toBeInTheDocument();
    const path = t.variants[0]?.path ?? [];
    for (const hop of path)
      await user.click(within(board()).getByRole('button', { name: t.hops[hop]?.label }));
    expect(screen.getByRole('region', { name: 'Path explained' })).toBeInTheDocument();
    expect(useProgressStore.getState().drillResults[t.id]).toMatchObject({
      correct: true,
      mistakes: 1,
    });
  });

  it('the board holds every hop plus distractors', () => {
    for (const t of tracerScenarios) {
      expect(hopBoard(t).length).toBeGreaterThanOrEqual(
        new Set(t.variants.flatMap((v) => v.path)).size + 2,
      );
    }
  });
});

describe('Blast Radius Predictor (R8)', () => {
  it('reveals the blast radius and a safer alternative after answering', async () => {
    const user = userEvent.setup();
    const b = blastScenarios[0];
    if (!b) throw new Error('missing');
    renderAt(`/drills/blast/${b.id}`);
    await screen.findByRole('heading', { level: 1, name: b.title });
    expect(screen.queryByLabelText('Blast radius')).toBeNull();
    const correct = b.question.options.find((o) => o.id === b.question.correctId);
    await user.click(screen.getByRole('radio', { name: correct?.text }));
    expect(screen.getByLabelText('Blast radius')).toHaveTextContent('(affected)');
    expect(screen.getByText(b.saferAlternative)).toBeInTheDocument();
    expect(useProgressStore.getState().drillResults[b.id]?.correct).toBe(true);
  });
});

describe('Guided Command Logic (R9)', () => {
  it('accepts a flag-order variant and shows real output with the reading guide', async () => {
    const user = userEvent.setup();
    renderAt('/drills/commands/cmd.rollout-stuck');
    await screen.findByRole('heading', { level: 1, name: 'Why is the rollout not finishing?' });
    await user.type(
      screen.getByRole('textbox', { name: 'Command' }),
      'kubectl --context prod argo rollouts get rollout pulse-api{Enter}',
    );
    expect(screen.getByRole('status')).toHaveTextContent('That answers the goal.');
    expect(screen.getByLabelText('Command output')).toHaveTextContent('BlueGreenPause');
    expect(useProgressStore.getState().drillResults['cmd.rollout-stuck']?.correct).toBe(true);
  });

  it('explains a wrong command and fills chips with the subject pod', async () => {
    const user = userEvent.setup();
    renderAt('/drills/commands/cmd.oom-restart');
    await screen.findByRole('heading', { level: 1, name: 'Why does this pod keep restarting?' });
    const chips = screen.getByRole('region', { name: 'Command chips' });
    await user.click(within(chips).getByRole('button', { name: /logs media-worker-/ }));
    await user.click(screen.getByRole('button', { name: /Run/ }));
    expect(screen.getByRole('status')).toHaveTextContent('An OOM kill comes from the kernel');
  });

  it('hides chips in Hardcore Mode', async () => {
    useSettingsStore.setState({ difficulty: 'hardcore' });
    renderAt('/drills/commands/cmd.cdn-cache');
    await screen.findByRole('heading', { level: 1, name: 'Did the CDN serve this from cache?' });
    expect(screen.queryByRole('region', { name: 'Command chips' })).toBeNull();
  });
});
