/** kubectl support for Phase 2 objects: CronJobs, Jobs, PVs, Secrets, and OpenSearch via exec curl. */
import { lastRun } from '../../sim/controllers/jobs';
import type { EnvId, World } from '../../sim/world/types';
import { age, table } from '../format';
import { flagStr, type ParsedArgs } from '../parse';
import { err, fail, lines, muted, out, type CliResult, type Line } from '../types';

export const EXTRA_ALIASES: Record<string, string> = {
  ...Object.fromEntries([
    ['secret', 'secrets'],
    ['secrets', 'secrets'],
  ]),
  cj: 'cronjobs',
  cronjob: 'cronjobs',
  cronjobs: 'cronjobs',
  job: 'jobs',
  jobs: 'jobs',
  pv: 'persistentvolumes',
  persistentvolume: 'persistentvolumes',
  persistentvolumes: 'persistentvolumes',
};

const dur = (s: number) =>
  s >= 60 ? `${Math.floor(s / 60)}m${Math.round(s % 60)}s` : `${Math.round(s)}s`;

function jobRows(world: World, env: EnvId) {
  return Object.values(world.clusters[env].cronJobs).flatMap((cj) =>
    cj.runs.map((r) => ({ cj, r, name: `${cj.name}-${r.id}` })),
  );
}

export function getExtra(world: World, env: EnvId, type: string, name?: string): CliResult | null {
  const c = world.clusters[env];
  switch (type) {
    case 'cronjobs': {
      const list = Object.values(c.cronJobs).filter((cj) => !name || cj.name === name);
      if (name && list.length === 0)
        return fail(`Error from server (NotFound): cronjobs.batch "${name}" not found`);
      if (list.length === 0) return { lines: [out('No resources found in pulsegrid namespace.')] };
      return {
        lines: table(
          ['NAME', 'SCHEDULE', 'SUSPEND', 'ACTIVE', 'LAST SCHEDULE', 'LAST RESULT', 'AGE'],
          list.map((cj) => {
            const r = lastRun(cj);
            return [
              cj.name,
              cj.schedule,
              String(cj.suspend),
              0,
              cj.lastScheduleTick === null ? '<none>' : age(world.tick - cj.lastScheduleTick),
              r?.status ?? '<none>',
              age(world.tick - cj.createdTick),
            ];
          }),
        ).map(out),
      };
    }
    case 'jobs': {
      const rows = jobRows(world, env).filter((x) => !name || x.name === name);
      if (rows.length === 0)
        return name
          ? fail(`Error from server (NotFound): jobs.batch "${name}" not found`)
          : { lines: [out('No resources found in pulsegrid namespace.')] };
      return {
        lines: table(
          ['NAME', 'STATUS', 'COMPLETIONS', 'DURATION', 'AGE'],
          rows.map(({ r, name: n }) => [
            n,
            r.status === 'Succeeded' ? 'Complete' : 'Failed',
            r.status === 'Succeeded' ? '1/1' : '0/1',
            dur(r.durationSec),
            age(world.tick - r.tick),
          ]),
        ).map(out),
      };
    }
    case 'persistentvolumes': {
      const list = c.pvs.filter((v) => !name || v.name === name);
      if (list.length === 0)
        return name
          ? fail(`Error from server (NotFound): persistentvolumes "${name}" not found`)
          : { lines: [out('No resources found')] };
      return {
        lines: table(
          [
            'NAME',
            'CAPACITY',
            'ACCESS MODES',
            'RECLAIM POLICY',
            'STATUS',
            'CLAIM',
            'STORAGECLASS',
            'AGE',
          ],
          list.map((v) => [
            v.name,
            `${v.capacityGi}Gi`,
            'RWO',
            v.reclaimPolicy,
            v.status,
            v.claim,
            v.storageClass,
            age(world.tick - v.createdTick),
          ]),
        ).map(out),
      };
    }
    case 'secrets': {
      const list = Object.entries(c.secrets).filter(([n]) => !name || n === name);
      if (list.length === 0)
        return name
          ? fail(`Error from server (NotFound): secrets "${name}" not found`)
          : { lines: [out('No resources found in pulsegrid namespace.')] };
      return {
        lines: table(
          ['NAME', 'TYPE', 'DATA', 'AGE'],
          list.map(([n, s]) => [
            n,
            'Opaque',
            Object.keys(s.data).length,
            age(world.tick - s.createdTick),
          ]),
        ).map(out),
      };
    }
  }
  return null;
}

