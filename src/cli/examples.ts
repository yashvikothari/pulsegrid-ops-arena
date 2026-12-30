/**
 * Cheat-sheet and help examples are templates. Placeholders are filled from the live World so
 * every example runs as pasted:
 *   <ctx> current kube context · <pod> a pod in that context (a restarting one if any)
 *   <app> the pulse-api ArgoCD app for that context · <sha> the current git HEAD
 */
import type { World } from '../sim/world/types';

export function examplePod(world: World): string | undefined {
  const env = world.session.kubeContext;
  const wls = Object.values(world.clusters[env].workloads).filter(
    (w) => w.namespace === 'pulsegrid',
  );
  const pods = wls.flatMap((w) => w.pods);
  const troubled = [...pods].sort((a, b) => b.restarts - a.restarts)[0];
  if (troubled && troubled.restarts > 0) return troubled.name;
  return world.clusters[env].workloads['pulse-api'].pods.find((p) => p.node)?.name ?? pods[0]?.name;
}

export function resolveExample(world: World, template: string): string {
  const ctx = world.session.kubeContext;
  return template
    .replace(/<ctx>/g, ctx)
    .replace(/<app>/g, `pulse-api-${ctx}`)
    .replace(/<sha>/g, world.git.localHead)
    .replace(/<pod>/g, examplePod(world) ?? 'pulse-api');
}
