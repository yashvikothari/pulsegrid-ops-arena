/**
 * Non-Helm files in the GitOps repo: the platform-jobs CronJob chart values (applied by ArgoCD)
 * and the Obs-VM files under ops/ (applied by the Ansible reconcile loop, not by ArgoCD).
 * Each has a parser with line-numbered errors and a renderer for the healthy baseline.
 */
import { parseDocument, stringify } from 'yaml';
import { z } from 'zod';
import { cidrContains } from '../../data/network';
import type { EnvId } from './types';
import { parseValues } from './values';

export type FileParse<T> = { ok: true; value: T } | { ok: false; error: string; line?: number };

export const JOBS_APP = 'platform-jobs';
export const jobsValuesPath = (env: EnvId) => `apps/${JOBS_APP}/${env}/values.yaml`;
export const PROMETHEUS_PATH = 'ops/obs-vm/prometheus.yml';
export const SLO_RULES_PATH = 'ops/obs-vm/rules/slo.yml';
export const OTEL_GATEWAY_PATH = 'ops/obs-vm/otel-gateway.yaml';
export const OBS_VM = 'obs-vm-01';
export const ANSIBLE_HOST_VARS_PATH = `ops/ansible/host_vars/${OBS_VM}.yml`;
export const OPS_FILES = [
  ANSIBLE_HOST_VARS_PATH,
  PROMETHEUS_PATH,
  SLO_RULES_PATH,
  OTEL_GATEWAY_PATH,
] as const;

function lineOf(text: string, offset: number | undefined): number | undefined {
  return offset === undefined ? undefined : text.slice(0, offset).split('\n').length;
}

/** YAML parse plus zod validation, reporting the line of the first problem. */
const parseCache = new WeakMap<z.ZodTypeAny, Map<string, FileParse<unknown>>>();

/** Parsing is pure, so results are cached per schema and text (the engine re-reads files every tick). */
function parseWith<S extends z.ZodTypeAny>(text: string, schema: S): FileParse<z.output<S>> {
  let bySchema = parseCache.get(schema);
  if (!bySchema) {
    bySchema = new Map();
    parseCache.set(schema, bySchema);
  }
  const hit = bySchema.get(text);
  if (hit) return hit as FileParse<z.output<S>>;
  const r = parseUncached(text, schema);
  if (bySchema.size > 200) bySchema.clear();
  bySchema.set(text, r);
  return r;
}

function parseUncached<S extends z.ZodTypeAny>(text: string, schema: S): FileParse<z.output<S>> {
  const doc = parseDocument(text, { prettyErrors: false });
  const err = doc.errors[0];
  if (err) {
    return {
      ok: false,
      error: `YAML syntax error: ${err.message.split('\n')[0]}`,
      line: err.linePos?.[0]?.line ?? lineOf(text, err.pos[0]),
    };
  }
  const r = schema.safeParse(doc.toJS());
  if (!r.success) {
    const issue = r.error.issues[0];
    const path = issue?.path ?? [];
    const node = doc.getIn(path, true) as { range?: [number, number, number] } | undefined;
    const line =
      node && typeof node === 'object' && node.range ? lineOf(text, node.range[0]) : undefined;
    return {
      ok: false,
      error: `${path.join('.') || 'file'}: ${issue?.message ?? 'invalid'}`,
      line,
    };
  }
  return { ok: true, value: r.data as z.output<S> };
}

// ------------------------------------------------------------------ platform-jobs (CronJobs)

const jobSpecSchema = z.object({
  schedule: z.string().min(1),
  task: z.enum(['pg-dump', 's3-retention', 's3-quota-scan', 'webhook-digest']),
  suspend: z.boolean().default(false),
  bucket: z.string().optional(),
  keepDays: z.number().int().min(1).max(3650).optional(),
  timeoutSeconds: z.number().int().min(1).max(3600).optional(),
  webhookUrl: z.string().optional(),
  webhookSecretRef: z.object({ name: z.string().min(1), key: z.string().min(1) }).optional(),
});
export type JobSpec = z.infer<typeof jobSpecSchema>;
export interface JobsValues {
  cronJobs: Record<string, JobSpec>;
}
const jobsSchema = z.object({
  cronJobs: z.record(z.string().regex(/^[a-z0-9-]+$/), jobSpecSchema),
});

