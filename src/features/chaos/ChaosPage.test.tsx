import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { setViewportWidth } from '../../../tests/helpers/viewport';
import { routes } from '../../app/routes';
import { resetSimForTests, useSimStore } from '../../store/simStore';

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return router;
}

beforeEach(() => resetSimForTests());

describe('Chaos Sandbox (task group 13)', () => {
  it('desktop: clicking a cluster node opens the terminal with a preset command (Appendix E)', async () => {
    const user = userEvent.setup();
    const router = renderAt('/chaos');
    await screen.findByRole('heading', { level: 1, name: 'Chaos Sandbox' });
    await user.click(screen.getByRole('button', { name: /^stage, / }));
    expect(router.state.location.search).toContain('tab=terminal');
    expect(await screen.findByRole('textbox', { name: 'Terminal command' })).toHaveValue(
      'kubectl --context=stage get pods',
    );
    expect(screen.getByRole('region', { name: 'stage details' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^ArgoCD,/ }));
    expect(router.state.location.search).toContain('tab=argocd');
  });

  it('fault toggles change the platform, highlight targets, and reset (R21)', async () => {
    const user = userEvent.setup();
    renderAt('/chaos');
    await screen.findByRole('heading', { level: 1, name: 'Chaos Sandbox' });
    await user.click(screen.getByRole('switch', { name: 'Cache key explosion' }));
    expect(useSimStore.getState().world.faults).toHaveProperty('cache-key-explosion');
    act(() => {
      useSimStore.getState().tickOnce();
      useSimStore.getState().tickOnce();
    });
    expect(screen.getByRole('button', { name: /^CDN \/ WAF, degraded/ })).toBeInTheDocument();
    expect(document.querySelector('[data-node="cdn-waf"] circle[stroke="#fbbf24"]')).not.toBeNull();
    expect(screen.getByText(/1 of 6 faults active/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Reset to healthy/ }));
    expect(useSimStore.getState().world.faults).toEqual({});
  });

  it('mobile: the map is a tab and its popover opens the mapped tab', async () => {
    setViewportWidth(390);
    const user = userEvent.setup();
    const router = renderAt('/chaos');
    await screen.findByRole('heading', { level: 1, name: 'Chaos Sandbox' });
    const tabs = screen.getByRole('tablist', { name: 'Workbench' });
    expect(
      within(tabs)
        .getAllByRole('tab')
        .map((t) => t.textContent),
    ).toEqual(['Map', 'Terminal', 'ArgoCD', 'Grafana', 'Config']);
    await user.click(screen.getByRole('button', { name: /^Traefik,/ }));
    expect(router.state.location.search).not.toContain('tab=grafana');
    await user.click(screen.getByRole('button', { name: 'Open Grafana' }));
    expect(router.state.location.search).toContain('tab=grafana');
  });
});
