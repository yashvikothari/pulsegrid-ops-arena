import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetSimForTests, useSimStore } from '../store/simStore';
import { ConfigEditor } from './ConfigEditor';

beforeEach(() => {
  vi.useFakeTimers();
  resetSimForTests();
});

afterEach(() => {
  useSimStore.getState().stop();
  vi.useRealTimers();
});

const app = (name: string) => useSimStore.getState().world.argo.apps[name];

function openValues(env: string, workload: string): HTMLTextAreaElement {
  render(<ConfigEditor />);
  fireEvent.click(screen.getByRole('tab', { name: /GitOps/ }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Values environment' }), {
    target: { value: env },
  });
  fireEvent.change(screen.getByRole('combobox', { name: 'Values app' }), {
    target: { value: workload },
  });
  return screen.getByRole('textbox', {
    name: `Edit apps/${workload}/${env}/values.yaml`,
  }) as HTMLTextAreaElement;
}

describe('GitOps values editor (R15.3–R15.6)', () => {
  it('blocks Commit & Push on invalid YAML and shows the line number', () => {
    const ta = openValues('stage', 'pulse-web');
    fireEvent.change(ta, {
      target: { value: ta.value.replace('replicaCount: 2', 'replicaCount: [2') },
    });
    expect(screen.getByRole('alert')).toHaveTextContent(/^Line \d+: YAML syntax error/);
    expect(screen.getByRole('button', { name: /Commit & Push/ })).toBeDisabled();
  });

  it('shows the diff, pushes, and ArgoCD syncs 3 s later', () => {
    useSimStore.getState().start();
    const ta = openValues('stage', 'pulse-web');
    expect(screen.getByRole('button', { name: /Commit & Push/ })).toBeDisabled();
    fireEvent.change(ta, {
      target: { value: ta.value.replace('replicaCount: 2', 'replicaCount: 3') },
    });
    expect(screen.getByLabelText('Pending diff')).toHaveTextContent('+replicaCount: 3');
    fireEvent.click(screen.getByRole('button', { name: /Commit & Push/ }));
    expect(screen.getByRole('status')).toHaveTextContent('pushed to origin/main');
    expect(app('pulse-web-stage')?.sync).toBe('Syncing');
    act(() => {
      vi.advanceTimersByTime(2999);
    });
    expect(app('pulse-web-stage')?.sync).toBe('Syncing');
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(app('pulse-web-stage')?.sync).toBe('Synced');
    expect(useSimStore.getState().world.clusters.stage.workloads['pulse-web'].replicas).toBe(3);
  });

  it('marks the app OutOfSync when auto-sync is off', () => {
    useSimStore
      .getState()
      .dispatch({ type: 'argo/setPolicy', app: 'pulse-web-stage', autoSync: false });
    const ta = openValues('stage', 'pulse-web');
    fireEvent.change(ta, {
      target: { value: ta.value.replace('replicaCount: 2', 'replicaCount: 3') },
    });
    fireEvent.click(screen.getByRole('button', { name: /Commit & Push/ }));
    expect(app('pulse-web-stage')?.sync).toBe('OutOfSync');
    expect(screen.getByRole('status')).toHaveTextContent('auto-sync is off');
  });
});

describe('Edge controls (R15.1, R15.2)', () => {
  it('updates cache and WAF settings and shows live false positives', () => {
    render(<ConfigEditor />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Cache key query strings' }), {
      target: { value: 'all' },
    });
    expect(useSimStore.getState().world.edge.cacheKeyQuery).toBe('all');
    fireEvent.change(screen.getByRole('combobox', { name: 'Mode for SQL injection (generic)' }), {
      target: { value: 'block' },
    });
    expect(useSimStore.getState().world.edge.wafRules[0]?.mode).toBe('block');
    expect(screen.getByLabelText('WAF activity')).toHaveTextContent('60/sLegit requests blocked');
    fireEvent.change(
      screen.getByRole('textbox', { name: 'Path exception for SQL injection (generic)' }),
      { target: { value: '/imgproxy/*' } },
    );
    fireEvent.click(screen.getAllByRole('button', { name: 'Add exception' })[0] as HTMLElement);
    expect(useSimStore.getState().world.edge.wafRules[0]?.pathExceptions).toEqual(['/imgproxy/*']);
    expect(screen.getByLabelText('WAF activity')).toHaveTextContent('0/sLegit requests blocked');
  });

  it('toggles bot management and S3 versioning', () => {
    render(<ConfigEditor />);
    fireEvent.click(screen.getByRole('switch', { name: 'Bot management' }));
    expect(useSimStore.getState().world.edge.botManagement).toBe(true);
    fireEvent.change(
      screen.getByRole('combobox', { name: 'Versioning for pulsegrid-media-stage' }),
      { target: { value: 'Enabled' } },
    );
    expect(useSimStore.getState().world.data.s3['pulsegrid-media-stage'].versioning).toBe(
      'Enabled',
    );
  });
});

describe('values editor layout', () => {
  it('scrolls long lines horizontally instead of clipping them', () => {
    const ta = openValues('prod', 'pulse-api');
    expect(ta.value.split('\n')[1]?.length).toBeGreaterThan(60);
    expect(ta).toHaveAttribute('wrap', 'off');
    expect(ta.className).toContain('overflow-x-scroll');
    expect(ta.className).toContain('min-w-0');
  });
});

describe('ops files (Phase 2)', () => {
  it('opens an Ansible file, validates it, and explains how it is applied', () => {
    render(<ConfigEditor />);
    fireEvent.click(screen.getByRole('tab', { name: /GitOps/ }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Ops file' }), {
      target: { value: 'ops/ansible/host_vars/obs-vm-01.yml' },
    });
    const ta = screen.getByRole('textbox', {
      name: 'Edit ops/ansible/host_vars/obs-vm-01.yml',
    }) as HTMLTextAreaElement;
    fireEvent.change(ta, {
      target: { value: ta.value.replace('from: 10.50.2.0/24', 'from: stage') },
    });
    expect(screen.getByRole('alert')).toHaveTextContent('from must be an IP or CIDR');
    expect(screen.getByRole('button', { name: /Commit & Push/ })).toBeDisabled();
    fireEvent.change(ta, {
      target: { value: ta.value.replace('from: stage', 'from: 10.50.2.0/25') },
    });
    fireEvent.click(screen.getByRole('button', { name: /Commit & Push/ }));
    expect(screen.getByRole('status')).toHaveTextContent('Ansible applies it to obs-vm-01');
  });

  it('offers the platform-jobs chart in prod only', () => {
    render(<ConfigEditor />);
    fireEvent.click(screen.getByRole('tab', { name: /GitOps/ }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Values app' }), {
      target: { value: 'platform-jobs' },
    });
    expect(
      (
        screen.getByRole('textbox', {
          name: 'Edit apps/platform-jobs/prod/values.yaml',
        }) as HTMLTextAreaElement
      ).value,
    ).toContain('bucket-quota-monitor');
    fireEvent.change(screen.getByRole('combobox', { name: 'Values environment' }), {
      target: { value: 'stage' },
    });
    expect(screen.queryByRole('option', { name: 'platform-jobs' })).toBeNull();
  });
});