export function parseJobsValues(text: string): FileParse<JobsValues> {
  return parseWith(text, jobsSchema);
}

export function renderJobsValues(env: EnvId, v: JobsValues): string {
  const header = [
    `# PulseGrid GitOps values: ${JOBS_APP} (${env})`,
    '# ArgoCD renders each entry into a CronJob. Change schedules and settings here, not with kubectl.',
  ];
  return `${header.join('\n')}\n${stringify(v, { lineWidth: 0 })}`;
}

// ------------------------------------------------------------------ Prometheus (Obs-VM)

const sizeRe = /^(\d+(?:\.\d+)?)(GB|GiB|TB|TiB)$/;
const timeRe = /^(\d+)d$/;
const relabelSchema = z.object({
  action: z.string(),
  source_labels: z.array(z.string()).optional(),
  regex: z.string().optional(),
});
const promSchema = z.object({
  retention: z.object({
    time: z.string().regex(timeRe, 'use days, like 30d'),
    size: z.string().regex(sizeRe, 'use GB, like 80GB'),
  }),
  scrape_configs: z
    .array(
      z.object({
        job_name: z.string(),
        targets: z.array(z.string()).default([]),
        metric_relabel_configs: z.array(relabelSchema).nullable().default([]),
      }),
    )
    .default([]),
});

export interface PromConfig {
  timeCapDays: number;
  sizeCapGb: number;
  dropMetrics: string[];
  jobs: { name: string; targets: string[]; drops: string[] }[];
}

/** Names dropped by `action: drop` on `__name__` (regex may be `a|b`). */
function dropsOf(rules: z.infer<typeof relabelSchema>[] | null): string[] {
  return (rules ?? [])
    .filter(
      (r) =>
        r.action === 'drop' && (r.source_labels ?? ['__name__']).includes('__name__') && r.regex,
    )
    .flatMap((r) =>
      (r.regex ?? '')
        .split('|')
        .map((x) => x.trim())
        .filter(Boolean),
    );
}

export function parsePrometheus(text: string): FileParse<PromConfig> {
  const r = parseWith(text, promSchema);
  if (!r.ok) return r;
  const size = sizeRe.exec(r.value.retention.size);
  const unit = size?.[2] ?? 'GB';
  const sizeCapGb = Number(size?.[1] ?? 0) * (unit.startsWith('T') ? 1024 : 1);
  const jobs = r.value.scrape_configs.map((j) => ({
    name: j.job_name,
    targets: j.targets,
    drops: dropsOf(j.metric_relabel_configs),
  }));
  return {
    ok: true,
    value: {
      timeCapDays: Number(timeRe.exec(r.value.retention.time)?.[1] ?? 0),
      sizeCapGb,
      dropMetrics: [...new Set(jobs.flatMap((j) => j.drops))],
      jobs,
    },
  };
}

export interface PromRender {
  timeCapDays: number;
  sizeCapGb: number;
  /** Drops per scrape job. */
  drops?: Record<string, string[]>;
}

export function renderPrometheus(p: PromRender): string {
  const job = (name: string, targets: string[], comment: string) => {
    const drops = p.drops?.[name] ?? [];
    return [
      `  # ${comment}`,
      `  - job_name: ${name}`,
      `    targets: [${targets.join(', ')}]`,
      drops.length === 0
        ? '    metric_relabel_configs: []'
        : [
            '    metric_relabel_configs:',
            '      - action: drop',
            '        source_labels: [__name__]',
            `        regex: ${drops.join('|')}`,
          ].join('\n'),
    ].join('\n');
  };
  return [
    '# Prometheus on obs-vm-01. Applied by /opt/ops/reconcile.sh (Ansible), not by ArgoCD.',
    '# Retention: whichever cap is reached first wins.',
    'retention:',
    `  time: ${p.timeCapDays}d`,
    `  size: ${p.sizeCapGb}GB`,
    '# metric_relabel_configs run on every scrape, before samples are stored.',
    'scrape_configs:',
    job(
      'kubernetes-apiservers',
      ['k8s.prod.pulsegrid.sim:443', 'k8s.stage.pulsegrid.sim:443'],
      'Control plane metrics from the managed clusters',
    ),
    job(
      'otel-gateway-spanmetrics',
      ['localhost:8889'],
      'Span metrics built by the OTel gateway (spanmetrics connector)',
    ),
    job('node-exporter', ['localhost:9100'], 'Host metrics'),
    '',
  ].join('\n');
}

