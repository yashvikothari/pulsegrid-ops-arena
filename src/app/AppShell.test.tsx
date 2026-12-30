import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { setViewportWidth } from '../../tests/helpers/viewport';
import { defaultSettings, useSettingsStore } from '../store/settingsStore';
import { MODES } from './modes';
import { routes } from './routes';

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return router;
}

beforeEach(() => {
  useSettingsStore.setState({ ...defaultSettings });
});

describe('navigation layout (R3.2, R3.3)', () => {
  it('shows the top nav with all four modes on desktop and no bottom tabs', async () => {
    renderAt('/lab');
    const nav = await screen.findByRole('navigation', { name: 'Primary' });
    for (const m of MODES)
      expect(within(nav).getByRole('link', { name: new RegExp(m.title) })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Modes' })).toBeNull();
  });

  it('switches to the bottom tab bar under 768 px', async () => {
    renderAt('/lab');
    await screen.findByRole('navigation', { name: 'Primary' });
    act(() => setViewportWidth(767));
    const tabs = screen.getByRole('navigation', { name: 'Modes' });
    expect(within(tabs).getAllByRole('link')).toHaveLength(4);
    expect(screen.queryByRole('navigation', { name: 'Primary' })).toBeNull();
    act(() => setViewportWidth(768));
    expect(screen.getByRole('navigation', { name: 'Primary' })).toBeInTheDocument();
  });

  it('marks the active mode and navigates on click', async () => {
    const user = userEvent.setup();
    const router = renderAt('/lab');
    const nav = await screen.findByRole('navigation', { name: 'Primary' });
    await user.click(within(nav).getByRole('link', { name: /Chaos Sandbox/ }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Chaos Sandbox' }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/chaos');
    expect(within(nav).getByRole('link', { name: /Chaos Sandbox/ })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });
});

describe('routes (R3.7)', () => {
  for (const m of MODES) {
    it(`renders ${m.path}`, async () => {
      renderAt(m.path);
      expect(await screen.findByRole('heading', { level: 1, name: m.title })).toBeInTheDocument();
    });
  }

  it('redirects / to the last visited mode', async () => {
    useSettingsStore.setState({ lastRoute: '/drills' });
    const router = renderAt('/');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Fundamental Drills' }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/drills');
  });

  it('renders a not-found page with links to every mode', async () => {
    renderAt('/nope');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Page not found' }),
    ).toBeInTheDocument();
    const main = screen.getByRole('main');
    expect(within(main).getAllByRole('link')).toHaveLength(4);
  });
});

describe('settings sheet (R3.8)', () => {
  it('opens from the header and switches difficulty', async () => {
    const user = userEvent.setup();
    renderAt('/lab');
    await user.click(await screen.findByRole('button', { name: 'Settings' }));
    const dialog = screen.getByRole('dialog', { name: 'Settings' });
    await user.click(within(dialog).getByRole('radio', { name: /Hardcore/ }));
    expect(useSettingsStore.getState().difficulty).toBe('hardcore');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