export function describeExtra(
  world: World,
  env: EnvId,
  type: string,
  name: string,
): CliResult | null {
  const c = world.clusters[env];
  if (type === 'persistentvolumeclaims') {
    const pvc = c.pvcs.find((x) => x.name === name);
    if (!pvc)
      return fail(`Error from server (NotFound): persistentvolumeclaims "${name}" not found`);
    const pv = c.pvs.find((v) => v.name === pvc.volume);
    return {
      lines: [
        `Name:          ${pvc.name}`,
        `Namespace:     ${pvc.namespace}`,
        `StorageClass:  ${pvc.storageClass}`,
        `Status:        ${pvc.status}`,
        `Volume:        ${pvc.volume}`,
        `Capacity:      ${pvc.capacityGi}Gi`,
        `Reclaim:       ${pv?.reclaimPolicy ?? pvc.reclaimPolicy} (from the PersistentVolume)`,
        `Finalizers:    [kubernetes.io/pvc-protection]`,
        `Used By:       ${pvc.usedBy ? c.workloads[pvc.usedBy].pods.map((p) => p.name).join(', ') || pvc.usedBy : '<none>'}`,
        `Age:           ${age(world.tick - pvc.createdTick)}`,
      ].map(out),
    };
  }
  if (type === 'persistentvolumes') {
    const pv = c.pvs.find((v) => v.name === name);
    if (!pv) return fail(`Error from server (NotFound): persistentvolumes "${name}" not found`);
    const vol = Object.entries(world.volumes).find(([, v]) => v.pv === pv.name);
    return {
      lines: [
        `Name:            ${pv.name}`,
        `StorageClass:    ${pv.storageClass}`,
        `Status:          ${pv.status}`,
        `Claim:           ${pv.claim}`,
        `Reclaim Policy:  ${pv.reclaimPolicy}`,
        `Capacity:        ${pv.capacityGi}Gi`,
        `Source:          CSI volume ${vol?.[0] ?? '<unknown>'}`,
        ...(pv.status === 'Released'
          ? [
              '',
              'Note: the claim is gone but the volume is kept (Retain). Deleting this PV does not delete the cloud volume.',
            ]
          : []),
      ].map(out),
    };
  }
  if (type === 'cronjobs') {
    const cj = c.cronJobs[name];
    if (!cj) return fail(`Error from server (NotFound): cronjobs.batch "${name}" not found`);
    return {
      lines: [
        `Name:            ${cj.name}`,
        `Namespace:       ${cj.namespace}`,
        `Schedule:        ${cj.schedule}`,
        `Suspend:         ${cj.suspend}`,
        `Task:            ${cj.task}${cj.bucket ? ` (bucket ${cj.bucket})` : ''}`,
        ...(cj.timeoutSeconds ? [`Active Deadline: ${cj.timeoutSeconds}s`] : []),
        ...(cj.webhookUrl
          ? [`Env:             WEBHOOK_URL=${cj.webhookUrl}   (plaintext in the pod spec)`]
          : []),
        ...(cj.webhookSecretRef
          ? [
              `Env:             WEBHOOK_URL <set to the key '${cj.webhookSecretRef.key}' in secret '${cj.webhookSecretRef.name}'>`,
            ]
          : []),
        `Managed by:      ArgoCD application platform-jobs-${env}`,
        'Last runs:',
        ...(cj.runs.length
          ? cj.runs.map(
              (r) =>
                `  ${cj.name}-${r.id}  ${r.status}  ${dur(r.durationSec)}  ${age(world.tick - r.tick)} ago`,
            )
          : ['  <none>']),
      ].map(out),
    };
  }
  if (type === 'secrets') {
    const s = c.secrets[name];
    if (!s) return fail(`Error from server (NotFound): secrets "${name}" not found`);
    return {
      lines: [
        `Name:         ${name}`,
        'Namespace:    pulsegrid',
        'Type:         Opaque',
        `Last update:  ${age(world.tick - s.updatedTick)} ago (revision ${s.rev})`,
        '',
        'Data',
        '====',
        ...Object.entries(s.data).map(([k, v]) => `${k}:  ${v.length} bytes`),
      ].map(out),
    };
  }
  return null;
}