// ------------------------------------------------------------------ SLO recording rules

const rulesSchema = z.object({
  groups: z.array(
    z.object({
      name: z.string(),
      rules: z.array(
        z.object({
          record: z.string().optional(),
          alert: z.string().optional(),
          expr: z.union([z.string(), z.number()]),
        }),
      ),
    }),
  ),
});

export function parseSloRules(text: string): FileParse<{ samplingBaseline: number }> {
  const r = parseWith(text, rulesSchema);
  if (!r.ok) return r;
  const rule = r.value.groups.flatMap((g) => g.rules).find((x) => x.record === 'sampling_baseline');
  if (!rule) return { ok: false, error: 'groups: no recording rule named sampling_baseline' };
  const m = /^(?:vector\()?\s*([0-9.]+)\s*\)?$/.exec(String(rule.expr).trim());
  const v = Number(m?.[1]);
  if (!m || !(v > 0 && v <= 1))
    return {
      ok: false,
      error: 'sampling_baseline: expr must be vector(<fraction between 0 and 1>)',
    };
  return { ok: true, value: { samplingBaseline: v } };
}

export function renderSloRules(baseline: number): string {
  return [
    '# SLO recording rules on obs-vm-01. Applied by Ansible.',
    '# Span metrics come from tail-sampled traces: every error is kept, but only a fraction of',
    '# OK traces. sampling_baseline must equal that fraction so OK counts scale back correctly.',
    'groups:',
    '  - name: slo-sampling',
    '    rules:',
    '      - record: sampling_baseline',
    `        expr: vector(${baseline.toFixed(2)})`,
    '      - record: slo:requests:rate5m',
    '        expr: sum(rate(traces_spanmetrics_calls_total{status_code!="STATUS_CODE_ERROR"}[5m])) / scalar(sampling_baseline) + sum(rate(traces_spanmetrics_calls_total{status_code="STATUS_CODE_ERROR"}[5m]))',
    '      - record: slo:errors:rate5m',
    '        expr: sum(rate(traces_spanmetrics_calls_total{status_code="STATUS_CODE_ERROR"}[5m]))',
    '',
  ].join('\n');
}

// ------------------------------------------------------------------ OTel gateway

const otelSchema = z
  .object({
    processors: z.object({
      tail_sampling: z.object({
        decision_wait: z.string().optional(),
        policies: z.array(
          z
            .object({
              name: z.string(),
              type: z.string(),
              probabilistic: z
                .object({ sampling_percentage: z.number().min(0).max(100) })
                .optional(),
            })
            .passthrough(),
        ),
      }),
    }),
  })
  .passthrough();

export function parseOtelGateway(text: string): FileParse<{ keepPct: number }> {
  const r = parseWith(text, otelSchema);
  if (!r.ok) return r;
  const p = r.value.processors.tail_sampling.policies.find((x) => x.type === 'probabilistic');
  const pct = p?.probabilistic?.sampling_percentage;
  if (pct === undefined)
    return {
      ok: false,
      error: 'processors.tail_sampling.policies: no probabilistic policy with sampling_percentage',
    };
  return { ok: true, value: { keepPct: pct } };
}

