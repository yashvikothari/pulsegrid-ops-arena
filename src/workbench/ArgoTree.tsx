import { ChevronDown, ChevronRight, GitCompare, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { execute } from '../cli/execute';
import { Button } from '../components/ui/Button';
import { Modal } from '../components/ui/Modal';
import { Toggle } from '../components/ui/Toggle';
import { cn } from '../lib/cn';
import { servingPods } from '../sim/controllers/kube';
import type { ArgoApp, EnvId, World } from '../sim/world/types';
import { useSimStore } from '../store/simStore';
import { useWorkbenchStore } from '../store/workbenchStore';
import { HealthBadge, SyncBadge } from './status';

type EnvFilter = EnvId | 'all';
const FILTERS: EnvFilter[] = ['all', 'dev', 'stage', 'prod'];

function needsAttention(a: ArgoApp): boolean {
  return a.sync !== 'Synced' || a.health !== 'Healthy';
}

function JobsTree({ world, app }: { world: World; app: ArgoApp }) {
  const jobs = Object.values(world.clusters[app.env].cronJobs);
  return (
    <ul
      role="tree"
      aria-label={`${app.name} resources`}
      className="space-y-1 font-mono text-[11px] text-slate-300"
    >
      <li role="treeitem" aria-expanded="true" aria-selected="false">
        <span className="text-slate-100">Application/{app.name}</span>
        <ul role="group" className="ml-4 mt-1 space-y-1 border-l border-slate-700 pl-3">
          {jobs.map((cj) => {
            const last = cj.runs[cj.runs.length - 1];
            return (
              <li
                key={cj.name}
                role="treeitem"
                aria-selected="false"
                className={last?.status === 'Failed' ? 'text-rose-300' : undefined}
              >
                {last?.status === 'Failed' ? '✕' : '●'} CronJob/{cj.name}{' '}
                <span className="text-slate-400">
                  {cj.schedule} · last{' '}
                  {last ? `${last.status} (job ${cj.name}-${last.id})` : 'never'}
                </span>
              </li>
            );
          })}
        </ul>
      </li>
    </ul>
  );
}

function ResourceTree({ world, app }: { world: World; app: ArgoApp }) {
  if (!app.workload) return <JobsTree world={world} app={app} />;
  const c = world.clusters[app.env];
  const wl = c.workloads[app.workload];
  const np = c.networkPolicies.find((p) => p.podSelector.app === app.workload);
  const sets = wl.replicaSets.filter(
    (rs) => wl.pods.some((p) => p.rsHash === rs.hash) || rs.hash === wl.currentRs,
  );
  return (
    <ul
      role="tree"
      aria-label={`${app.name} resources`}
      className="space-y-1 font-mono text-[11px] text-slate-300"
    >
      <li role="treeitem" aria-expanded="true" aria-selected="false">
        <span className="text-slate-100">Application/{app.name}</span>
        <ul role="group" className="ml-4 mt-1 space-y-1 border-l border-slate-700 pl-3">
          <li role="treeitem" aria-selected="false">
            Service/{wl.name}
          </li>
          {np && (
            <li role="treeitem" aria-selected="false">
              NetworkPolicy/{np.name}{' '}
              <span className="text-slate-400">
                ({np.ingress.length} ingress rule{np.ingress.length === 1 ? '' : 's'})
              </span>
            </li>
          )}
          <li role="treeitem" aria-expanded="true" aria-selected="false">
            {wl.kind}/{wl.name}
            {wl.rollout && (
              <span className="text-slate-400">
                {' '}
                ({wl.rollout.phase}
                {wl.rollout.message ? `: ${wl.rollout.message}` : ''})
              </span>
            )}
            <ul role="group" className="ml-4 mt-1 space-y-1 border-l border-slate-700 pl-3">
              {sets.map((rs) => {
                const pods = wl.pods.filter((p) => p.rsHash === rs.hash);
                const role = wl.rollout
                  ? rs.hash === wl.rollout.activeRs
                    ? 'active'
                    : rs.hash === wl.rollout.previewRs
                      ? 'preview'
                      : ''
                  : rs.hash === wl.currentRs
                    ? 'current'
                    : 'old';
                return (
                  <li key={rs.hash} role="treeitem" aria-expanded="true" aria-selected="false">
                    ReplicaSet/{wl.name}-{rs.hash}{' '}
                    <span className="text-slate-400">
                      {rs.tag} {role && `· ${role}`}
                    </span>
                    <ul
                      role="group"
                      className="ml-4 mt-1 space-y-0.5 border-l border-slate-700 pl-3"
                    >
                      {pods.map((p) => (
                        <li
                          key={p.name}
                          role="treeitem"
                          aria-selected="false"
                          className={p.ready ? 'text-slate-300' : 'text-amber-300'}
                        >
                          {p.ready ? '●' : '○'} Pod/{p.name}{' '}
                          {p.ready ? '' : `(${p.node ? p.phase : 'Pending'})`}
                          {p.restarts > 0 && (
                            <span className="text-rose-300"> restarts {p.restarts}</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </li>
                );
              })}
            </ul>
          </li>
        </ul>
      </li>
    </ul>
  );
}

/** Mini ArgoCD app tree (task 11.2, R13). */
export function ArgoTree() {
  const world = useSimStore((s) => s.world);
  const dispatch = useSimStore((s) => s.dispatch);
  const focusEnv = useWorkbenchStore((s) => s.focus.argocdEnv);
  const [env, setEnv] = useState<EnvFilter>(focusEnv ?? 'prod');
  const [attentionOnly, setAttentionOnly] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [diffApp, setDiffApp] = useState<string | null>(null);

  useEffect(() => {
    if (focusEnv) setEnv(focusEnv);
  }, [focusEnv]);

  const apps = useMemo(
    () =>
      Object.values(world.argo.apps).filter(
        (a) => (env === 'all' || a.env === env) && (!attentionOnly || needsAttention(a)),
      ),
    [world.argo.apps, env, attentionOnly],
  );
  const flagged = Object.values(world.argo.apps).filter(needsAttention).length;
  const diffLines = diffApp ? execute(world, `argocd app diff ${diffApp}`).lines : [];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div
          role="radiogroup"
          aria-label="Environment"
          className="flex rounded-lg ring-1 ring-slate-700"
        >
          {FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              role="radio"
              aria-checked={env === f}
              onClick={() => setEnv(f)}
              className={cn(
                'min-h-11 px-3 text-xs font-medium first:rounded-l-lg last:rounded-r-lg',
                env === f ? 'bg-cyan-600 text-white' : 'text-slate-300 hover:bg-slate-800',
              )}
            >
              {f}
            </button>
          ))}
        </div>
        <label className="flex min-h-11 items-center gap-2 text-xs text-slate-300">
          <input
            type="checkbox"
            checked={attentionOnly}
            onChange={(e) => setAttentionOnly(e.target.checked)}
            className="h-4 w-4 accent-cyan-500"
          />
          Needs attention only ({flagged})
        </label>
      </div>
      <p className="text-xs text-slate-400">
        One ArgoCD instance on dev-k3s reconciles every cluster from git (pulsegrid/gitops, branch
        main).
      </p>
      <ul className="divide-y divide-slate-800 rounded-lg ring-1 ring-slate-800">
        {apps.length === 0 && <li className="p-3 text-sm text-slate-400">No apps match.</li>}
        {apps.map((a) => {
          const expanded = open === a.name;
          const wl = a.workload ? world.clusters[a.env].workloads[a.workload] : undefined;
          const jobCount = Object.keys(world.clusters[a.env].cronJobs).length;
          return (
            <li key={a.name}>
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() => setOpen(expanded ? null : a.name)}
                className="flex min-h-11 w-full flex-wrap items-center gap-2 px-3 py-1 text-left hover:bg-slate-800/60"
              >
                {expanded ? (
                  <ChevronDown size={16} aria-hidden />
                ) : (
                  <ChevronRight size={16} aria-hidden />
                )}
                <span className="font-mono text-xs text-slate-100">{a.name}</span>
                <span className="ml-auto flex gap-1.5">
                  <SyncBadge value={a.sync} />
                  <HealthBadge value={a.health} />
                </span>
              </button>
              {expanded && (
                <div className="space-y-3 border-t border-slate-800 bg-slate-950/40 px-3 py-3">
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
                    <dt className="text-slate-400">Revision</dt>
                    <dd className="font-mono text-slate-200">
                      {a.operation?.revision ?? a.syncedRevision}
                    </dd>
                    {wl ? (
                      <>
                        <dt className="text-slate-400">Image</dt>
                        <dd className="font-mono text-slate-200">{wl.tag}</dd>
                        <dt className="text-slate-400">Replicas</dt>
                        <dd className="text-slate-200">
                          {servingPods(wl).length}/{wl.replicas} ready
                        </dd>
                      </>
                    ) : (
                      <>
                        <dt className="text-slate-400">CronJobs</dt>
                        <dd className="text-slate-200">{jobCount}</dd>
                      </>
                    )}
                    <dt className="text-slate-400">Path</dt>
                    <dd className="truncate font-mono text-slate-200">{a.path}</dd>
                  </dl>
                  {a.lastError && (
                    <p className="text-xs text-rose-300">ComparisonError: {a.lastError}</p>
                  )}
                  <div className="grid gap-x-6 sm:grid-cols-2">
                    <Toggle
                      label="Auto-sync"
                      description="Apply new git revisions automatically"
                      checked={a.autoSync}
                      onChange={(on) =>
                        dispatch({ type: 'argo/setPolicy', app: a.name, autoSync: on })
                      }
                    />
                    <Toggle
                      label="Self-heal"
                      description="Revert live changes that drift from git"
                      checked={a.selfHeal}
                      disabled={!a.autoSync}
                      onChange={(on) =>
                        dispatch({ type: 'argo/setPolicy', app: a.name, selfHeal: on })
                      }
                    />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={a.sync === 'Syncing'}
                      onClick={() => dispatch({ type: 'argo/sync', app: a.name })}
                    >
                      <RefreshCw size={14} aria-hidden />{' '}
                      {a.sync === 'Syncing' ? 'Syncing…' : 'Sync'}
                    </Button>
                    <Button size="sm" onClick={() => setDiffApp(a.name)}>
                      <GitCompare size={14} aria-hidden /> Diff
                    </Button>
                  </div>
                  <ResourceTree world={world} app={a} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <Modal
        open={diffApp !== null}
        onClose={() => setDiffApp(null)}
        title={`Diff: ${diffApp ?? ''}`}
      >
        <pre className="overflow-x-auto rounded bg-slate-950 p-3 font-mono text-xs leading-5">
          {diffLines.map((l, i) => (
            <div
              key={i}
              className={
                l.tone === 'ok'
                  ? 'text-emerald-300'
                  : l.tone === 'err'
                    ? 'text-rose-300'
                    : 'text-slate-400'
              }
            >
              {l.text}
            </div>
          ))}
        </pre>
      </Modal>
    </div>
  );
}
