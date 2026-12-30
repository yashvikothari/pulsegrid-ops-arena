import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ENVS } from '../data/network';
import { cn } from '../lib/cn';
import { FAST_BURN_THRESHOLD } from '../sim/metrics/slo';
import { WORKLOAD_NAMES } from '../sim/world/schema';
import type { EnvId, MetricSnapshot, WorkloadName } from '../sim/world/types';
import { useSimStore } from '../store/simStore';
import { useWorkbenchStore } from '../store/workbenchStore';

const WINDOWS = [
  { id: '1m', label: '1 min', points: 30 },
  { id: '5m', label: '5 min', points: 150 },
] as const;

const AXIS = { stroke: '#64748b', fontSize: 10, tickLine: false } as const;
const TOOLTIP = {
  contentStyle: {
    background: '#0f172a',
    border: '1px solid #334155',
    borderRadius: 8,
    fontSize: 12,
  },
  labelStyle: { color: '#94a3b8' },
} as const;

function Panel({
  title,
  value,
  warn,
  children,
}: {
  title: string;
  value: string;
  warn?: boolean;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="rounded-lg bg-slate-900 p-3 ring-1 ring-slate-800">
      <header className="mb-1 flex items-baseline justify-between gap-2">
        <h3 className="text-xs font-semibold text-slate-300">{title}</h3>
        <p className={cn('font-mono text-sm', warn ? 'text-rose-300' : 'text-slate-100')}>
          {value}
        </p>
      </header>
      <div className="h-36">{children}</div>
    </section>
  );
}

interface Row {
  t: number;
  cpu: number;
  mem: number;
  hit: number;
  p99: number;
  e5xx: number;
  e504: number;
  budget: number;
  reported: number;
  burn: number;
}

function toRow(m: MetricSnapshot, env: EnvId, svc: WorkloadName): Row {
  const s = m.services[env][svc];
  return {
    t: m.tick,
    cpu: Math.round(s.cpuM),
    mem: Math.round(s.memMi),
    hit: Number(m.edge.hitPct.toFixed(1)),
    p99: Math.round(m.env[env].p99Ms),
    e5xx: Number(m.env[env].rate5xxPct.toFixed(2)),
    e504: Number(m.env[env].rate504Pct.toFixed(2)),
    budget: Number(m.slo.budgetRemainingPct.toFixed(2)),
    reported: Number(m.slo.reportedBudgetPct.toFixed(2)),
    burn: Number(m.slo.burnRate.toFixed(2)),
  };
}