/** `kubectl logs cronjob/x` (latest run) or `kubectl logs job/x-N`. */
export function logsExtra(world: World, env: EnvId, target: string): CliResult | null {
  const [kind, name = ''] = target.split('/', 2);
  if (kind !== 'cronjob' && kind !== 'cj' && kind !== 'job') return null;
  const c = world.clusters[env];
  if (kind === 'job') {
    const row = jobRows(world, env).find((x) => x.name === name);
    if (!row) return fail(`Error from server (NotFound): jobs.batch "${name}" not found`);
    return {
      lines: row.r.log.map((l) => ({
        text: l,
        ...(row.r.status === 'Failed' && /ERROR|error|failed/.test(l)
          ? { tone: 'warn' as const }
          : {}),
      })),
    };
  }
  const cj = c.cronJobs[name];
  if (!cj) return fail(`Error from server (NotFound): cronjobs.batch "${name}" not found`);
  const r = lastRun(cj);
  if (!r) return { lines: [muted(`cronjob ${name} has not run yet`)] };
  return {
    lines: [
      muted(`(latest run: job/${cj.name}-${r.id}, ${r.status})`),
      ...r.log.map((l): Line =>
        r.status === 'Failed' && /ERROR|error|failed/.test(l)
          ? { text: l, tone: 'warn' as const }
          : out(l),
      ),
    ],
  };
}

export function deleteExtra(env: EnvId, type: string, name: string): CliResult | null {
  if (type === 'persistentvolumeclaims')
    return { lines: [], actions: [{ type: 'kube/deletePvc', env, name }] };
  if (type === 'persistentvolumes')
    return { lines: [], actions: [{ type: 'kube/deletePv', env, name }] };
  return null;
}

/** `kubectl patch secret X -p '{"stringData":{...}}'` (also accepts base64 `data`). */
export function patchSecret(world: World, env: EnvId, name: string, body: string): CliResult {
  if (!world.clusters[env].secrets[name])
    return fail(`Error from server (NotFound): secrets "${name}" not found`);
  let doc: unknown;
  try {
    doc = JSON.parse(body);
  } catch {
    return fail('error: unable to parse the patch as JSON');
  }
  const d = doc as { stringData?: Record<string, unknown>; data?: Record<string, unknown> };
  const data: Record<string, string> = {};
  for (const [k, v] of Object.entries(d.stringData ?? {})) data[k] = String(v);
  for (const [k, v] of Object.entries(d.data ?? {})) {
    try {
      data[k] = atob(String(v));
    } catch {
      return fail(`error: data.${k} is not valid base64`);
    }
  }
  if (Object.keys(data).length === 0)
    return fail(
      `error: patch must set stringData or data, for example '{"stringData":{"token":"..."}}'`,
    );
  return {
    lines: [],
    actions: [{ type: 'kube/patchSecret', env, name, data }],
    after: () => [
      muted(
        'Running pods still use the old value. Env vars from Secrets are read when a container starts.',
      ),
    ],
  };
}

/** `kubectl create job <name> --from=cronjob/<cj>` runs a CronJob now. */
export function createJob(env: EnvId, p: ParsedArgs): CliResult {
  const from = flagStr(p, 'from');
  const m = /^(?:cronjob|cj)\/(.+)$/.exec(from ?? '');
  if (p.positionals[1] !== 'job' || !m?.[1]) {
    return fail(
      'kubectl create is only simulated as: kubectl create job <name> --from=cronjob/<cronjob>.\nOther changes belong in git (Config tab) so ArgoCD applies them.',
    );
  }
  return { lines: [], actions: [{ type: 'jobs/trigger', env, name: m[1] }] };
}

// ------------------------------------------------------------------ OpenSearch REST via exec curl

