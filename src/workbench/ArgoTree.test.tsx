import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetSimForTests, useSimStore } from '../store/simStore';
import { ArgoTree } from './ArgoTree';

beforeEach(() => resetSimForTests());

describe('ArgoTree (task 11.2, R13)', () => {
  it('filters by environment and shows sync and health badges', async () => {
    const user = userEvent.setup();
    render(<ArgoTree />);
    expect(screen.getAllByRole('button', { expanded: false })).toHaveLength(11);
    await user.click(screen.getByRole('radio', { name: 'all' }));
    expect(screen.getAllByRole('button', { expanded: false })).toHaveLength(31);
    expect(screen.getAllByText('Synced').length).toBeGreaterThanOrEqual(30);
  });

  it('expands an app into its resource tree and changes its sync policy', async () => {
    const user = userEvent.setup();
    render(<ArgoTree />);
    await user.click(screen.getByRole('button', { name: /pulse-api-prod/ }));
    const tree = screen.getByRole('tree', { name: 'pulse-api-prod resources' });
    expect(within(tree).getByText('Rollout/pulse-api', { exact: false })).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: 'Self-heal' }));
    expect(useSimStore.getState().world.argo.apps['pulse-api-prod']?.selfHeal).toBe(false);
    await user.click(screen.getByRole('switch', { name: 'Auto-sync' }));
    expect(screen.getByRole('switch', { name: 'Self-heal' })).toBeDisabled();
  });

  it('syncs and shows a diff of live vs git', async () => {
    const user = userEvent.setup();
    act(() => {
      const s = useSimStore.getState();
      s.dispatch({ type: 'argo/setPolicy', app: 'auth-core-prod', selfHeal: false });
      s.dispatch({ type: 'kube/scale', env: 'prod', name: 'auth-core', replicas: 1 });
      s.tickOnce();
    });
    render(<ArgoTree />);
    await user.click(screen.getByRole('checkbox', { name: /Needs attention only/ }));
    await user.click(screen.getByRole('button', { name: /auth-core-prod/ }));
    await user.click(screen.getByRole('button', { name: /Diff/ }));
    const dialog = screen.getByRole('dialog', { name: 'Diff: auth-core-prod' });
    expect(dialog).toHaveTextContent('-replicaCount: 1');
    expect(dialog).toHaveTextContent('+replicaCount: 3');
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: /^Sync$/ }));
    expect(useSimStore.getState().world.argo.apps['auth-core-prod']?.sync).toBe('Syncing');
  });

  it('shows the platform-jobs app as a tree of CronJobs', async () => {
    const user = userEvent.setup();
    render(<ArgoTree />);
    await user.click(screen.getByRole('button', { name: /platform-jobs-prod/ }));
    const tree = screen.getByRole('tree', { name: 'platform-jobs-prod resources' });
    expect(within(tree).getByText(/CronJob\/bucket-quota-monitor/)).toBeInTheDocument();
    expect(screen.getByText('CronJobs')).toBeInTheDocument();
  });
});
