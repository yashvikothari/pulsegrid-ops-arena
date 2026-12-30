/**
 * The GitOps `values.yaml` format for every app. ArgoCD renders these into live objects.
 * parseValues returns friendly errors with line numbers (R15.4).
 */
import { parseDocument } from 'yaml';
import { z } from 'zod';
import { formatCpu, formatMemory, parseCpu, parseMemory } from './quantity';
import { WORKLOAD_NAMES } from './schema';
import type { EnvId, Resources, WorkloadName } from './types';

export interface PolicyRule {
  from: { app?: WorkloadName; namespace?: string }[];
  ports: number[];
}

export interface AppValues {
  image: { repository: string; tag: string };
  replicaCount: number;
  resources: Resources;
  networkPolicy: { enabled: boolean; ingress: PolicyRule[] };
  rollout?: { strategy: 'blueGreen'; autoPromotionEnabled: boolean };
}

export type ParseResult =
  { ok: true; values: AppValues } | { ok: false; error: string; line?: number };

const quantity = z.union([z.string(), z.number()]);
const rawSchema = z.object({
  image: z.object({ repository: z.string().min(1), tag: z.string().min(1) }),
  replicaCount: z.number().int().min(0).max(20),
  resources: z.object({
    requests: z.object({ cpu: quantity, memory: quantity }),
    limits: z.object({ cpu: quantity, memory: quantity }),
  }),
  networkPolicy: z
    .object({
      enabled: z.boolean(),
      ingress: z
        .array(
          z.object({
            from: z
              .array(
                z.object({
                  app: z.enum(WORKLOAD_NAMES).optional(),
                  namespace: z.string().optional(),
                }),
              )
              .default([]),
            ports: z.array(z.number().int().min(1).max(65535)).default([]),
          }),
        )
        .nullable()
        .default([]),
    })
    .default({ enabled: false, ingress: [] }),
  rollout: z
    .object({ strategy: z.literal('blueGreen'), autoPromotionEnabled: z.boolean() })
    .optional(),
});

const cache = new Map<string, ParseResult>();
const CACHE_MAX = 300;

export function parseValues(text: string): ParseResult {
  const hit = cache.get(text);
  if (hit) return hit;
  const result = parseUncached(text);
  if (cache.size >= CACHE_MAX) {
    const first = cache.keys().next().value;
    if (first !== undefined) cache.delete(first);
  }
  cache.set(text, result);
  return result;
}

function lineOf(text: string, offset: number | undefined): number | undefined {
  if (offset === undefined) return undefined;
  return text.slice(0, offset).split('\n').length;
}

function parseUncached(text: string): ParseResult {
  const doc = parseDocument(text, { prettyErrors: false });
  const err = doc.errors[0];
  if (err) {
    const line = err.linePos?.[0]?.line ?? lineOf(text, err.pos[0]);
    return { ok: false, error: `YAML syntax error: ${err.message.split('\n')[0]}`, line };
  }
  const raw: unknown = doc.toJS();
  const parsed = rawSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue?.path ?? [];
    let line: number | undefined;
    const node = doc.getIn(path, true) as { range?: [number, number, number] } | undefined;
    if (node && typeof node === 'object' && node.range) line = lineOf(text, node.range[0]);
    return {
      ok: false,
      error: `${path.join('.') || 'values'}: ${issue?.message ?? 'invalid'}`,
      line,
    };
  }
  const r = parsed.data.resources;
  const cpuReqM = parseCpu(r.requests.cpu);
  const cpuLimM = parseCpu(r.limits.cpu);
  const memReqMi = parseMemory(r.requests.memory);
  const memLimMi = parseMemory(r.limits.memory);
  if (cpuReqM === null || cpuLimM === null) {
    return { ok: false, error: 'resources: cpu must look like 250m or 1' };
  }
  if (memReqMi === null || memLimMi === null) {
    return { ok: false, error: 'resources: memory must look like 256Mi or 2Gi' };
  }
  if (cpuReqM > cpuLimM || memReqMi > memLimMi) {
    return { ok: false, error: 'resources: requests cannot be greater than limits' };
  }
  return {
    ok: true,
    values: {
      image: parsed.data.image,
      replicaCount: parsed.data.replicaCount,
      resources: { cpuReqM, cpuLimM, memReqMi, memLimMi },
      networkPolicy: {
        enabled: parsed.data.networkPolicy.enabled,
        ingress: (parsed.data.networkPolicy.ingress ?? []).map((rule) => ({
          from: rule.from.map((p) => ({
            ...(p.app ? { app: p.app } : {}),
            ...(p.namespace ? { namespace: p.namespace } : {}),
          })),
          ports: rule.ports,
        })),
      },
      ...(parsed.data.rollout ? { rollout: parsed.data.rollout } : {}),
    },
  };
}

export function valuesPath(workload: WorkloadName, env: EnvId): string {
  return `apps/${workload}/${env}/values.yaml`;
}

/** Renders values in the house style, with comments that explain the GitOps contract. */
export function renderValues(workload: WorkloadName, env: EnvId, v: AppValues): string {
  const lines = [
    `# PulseGrid GitOps values: ${workload} (${env})`,
    '# ArgoCD renders this file into live objects. Change it here, not with kubectl.',
    'image:',
    `  repository: ${v.image.repository}`,
    `  tag: ${v.image.tag}`,
    `replicaCount: ${v.replicaCount}`,
    'resources:',
    '  requests:',
    `    cpu: ${formatCpu(v.resources.cpuReqM)}`,
    `    memory: ${formatMemory(v.resources.memReqMi)}`,
    '  limits:',
    `    cpu: ${quoteCpu(formatCpu(v.resources.cpuLimM))}`,
    `    memory: ${formatMemory(v.resources.memLimMi)}`,
    'networkPolicy:',
    `  enabled: ${v.networkPolicy.enabled}`,
  ];
  if (v.networkPolicy.ingress.length === 0) {
    lines.push('  ingress: []');
  } else {
    lines.push('  ingress:');
    for (const rule of v.networkPolicy.ingress) {
      lines.push('    - from:');
      for (const p of rule.from) {
        const parts = [
          p.app ? `app: ${p.app}` : null,
          p.namespace ? `namespace: ${p.namespace}` : null,
        ].filter(Boolean);
        lines.push(
          `        - ${parts.join(', ') || '{}'}`.replace(/^(\s+- )(.*, .*)$/, '$1{ $2 }'),
        );
      }
      lines.push(`      ports: [${rule.ports.join(', ')}]`);
    }
  }
  if (v.rollout) {
    lines.push(
      'rollout:',
      `  strategy: ${v.rollout.strategy}`,
      `  autoPromotionEnabled: ${v.rollout.autoPromotionEnabled}`,
    );
  }
  return `${lines.join('\n')}\n`;
}

/** Quote whole-core CPU values ("1"), as Helm charts usually do. Both forms parse. */
function quoteCpu(s: string): string {
  return /^\d+$/.test(s) ? `"${s}"` : s;
}