export function opensearchCurl(
  world: World,
  method: string,
  path: string,
  body: string | undefined,
): CliResult {
  const os = world.data.opensearch;
  const unassigned =
    os.nodes <= os.replicas ? os.indices.length * os.primaryShards * os.replicas : 0;
  const status = unassigned > 0 ? 'yellow' : 'green';
  const json = (v: unknown) => ({ lines: lines(JSON.stringify(v, null, 2)) });
  const clean = path.replace(/\?.*$/, '');
  if (method === 'GET' && clean === '/_cluster/health') {
    return json({
      cluster_name: 'pulsegrid-search',
      status,
      number_of_nodes: os.nodes,
      active_primary_shards: os.indices.length * os.primaryShards,
      active_shards: os.indices.length * os.primaryShards,
      unassigned_shards: unassigned,
      active_shards_percent_as_number: Number(
        (
          (100 * os.primaryShards) /
          (os.primaryShards + (unassigned > 0 ? os.primaryShards * os.replicas : 0))
        ).toFixed(1),
      ),
    });
  }
  if (method === 'GET' && (clean === '/_cat/indices' || clean === '/_cat/indices/')) {
    return {
      lines: table(
        ['health', 'status', 'index', 'pri', 'rep', 'docs.count'],
        os.indices.map((i, n) => [
          status,
          'open',
          i,
          os.primaryShards,
          os.replicas,
          120_000 * (n + 2),
        ]),
      ).map(out),
    };
  }
  if (method === 'GET' && clean === '/_cat/shards') {
    const rows: (string | number)[][] = [];
    for (const i of os.indices) {
      for (let s = 0; s < os.primaryShards; s++) {
        rows.push([i, s, 'p', 'STARTED', 'opensearch-0']);
        for (let r = 0; r < os.replicas; r++)
          rows.push([
            i,
            s,
            'r',
            os.nodes > r + 1 ? 'STARTED' : 'UNASSIGNED',
            os.nodes > r + 1 ? `opensearch-${r + 1}` : '',
          ]);
      }
    }
    return {
      lines: table(['index', 'shard', 'prirep', 'state', 'node'], rows.slice(0, 30))
        .map(out)
        .concat(rows.length > 30 ? [muted(`… ${rows.length - 30} more`)] : []),
    };
  }
  if (method === 'GET' && clean === '/_cluster/allocation/explain') {
    if (unassigned === 0)
      return fail('{"error":"unable to find any unassigned shards to explain"}');
    return json({
      index: os.indices[0],
      shard: 0,
      primary: false,
      current_state: 'unassigned',
      can_allocate: 'no',
      allocate_explanation:
        'cannot allocate because allocation is not permitted to any of the nodes',
      node_allocation_decisions: [
        {
          node_name: 'opensearch-0',
          deciders: [
            {
              decider: 'same_shard',
              decision: 'NO',
              explanation: 'a copy of this shard is already allocated to this node',
            },
          ],
        },
      ],
    });
  }
  if (method === 'PUT' && /^\/(_all\/|[a-z0-9*,-]+\/)?_settings$/.test(clean)) {
    let doc: unknown;
    try {
      doc = JSON.parse(body ?? '');
    } catch {
      return fail('{"error":"request body is required and must be JSON"}');
    }
    const d = doc as {
      index?: { number_of_replicas?: unknown };
      number_of_replicas?: unknown;
      'index.number_of_replicas'?: unknown;
    };
    const n = d.index?.number_of_replicas ?? d.number_of_replicas ?? d['index.number_of_replicas'];
    if (n === undefined) return fail('{"error":"only index.number_of_replicas is simulated"}');
    return { lines: [], actions: [{ type: 'opensearch/setReplicas', replicas: Number(n) }] };
  }
  if (method === 'DELETE') {
    const index = clean.replace(/^\//, '');
    return { lines: [], actions: [{ type: 'opensearch/deleteIndex', index }] };
  }
  return {
    lines: [
      err(`{"error":"no handler found for uri [${path}] and method [${method}]"}`),
      muted(
        'Simulated: GET /_cluster/health, /_cat/indices, /_cat/shards, /_cluster/allocation/explain, PUT /_settings, DELETE /<index>',
      ),
    ],
  };
}
