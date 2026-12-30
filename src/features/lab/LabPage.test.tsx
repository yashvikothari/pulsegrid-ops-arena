import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { routes } from '../../app/routes';
import { concepts } from '../../data/content';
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

describe('First-Principles Lab (R6)', () => {
  it('shows five pillars with progress', async () => {
    renderAt('/lab');
    await screen.findByRole('heading', { level: 1, name: 'First-Principles Lab' });
    expect(screen.getAllByText(/concepts checked$/)).toHaveLength(5);
    expect(screen.getByText('0/8 concepts checked')).toBeInTheDocument();
  });

  it('opens the first concept of a pillar and lists the rest', async () => {
    const router = renderAt('/lab/edge');
    await screen.findByRole('heading', { level: 1, name: 'Edge & Networking' });
    expect(router.state.location.pathname).toBe('/lab/edge/edge.dns-proxied');
    const nav = screen.getByRole('navigation', { name: 'Edge & Networking concepts' });
    expect(within(nav).getAllByRole('link')).toHaveLength(8);
  });

  it('a concept card has a mental model, a what-breaks toggle, a quiz, and links', async () => {
    const user = userEvent.setup();
    const c = concepts.find((x) => x.id === 'k8s.cni-netpol');
    if (!c) throw new Error('missing concept');
    renderAt('/lab/k8s/k8s.cni-netpol');
    await screen.findByRole('heading', { level: 2, name: c.title });
    expect(screen.getByText(c.mentalModel)).toBeInTheDocument();
    expect(screen.getByRole('figure', { name: `${c.title}: working state` })).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: /What breaks\?/ }));
    expect(screen.getByRole('figure', { name: `${c.title}: broken state` })).toHaveTextContent(
      c.diagram.broken.note,
    );
    expect(screen.getByText(c.breaks.mechanism)).toBeInTheDocument();
    const correct = c.check.options.find((o) => o.id === c.check.correctId);
    await user.click(screen.getByRole('radio', { name: correct?.text }));
    expect(useProgressStore.getState().conceptResults[c.id]).toMatchObject({ correct: true });
    expect(screen.getByRole('link', { name: /Mission 2/ })).toHaveAttribute(
      'href',
      '/missions/m2-cni-split',
    );
  });

  it('shows hints after a wrong answer', async () => {
    const user = userEvent.setup();
    const c = concepts.find((x) => x.id === 'edge.dns-proxied');
    if (!c) throw new Error('missing concept');
    renderAt(`/lab/edge/${c.id}`);
    await screen.findByRole('heading', { level: 2, name: c.title });
    const wrong = c.check.options.find((o) => o.id !== c.check.correctId);
    await user.click(screen.getByRole('radio', { name: wrong?.text }));
    await user.click(screen.getByRole('button', { name: /Show Level 1/ }));
    expect(screen.getByText(c.check.hints.l1)).toBeInTheDocument();
  });
});
