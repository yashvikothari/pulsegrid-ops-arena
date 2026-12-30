import { GitCommitHorizontal, RotateCcw, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button } from '../components/ui/Button';
import { Tabs } from '../components/ui/Tabs';
import { Toggle } from '../components/ui/Toggle';
import { ENVS, S3_BUCKETS } from '../data/network';
import { cn } from '../lib/cn';
import { computeEdge } from '../sim/metrics/edge';
import { fileAt, unifiedDiff } from '../sim/world/git';
import { WORKLOAD_NAMES } from '../sim/world/schema';
import type { EdgeConfig, EnvId, WafRule, WorkloadName } from '../sim/world/types';
import {
  JOBS_APP,
  jobsValuesPath,
  OBS_VM,
  OPS_FILES,
  validateRepoFile,
} from '../sim/world/opsConfig';
import { valuesPath } from '../sim/world/values';
import { useSimStore } from '../store/simStore';
import { useWorkbenchStore } from '../store/workbenchStore';

const select =
  'min-h-11 w-full rounded-lg bg-slate-800 px-2 text-sm text-slate-100 ring-1 ring-inset ring-slate-700 sm:w-auto';

function Field({ label, help, children }: { label: string; help: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-4">
      <div>
        <p className="text-sm font-medium text-slate-100">{label}</p>
        <p className="text-xs text-slate-400">{help}</p>
      </div>
      {children}
    </div>
  );
}

function WafRow({ rule }: { rule: WafRule }) {
  const dispatch = useSimStore((s) => s.dispatch);
  const [exception, setException] = useState('');
  const [error, setError] = useState<string | null>(null);
  const add = () => {
    const r = dispatch({ type: 'edge/wafRule', id: rule.id, addException: exception.trim() });
    if (r.ok) {
      setException('');
      setError(null);
    } else setError(r.error);
  };
  return (
    <li className="space-y-2 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-sm text-slate-100">{rule.name}</p>
          <p className="font-mono text-[11px] text-slate-400">
            {rule.id} · scope {rule.paths.length ? rule.paths.join(', ') : 'all paths'}
            {rule.fpRate > 0 ? ` · known false positives ${(rule.fpRate * 100).toFixed(0)}%` : ''}
          </p>
        </div>
        <select
          aria-label={`Mode for ${rule.name}`}
          value={rule.mode}
          onChange={(e) =>
            dispatch({ type: 'edge/wafRule', id: rule.id, mode: e.target.value as WafRule['mode'] })
          }
          className={select}
        >
          <option value="off">Off</option>
          <option value="log">Log</option>
          <option value="block">Block</option>
        </select>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {rule.pathExceptions.map((p) => (
          <span
            key={p}
            className="inline-flex items-center gap-1 rounded-full bg-slate-800 pl-2 text-xs text-slate-200 ring-1 ring-slate-700"
          >
            except {p}
            <button
              type="button"
              aria-label={`Remove exception ${p}`}
              onClick={() => dispatch({ type: 'edge/wafRule', id: rule.id, removeException: p })}
              className="inline-flex h-11 w-11 items-center justify-center text-slate-400 hover:text-slate-100"
            >
              <X size={14} aria-hidden />
            </button>
          </span>
        ))}
        <input
          value={exception}
          onChange={(e) => setException(e.target.value)}
          placeholder="/imgproxy/*"
          aria-label={`Path exception for ${rule.name}`}
          className="min-h-11 w-36 rounded-lg bg-slate-950 px-2 font-mono text-xs text-slate-100 ring-1 ring-inset ring-slate-700"
        />
        <Button size="sm" onClick={add} disabled={!exception.trim()}>
          Add exception
        </Button>
      </div>
      {error && <p className="text-xs text-rose-300">{error}</p>}
    </li>
  );
}