/** Live dashboards (task 11.3, R14). Animations are off so 2 s updates stay smooth. */
export function GrafanaView() {
  const history = useSimStore((s) => s.history);
  const focus = useWorkbenchStore((s) => s.focus.grafana);
  const [env, setEnv] = useState<EnvId>(focus?.env ?? 'prod');
  const [svc, setSvc] = useState<WorkloadName>(focus?.service ?? 'pulse-api');
  const [win, setWin] = useState<(typeof WINDOWS)[number]['id']>('1m');
  const wl = useSimStore((s) => s.world.clusters[env].workloads[svc]);

  useEffect(() => {
    if (!focus) return;
    setEnv(focus.env);
    setSvc(focus.service);
  }, [focus]);

  const points = WINDOWS.find((w) => w.id === win)?.points ?? 30;
  const rows = useMemo(
    () => history.slice(-points).map((m) => toRow(m, env, svc)),
    [history, points, env, svc],
  );
  const last = rows[rows.length - 1];
  const req = { cpu: wl.resources.cpuReqM * wl.replicas, mem: wl.resources.memReqMi * wl.replicas };
  const lim = { cpu: wl.resources.cpuLimM * wl.replicas, mem: wl.resources.memLimMi * wl.replicas };

  const chart = (
    lines: ReactNode,
    refs: ReactNode = null,
    domain?: [number | 'auto', number | 'auto'],
  ) => (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={rows} margin={{ top: 4, right: 8, bottom: 0, left: -16 }}>
        <CartesianGrid stroke="#1e293b" vertical={false} />
        <XAxis dataKey="t" {...AXIS} tickFormatter={(t: number) => `${t}`} minTickGap={24} />
        <YAxis {...AXIS} domain={domain ?? ['auto', 'auto']} width={48} />
        <Tooltip {...TOOLTIP} isAnimationActive={false} />
        {refs}
        {lines}
      </LineChart>
    </ResponsiveContainer>
  );
  const line = (key: keyof Row, color: string, name: string, yAxisId?: string) => (
    <Line
      key={key}
      type="monotone"
      dataKey={key}
      name={name}
      stroke={color}
      strokeWidth={2}
      dot={false}
      isAnimationActive={false}
      {...(yAxisId ? { yAxisId } : {})}
    />
  );

  const select =
    'min-h-11 rounded-lg bg-slate-800 px-2 text-xs text-slate-100 ring-1 ring-inset ring-slate-700';

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-xs text-slate-400">
          <span className="sr-only">Environment</span>
          <select
            aria-label="Environment"
            value={env}
            onChange={(e) => setEnv(e.target.value as EnvId)}
            className={select}
          >
            {ENVS.map((e) => (
              <option key={e} value={e}>
                {e}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-slate-400">
          <span className="sr-only">Service</span>
          <select
            aria-label="Service"
            value={svc}
            onChange={(e) => setSvc(e.target.value as WorkloadName)}
            className={select}
          >
            {WORKLOAD_NAMES.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <div
          role="radiogroup"
          aria-label="Time window"
          className="ml-auto flex rounded-lg ring-1 ring-slate-700"
        >
          {WINDOWS.map((w) => (
            <button
              key={w.id}
              type="button"
              role="radio"
              aria-checked={win === w.id}
              onClick={() => setWin(w.id)}
              className={cn(
                'min-h-11 px-3 text-xs first:rounded-l-lg last:rounded-r-lg',
                win === w.id ? 'bg-cyan-600 text-white' : 'text-slate-300 hover:bg-slate-800',
              )}
            >
              {w.label}
            </button>
          ))}
        </div>
      </div>
      {rows.length === 0 && (
        <p className="text-xs text-slate-400">
          Collecting data. Panels fill in as the simulation runs (one point every 2 s).
        </p>
      )}
      <div className="grid gap-3 xl:grid-cols-2">
        <Panel
          title={`CPU: ${svc} (${env})`}
          value={last ? `${last.cpu}m / ${lim.cpu}m limit` : '–'}
          warn={!!last && last.cpu >= lim.cpu * 0.95}
        >
          {chart(
            line('cpu', '#22d3ee', 'usage (m)'),
            <>
              <ReferenceLine
                y={req.cpu}
                stroke="#94a3b8"
                strokeDasharray="4 4"
                label={{
                  value: 'request',
                  fill: '#94a3b8',
                  fontSize: 10,
                  position: 'insideTopLeft',
                }}
              />
              <ReferenceLine
                y={lim.cpu}
                stroke="#fb7185"
                strokeDasharray="4 4"
                label={{ value: 'limit', fill: '#fb7185', fontSize: 10, position: 'insideTopLeft' }}
              />
            </>,
          )}
        </Panel>
        <Panel
          title={`Memory: ${svc} (${env})`}
          value={last ? `${last.mem}Mi / ${lim.mem}Mi limit` : '–'}
          warn={!!last && last.mem >= lim.mem * 0.9}
        >
          {chart(
            line('mem', '#a78bfa', 'usage (Mi)'),
            <>
              <ReferenceLine
                y={req.mem}
                stroke="#94a3b8"
                strokeDasharray="4 4"
                label={{
                  value: 'request',
                  fill: '#94a3b8',
                  fontSize: 10,
                  position: 'insideTopLeft',
                }}
              />
              <ReferenceLine
                y={lim.mem}
                stroke="#fb7185"
                strokeDasharray="4 4"
                label={{ value: 'limit', fill: '#fb7185', fontSize: 10, position: 'insideTopLeft' }}
              />
            </>,
          )}
        </Panel>
        <Panel
          title="CDN cache hit (prod)"
          value={last ? `${last.hit}%` : '–'}
          warn={!!last && last.hit < 60}
        >
          {chart(line('hit', '#34d399', 'hit %'), null, [0, 100])}
        </Panel>
        <Panel
          title={`Origin p99 latency (${env})`}
          value={last ? `${last.p99} ms` : '–'}
          warn={!!last && last.p99 > 1000}
        >
          {chart(line('p99', '#fbbf24', 'p99 ms'))}
        </Panel>
        <Panel
          title={`HTTP 5xx and 504 (${env})`}
          value={last ? `${last.e5xx}% / ${last.e504}%` : '–'}
          warn={!!last && last.e5xx > 1}
        >
          {chart(
            <>
              {line('e5xx', '#fb7185', '5xx %')}
              {line('e504', '#f97316', '504 %')}
            </>,
            null,
            [0, 'auto'],
          )}
        </Panel>
        <Panel
          title="SLO 99.9%: error budget and burn rate"
          value={last ? `${last.budget}% left, ${last.burn}x` : '–'}
          warn={!!last && last.burn >= FAST_BURN_THRESHOLD}
        >
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rows} margin={{ top: 4, right: 0, bottom: 0, left: -16 }}>
              <CartesianGrid stroke="#1e293b" vertical={false} />
              <XAxis dataKey="t" {...AXIS} minTickGap={24} />
              <YAxis
                yAxisId="budget"
                {...AXIS}
                domain={[(min: number) => Math.min(0, Math.floor(min)), 100]}
                width={48}
              />
              <YAxis
                yAxisId="burn"
                orientation="right"
                {...AXIS}
                width={40}
                domain={[0, (max: number) => Math.max(20, Math.ceil(max))]}
              />
              <Tooltip {...TOOLTIP} isAnimationActive={false} />
              <ReferenceLine
                yAxisId="burn"
                y={FAST_BURN_THRESHOLD}
                stroke="#fb7185"
                strokeDasharray="4 4"
                label={{
                  value: '14.4x fast burn',
                  fill: '#fb7185',
                  fontSize: 10,
                  position: 'insideTopRight',
                }}
              />
              {line('reported', '#fbbf24', 'dashboard (recording rule) %', 'budget')}
              {line('budget', '#34d399', 'budget left %', 'budget')}
              {line('burn', '#fb7185', 'burn rate', 'burn')}
            </LineChart>
          </ResponsiveContainer>
        </Panel>
      </div>
      <p className="text-[11px] text-slate-400">
        Burn rate = error rate ÷ (1 − 0.999). At 14.4x a 30-day budget is gone in about 2 days. Each
        tick counts as 2 simulated minutes against the budget.
      </p>
    </div>
  );
}