export function renderOtelGateway(keepPct: number): string {
  return [
    '# OTel gateway on obs-vm-01. Applied by Ansible.',
    'receivers:',
    '  otlp:',
    '    protocols:',
    '      grpc: { endpoint: ":4317" }',
    'processors:',
    '  tail_sampling:',
    '    decision_wait: 10s',
    '    policies:',
    '      - name: keep-errors',
    '        type: status_code',
    '        status_code: { status_codes: [ERROR] }',
    '      - name: keep-slow',
    '        type: latency',
    '        latency: { threshold_ms: 1000 }',
    '      - name: baseline',
    '        type: probabilistic',
    `        probabilistic: { sampling_percentage: ${keepPct} }`,
    'connectors:',
    '  spanmetrics:',
    '    dimensions: [{ name: http.route }, { name: http.status_code }]',
    'exporters:',
    '  prometheus: { endpoint: ":8889" }',
    '  otlp/tempo: { endpoint: "localhost:4417" }',
    '',
  ].join('\n');
}

// ------------------------------------------------------------------ Ansible host vars (UFW)

const ufwEntry = z.object({
  port: z.number().int().min(1).max(65535),
  proto: z.enum(['tcp', 'udp']).default('tcp'),
  from: z
    .string()
    .refine((v) => /^\d+\.\d+\.\d+\.\d+(\/\d+)?$/.test(v), 'from must be an IP or CIDR'),
  comment: z.string().optional(),
});
const hostVarsSchema = z.object({
  ufw_default_incoming: z.enum(['deny', 'allow']).default('deny'),
  ufw_rules: z.array(ufwEntry),
});
export type UfwEntry = z.infer<typeof ufwEntry>;

export function parseHostVars(text: string): FileParse<{ ufw: UfwEntry[] }> {
  const r = parseWith(text, hostVarsSchema);
  return r.ok ? { ok: true, value: { ufw: r.value.ufw_rules } } : r;
}

export const BASELINE_UFW: UfwEntry[] = [
  {
    port: 22,
    proto: 'tcp',
    from: '10.50.0.30',
    comment: 'SSH from the Teleport node agent on the bastion',
  },
  { port: 3000, proto: 'tcp', from: '10.50.0.0/24', comment: 'Grafana from the edge subnet' },
  { port: 4317, proto: 'tcp', from: '10.50.1.0/24', comment: 'OTLP from dev-k3s' },
  { port: 4317, proto: 'tcp', from: '10.50.2.0/24', comment: 'OTLP from stage' },
  { port: 4317, proto: 'tcp', from: '10.50.3.0/24', comment: 'OTLP from prod (zone a)' },
  { port: 4317, proto: 'tcp', from: '10.50.4.0/24', comment: 'OTLP from prod (zone b)' },
];

export function renderHostVars(rules: UfwEntry[]): string {
  return [
    `# ${OBS_VM} host configuration. /opt/ops/reconcile.sh applies this every hour.`,
    '# The playbook resets UFW to exactly this list. Hand-made rules on the host are removed.',
    'ufw_default_incoming: deny',
    'ufw_rules:',
    ...rules.map(
      (r) =>
        `  - { port: ${r.port}, proto: ${r.proto}, from: ${r.from}${r.comment ? `, comment: "${r.comment}"` : ''} }`,
    ),
    '',
  ].join('\n');
}

export function ufwAllows(
  rules: readonly { port: number; from: string }[],
  port: number,
  sourceIp: string,
): boolean {
  return rules.some(
    (r) =>
      r.port === port &&
      (r.from === sourceIp || (r.from.includes('/') && cidrContains(r.from, sourceIp))),
  );
}

// ------------------------------------------------------------------ editor validation

export type FileCheck = { ok: true } | { ok: false; error: string; line?: number };

/** Validates any repo file the Config editor can open. */
export function validateRepoFile(path: string, text: string): FileCheck {
  const pick = (): FileParse<unknown> => {
    if (/^apps\/platform-jobs\/[a-z]+\/values\.yaml$/.test(path)) return parseJobsValues(text);
    if (path === PROMETHEUS_PATH) return parsePrometheus(text);
    if (path === SLO_RULES_PATH) return parseSloRules(text);
    if (path === OTEL_GATEWAY_PATH) return parseOtelGateway(text);
    if (path === ANSIBLE_HOST_VARS_PATH) return parseHostVars(text);
    const v = parseValues(text);
    return v.ok ? { ok: true, value: v.values } : v;
  };
  const r = pick();
  return r.ok
    ? { ok: true }
    : { ok: false, error: r.error, ...(r.line !== undefined ? { line: r.line } : {}) };
}