function EdgeSection() {
  const edge = useSimStore((s) => s.world.edge);
  const traffic = useSimStore((s) => s.world.traffic);
  const s3 = useSimStore((s) => s.world.data.s3);
  const events = useSimStore((s) => s.world.events);
  const dispatch = useSimStore((s) => s.dispatch);
  const update = (
    patch: Extract<Parameters<typeof dispatch>[0], { type: 'edge/update' }>['patch'],
  ) => dispatch({ type: 'edge/update', patch });
  const live = computeEdge(edge, traffic);
  const edgeEvents = events
    .filter((e) => e.source === 'edge')
    .slice(-5)
    .reverse();
  return (
    <div className="space-y-5">
      <section className="space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
          DNS and CDN
        </h3>
        <Field
          label="DNS mode"
          help="Proxied hides the origin behind the CDN and WAF. DNS-only sends users straight to the L4 load balancer."
        >
          <select
            aria-label="DNS mode"
            value={edge.dnsMode}
            onChange={(e) => update({ dnsMode: e.target.value as EdgeConfig['dnsMode'] })}
            className={select}
          >
            <option value="proxied">Proxied</option>
            <option value="dns-only">DNS-only</option>
          </select>
        </Field>
        <Field
          label="Cache key: query strings"
          help="Every distinct key is a separate cache object. Including every query string multiplies variants."
        >
          <select
            aria-label="Cache key query strings"
            value={edge.cacheKeyQuery}
            onChange={(e) =>
              update({ cacheKeyQuery: e.target.value as EdgeConfig['cacheKeyQuery'] })
            }
            className={select}
          >
            <option value="all">Include all</option>
            <option value="allowlist">Allow-list (w, h, fmt)</option>
            <option value="ignore">Ignore</option>
          </select>
        </Field>
        <Field
          label="Vary header handling"
          help="Honoring Vary: User-Agent stores one copy per browser string."
        >
          <select
            aria-label="Vary handling"
            value={edge.varyHandling}
            onChange={(e) => update({ varyHandling: e.target.value as EdgeConfig['varyHandling'] })}
            className={select}
          >
            <option value="honor-all">Honor all Vary headers</option>
            <option value="normalize">Normalize (Accept-Encoding only)</option>
            <option value="ignore-user-agent">Ignore User-Agent</option>
          </select>
        </Field>
        <Toggle
          label="/imgproxy edge cache rule"
          description="Cache images at the edge for 24 h"
          checked={edge.imgproxyRule.enabled}
          onChange={(on) => update({ imgproxyRule: { enabled: on } })}
        />
        <Toggle
          label="Normalize /imgproxy cache key"
          description="Key on the path only, so random query strings and User-Agents share one object"
          checked={edge.imgproxyRule.normalizeKey}
          disabled={!edge.imgproxyRule.enabled}
          onChange={(on) => update({ imgproxyRule: { normalizeKey: on } })}
        />
        <Toggle
          label="Bot management"
          description="Challenge and block known crawlers at the edge"
          checked={edge.botManagement}
          onChange={(on) => update({ botManagement: on })}
        />
      </section>

      <section className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">WAF rules</h3>
        <ul className="divide-y divide-slate-800 rounded-lg ring-1 ring-slate-800">
          {edge.wafRules.map((r) => (
            <WafRow key={r.id} rule={r} />
          ))}
        </ul>
        <div aria-label="WAF activity" className="grid grid-cols-3 gap-2 text-center">
          {[
            ['Legit requests blocked', live.wafFalsePositiveRps],
            ['Would block (Log mode)', live.wafLoggedRps],
            ['Bots blocked', live.botBlockedRps],
          ].map(([label, v]) => (
            <div
              key={label as string}
              className="rounded-lg bg-slate-900 p-2 ring-1 ring-slate-800"
            >
              <p
                className={cn(
                  'font-mono text-lg',
                  label === 'Legit requests blocked' && (v as number) > 0
                    ? 'text-rose-300'
                    : 'text-slate-100',
                )}
              >
                {Math.round(v as number)}/s
              </p>
              <p className="text-[11px] text-slate-400">{label}</p>
            </div>
          ))}
        </div>
        {edgeEvents.length > 0 && (
          <ul className="space-y-1 text-xs text-slate-400">
            {edgeEvents.map((e, i) => (
              <li key={`${e.tick}-${i}`} className="font-mono">
                t{e.tick} {e.message}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
          S3 bucket versioning
        </h3>
        {S3_BUCKETS.map((b) => (
          <Field
            key={b}
            label={b}
            help={
              s3[b].versioning === 'Enabled'
                ? 'Deletes add delete markers; old versions stay recoverable.'
                : 'Deletes remove data for good.'
            }
          >
            <select
              aria-label={`Versioning for ${b}`}
              value={s3[b].versioning}
              onChange={(e) =>
                dispatch({
                  type: 's3/setVersioning',
                  bucket: b,
                  status: e.target.value as 'Enabled' | 'Suspended',
                })
              }
              className={select}
            >
              {s3[b].versioning === 'Disabled' && <option value="Disabled">Disabled</option>}
              <option value="Enabled">Enabled</option>
              <option value="Suspended" disabled={s3[b].versioning === 'Disabled'}>
                Suspended
              </option>
            </select>
          </Field>
        ))}
      </section>
    </div>
  );
}

type AppChoice = WorkloadName | typeof JOBS_APP;

function GitOpsSection() {
  const [env, setEnv] = useState<EnvId>('prod');
  const [workload, setWorkload] = useState<AppChoice>('pulse-api');
  const [opsPath, setOpsPath] = useState<string>('');
  const apps: AppChoice[] = env === 'prod' ? [...WORKLOAD_NAMES, JOBS_APP] : [...WORKLOAD_NAMES];
  const app = apps.includes(workload) ? workload : 'pulse-api';
  const path = opsPath || (app === JOBS_APP ? jobsValuesPath(env) : valuesPath(app, env));
  const owner = opsPath ? null : `${app}-${env}`;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <select
          aria-label="Values environment"
          value={env}
          disabled={!!opsPath}
          onChange={(e) => setEnv(e.target.value as EnvId)}
          className={select}
        >
          {ENVS.map((e) => (
            <option key={e}>{e}</option>
          ))}
        </select>
        <select
          aria-label="Values app"
          value={app}
          disabled={!!opsPath}
          onChange={(e) => setWorkload(e.target.value as AppChoice)}
          className={select}
        >
          {apps.map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
        <select
          aria-label="Ops file"
          value={opsPath}
          onChange={(e) => setOpsPath(e.target.value)}
          className={select}
        >
          <option value="">App values (ArgoCD)</option>
          {OPS_FILES.map((f) => (
            <option key={f} value={f}>
              {f} (Ansible)
            </option>
          ))}
        </select>
        <p className="self-center break-all font-mono text-xs text-slate-400">{path}</p>
      </div>
      <ValuesEditor key={path} path={path} owner={owner} />
    </div>
  );
}

function ValuesEditor({ path, owner }: { path: string; owner: string | null }) {
  const git = useSimStore((s) => s.world.git);
  const apps = useSimStore((s) => s.world.argo.apps);
  const dispatch = useSimStore((s) => s.dispatch);
  const head = fileAt(git, git.remoteHead, path) ?? '';
  const [base, setBase] = useState(head);
  const [text, setText] = useState(head);
  const [message, setMessage] = useState('');
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const dirty = text !== base;
  const defaultMessage = `chore: update ${path}`;

  // Follow origin/main while there are no local edits.
  useEffect(() => {
    if (!dirty && head !== base) {
      setBase(head);
      setText(head);
    }
  }, [head, base, dirty]);

  const parsed = useMemo(() => validateRepoFile(path, text), [path, text]);
  const errorLine = parsed.ok ? undefined : parsed.line;
  const diff = useMemo(
    () => (dirty ? unifiedDiff(path, head, text).slice(2) : []),
    [dirty, path, head, text],
  );
  const stale = dirty && head !== base;
  const app = owner ? apps[owner] : undefined;
  const lineCount = text.split('\n').length;

  const commit = () => {
    const msg = message.trim() || defaultMessage;
    const r = dispatch({ type: 'git/commitAndPush', path, content: text, message: msg });
    if (r.ok) {
      setBase(text);
      setMessage('');
      setResult({
        ok: true,
        text: app
          ? `${r.message ?? 'Pushed.'} ArgoCD app ${app.name} picks it up now${app.autoSync ? ' and syncs in about 3 s.' : ' (auto-sync is off: sync it manually).'}`
          : `${r.message ?? 'Pushed.'} Ansible applies it to ${OBS_VM} on the next reconcile run (or run it now: tsh ssh ${OBS_VM} -- sudo systemctl start ansible-reconcile).`,
      });
    } else setResult({ ok: false, text: r.error });
  };

  return (
    <div className="space-y-3">
      {stale && (
        <p className="rounded-lg bg-amber-950/50 p-2 text-xs text-amber-200 ring-1 ring-amber-800">
          origin/main changed this file while you were editing. Committing will overwrite that
          change.
        </p>
      )}
      <div
        className={cn(
          'flex max-h-80 w-full min-w-0 overflow-hidden rounded-lg bg-slate-950 ring-1',
          errorLine ? 'ring-rose-700' : 'ring-slate-800',
        )}
      >
        <div
          ref={gutterRef}
          aria-hidden
          className="shrink-0 select-none overflow-hidden border-r border-slate-800 py-2 text-right font-mono text-xs leading-5 text-slate-400"
        >
          {Array.from({ length: lineCount }, (_, i) => (
            <div key={i} className={cn('px-2', errorLine === i + 1 && 'bg-rose-950 text-rose-300')}>
              {i + 1}
            </div>
          ))}
        </div>
        <textarea
          aria-label={`Edit ${path}`}
          aria-invalid={!parsed.ok}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setResult(null);
          }}
          onScroll={(e) => {
            if (gutterRef.current) gutterRef.current.scrollTop = e.currentTarget.scrollTop;
          }}
          spellCheck={false}
          wrap="off"
          rows={Math.min(18, lineCount + 1)}
          className="w-full min-w-0 flex-1 resize-none overflow-x-scroll overflow-y-auto whitespace-pre bg-transparent px-2 py-2 font-mono text-xs leading-5 text-slate-100 outline-none [scrollbar-color:#475569_transparent]"
        />
      </div>
      {!parsed.ok && (
        <p role="alert" className="text-xs text-rose-300">
          {errorLine ? `Line ${errorLine}: ` : ''}
          {parsed.error}
        </p>
      )}
      {diff.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-semibold text-slate-300">Pending change</p>
          <pre
            aria-label="Pending diff"
            className="max-h-40 overflow-auto rounded-lg bg-slate-950 p-2 font-mono text-xs leading-5 ring-1 ring-slate-800"
          >
            {diff.map((l, i) => (
              <div
                key={i}
                className={
                  l.startsWith('+')
                    ? 'text-emerald-300'
                    : l.startsWith('-')
                      ? 'text-rose-300'
                      : 'text-slate-400'
                }
              >
                {l}
              </div>
            ))}
          </pre>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder={defaultMessage}
          aria-label="Commit message"
          className="min-h-11 min-w-0 flex-1 rounded-lg bg-slate-950 px-3 text-sm text-slate-100 ring-1 ring-inset ring-slate-700"
        />
        <Button variant="primary" onClick={commit} disabled={!dirty || !parsed.ok}>
          <GitCommitHorizontal size={16} aria-hidden /> Commit &amp; Push
        </Button>
        <Button variant="ghost" onClick={() => setText(base)} disabled={!dirty}>
          <RotateCcw size={16} aria-hidden /> Discard
        </Button>
      </div>
      {result && (
        <p
          role="status"
          className={cn('text-xs', result.ok ? 'text-emerald-300' : 'text-rose-300')}
        >
          {result.text}
        </p>
      )}
      <p className="text-[11px] text-slate-400">
        Changes here are commits to pulsegrid/gitops on main. ArgoCD reconciles the clusters from
        git.
      </p>
    </div>
  );
}

/** Edge settings and GitOps values editor (task 11.4, R15). */
export function ConfigEditor() {
  const focusSection = useWorkbenchStore((s) => s.focus.configSection);
  const [section, setSection] = useState<'edge' | 'gitops'>(focusSection ?? 'edge');
  useEffect(() => {
    if (focusSection) setSection(focusSection);
  }, [focusSection]);
  return (
    <Tabs
      label="Config sections"
      value={section}
      onChange={(id) => setSection(id as 'edge' | 'gitops')}
      items={[
        { id: 'edge', label: 'Edge (CDN, WAF, S3)', content: <EdgeSection /> },
        { id: 'gitops', label: 'GitOps values.yaml', content: <GitOpsSection /> },
      ]}
    />
  );
}
