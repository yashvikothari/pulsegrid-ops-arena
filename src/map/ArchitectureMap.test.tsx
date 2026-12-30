import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetSimForTests, useSimStore } from '../store/simStore';
import { MAP_NODES } from '../types/content';
import { ArchitectureMap } from './ArchitectureMap';
import { HORIZONTAL, MAP_EDGES, VERTICAL } from './layouts';

beforeEach(() => resetSimForTests());

describe('layouts (task 12.1)', () => {
  it('place every node and reference only known nodes in edges', () => {
    for (const L of [HORIZONTAL, VERTICAL]) {
      for (const id of MAP_NODES) {
        const p = L.nodes[id];
        expect(p.x).toBeGreaterThan(0);
        expect(p.x).toBeLessThan(L.width);
        expect(p.y).toBeLessThan(L.height);
      }
    }
    for (const e of MAP_EDGES) expect(MAP_NODES).toContain(e.from);
  });
});

describe('ArchitectureMap (R11)', () => {
  it('renders every node as a labelled, focusable button', () => {
    render(<ArchitectureMap onSelect={() => {}} />);
    const nodes = screen.getAllByRole('button').filter((b) => b.hasAttribute('data-node'));
    expect(nodes).toHaveLength(MAP_NODES.length);
    for (const n of nodes) expect(n).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('button', { name: /^Traefik, healthy/ })).toBeInTheDocument();
  });

  it('selects nodes by click and by keyboard', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<ArchitectureMap onSelect={onSelect} />);
    await user.click(screen.getByRole('button', { name: /^stage, healthy/ }));
    expect(onSelect).toHaveBeenCalledWith('cluster-stage');
    screen.getByRole('button', { name: /^ArgoCD,/ }).focus();
    await user.keyboard('{Enter}');
    expect(onSelect).toHaveBeenLastCalledWith('argocd');
  });

  it('updates health when a fault is injected (R11.2)', () => {
    render(<ArchitectureMap onSelect={() => {}} />);
    act(() => {
      const s = useSimStore.getState();
      s.dispatch({ type: 'fault/set', id: 'cache-key-explosion', on: true }, { source: 'sandbox' });
      s.tickOnce();
      s.tickOnce();
    });
    const cdn = screen.getByRole('button', { name: /^CDN \/ WAF, degraded: Cache hit only/ });
    expect(cdn).toHaveAttribute('data-health', 'degraded');
  });

  it('outlines highlighted nodes and uses the vertical layout when asked', () => {
    const { container } = render(
      <ArchitectureMap
        onSelect={() => {}}
        highlighted={new Set(['traefik'] as const)}
        layout="vertical"
      />,
    );
    expect(container.querySelector('svg')).toHaveAttribute(
      'viewBox',
      `0 0 ${VERTICAL.width} ${VERTICAL.height}`,
    );
    expect(
      container.querySelector('[data-node="traefik"] circle[stroke="#fbbf24"]'),
    ).not.toBeNull();
    expect(container.querySelector('[data-node="dns"] circle[stroke="#fbbf24"]')).toBeNull();
  });

  it('zoom controls change the transform and Fit resets it', async () => {
    const user = userEvent.setup();
    const { container } = render(<ArchitectureMap onSelect={() => {}} />);
    const g = () => container.querySelector('svg > g')?.getAttribute('transform');
    expect(g()).toBe('translate(0 0) scale(1)');
    await user.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(g()).toContain('scale(1.25)');
    await user.click(screen.getByRole('button', { name: 'Fit map' }));
    expect(g()).toBe('translate(0 0) scale(1)');
  });

  it('labels stage as Calico and prod as Cilium, matching the clusters', () => {
    const { container } = render(<ArchitectureMap onSelect={() => {}} />);
    expect(container.querySelector('[data-node="cluster-stage"]')).toHaveTextContent('Calico');
    expect(container.querySelector('[data-node="cluster-prod"]')).toHaveTextContent('Cilium');
    expect(useSimStore.getState().world.clusters.stage.cni).toBe('calico');
    expect(useSimStore.getState().world.clusters.prod.cni).toBe('cilium');
  });

  it('draws edges as routed paths that stop at the node rings', () => {
    const { container } = render(<ArchitectureMap onSelect={() => {}} />);
    expect(container.querySelectorAll('path[data-edge]')).toHaveLength(MAP_EDGES.length);
    const label = container.querySelector('[data-node="traefik"] text[font-size="12"]');
    expect(label).toHaveAttribute('paint-order', 'stroke');
  });
});
