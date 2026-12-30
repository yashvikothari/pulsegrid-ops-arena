/**
 * The single action dispatcher (R10.9, design.md §7). Pure: (World, Action) → new World.
 * Imperative kube changes apply immediately; the ArgoCD controller may revert them next tick.
 */
import { produce } from 'immer';
import { getMission } from '../../data/missions';
import { completeSync, onRemoteAdvanced, startSync } from '../controllers/argocd';
import { ensureReplicaSet } from '../controllers/kube';
import { runCronJob } from '../controllers/jobs';
import { abort, promote, retry } from '../controllers/rollouts';
import { faultDef } from '../faults/registry';
import { pushEvent } from '../world/events';
import { fileAt, modifiedFiles, planRevert } from '../world/git';
import { commitLocal, pull, push } from '../world/gitOps';
import type { World } from '../world/types';
import type { Action, ActionMeta, ActionResult } from './types';

/** A tsh certificate lasts 12 simulated hours (360 ticks at 120 simulated seconds each). */
export const TSH_TTL_TICKS = 360;

/** Databases reachable through Teleport. pg-prod is the managed prod cluster. */
export const DB_NAMES = { 'pg-prod': true, 'pg-stage': true, 'pg-dev': true } as const;

function dbFor(
  w: World,
  db?: string,
):
  | { tables: World['data']['postgres']['tables']; indexes: World['data']['postgres']['indexes'] }
  | undefined {
  if (!db || db === 'pg-prod') return w.data.postgres;
  return w.data.databases[db];
}

const fail = (error: string): ActionResult => ({ ok: false, error });
const ok = (message?: string): ActionResult => ({ ok: true, ...(message ? { message } : {}) });

function apply(w: World, a: Action): ActionResult {
  switch (a.type) {
    case 'cli/run':
      return ok();
    case 'session/useContext':
      w.session.kubeContext = a.env;
      return ok(`Switched to context "${a.env}".`);

    case 'kube/scale': {
      if (!Number.isInteger(a.replicas) || a.replicas < 0 || a.replicas > 20)
        return fail('replicas must be an integer between 0 and 20');
      const wl = w.clusters[a.env].workloads[a.name];
      wl.replicas = a.replicas;
      return ok(
        `${wl.kind.toLowerCase()}.${wl.kind === 'Rollout' ? 'argoproj.io' : 'apps'}/${a.name} scaled`,
      );
    }
    case 'kube/setImage': {
      const wl = w.clusters[a.env].workloads[a.name];
      wl.tag = a.tag;
      wl.currentRs = ensureReplicaSet(wl, w.tick);
      return ok(`${wl.kind.toLowerCase()}/${a.name} image updated`);
    }
    case 'kube/patchResources': {
      const wl = w.clusters[a.env].workloads[a.name];
      const next = { ...wl.resources, ...a.resources };
      if (next.cpuReqM > next.cpuLimM || next.memReqMi > next.memLimMi) {
        return fail(
          'The request is invalid: resources.requests must be less than or equal to resources.limits',
        );
      }
      wl.resources = next;
      wl.currentRs = ensureReplicaSet(wl, w.tick);
      return ok(`${wl.kind.toLowerCase()}/${a.name} patched`);
    }
    case 'kube/rolloutUndo': {
      const wl = w.clusters[a.env].workloads[a.name];
      const previous = [...wl.replicaSets]
        .filter((rs) => rs.hash !== wl.currentRs)
        .sort((x, y) => y.createdTick - x.createdTick)[0];
      if (!previous) return fail(`error: no rollout history found for ${a.name}`);
      wl.tag = previous.tag;
      wl.resources = { ...previous.resources };
      wl.currentRs = ensureReplicaSet(wl, w.tick);
      return ok(`${wl.kind.toLowerCase()}/${a.name} rolled back`);
    }
    case 'kube/deletePod': {
      for (const wl of Object.values(w.clusters[a.env].workloads)) {
        const i = wl.pods.findIndex((p) => p.name === a.pod);
        if (i >= 0) {
          wl.pods.splice(i, 1);
          return ok(`pod "${a.pod}" deleted`);
        }
      }
      return fail(`Error from server (NotFound): pods "${a.pod}" not found`);
    }
    case 'kube/deleteNetworkPolicy': {
      const c = w.clusters[a.env];
      const i = c.networkPolicies.findIndex((p) => p.name === a.name);
      if (i < 0)
        return fail(
          `Error from server (NotFound): networkpolicies.networking.k8s.io "${a.name}" not found`,
        );
      c.networkPolicies.splice(i, 1);
      return ok(`networkpolicy.networking.k8s.io "${a.name}" deleted`);
    }
    case 'rollouts/promote':
    case 'rollouts/abort':
    case 'rollouts/retry': {
      const wl = w.clusters[a.env].workloads[a.name];
      const fn =
        a.type === 'rollouts/promote' ? promote : a.type === 'rollouts/abort' ? abort : retry;
      const r = fn(w, a.env, wl);
      return r.ok ? ok(r.message) : fail(`Error: ${r.error}`);
    }

    case 'argo/setPolicy': {
      const app = w.argo.apps[a.app];
      if (!app) return fail(`application '${a.app}' not found`);
      if (a.autoSync !== undefined) app.autoSync = a.autoSync;
      if (a.selfHeal !== undefined) app.selfHeal = a.selfHeal;
      if (!app.autoSync) app.selfHeal = false;
      pushEvent(w, {
        level: 'info',
        source: 'argocd',
        env: app.env,
        reason: 'PolicyChanged',
        object: `application/${app.name}`,
        message: `sync policy: ${app.autoSync ? 'automated' : 'manual'}${app.selfHeal ? ' (selfHeal)' : ''}`,
      });
      return ok();
    }
    case 'argo/sync': {
      const app = w.argo.apps[a.app];
      if (!app) return fail(`application '${a.app}' not found`);
      if (app.operation) return fail(`another operation is already in progress for '${a.app}'`);
      startSync(w, app, w.git.remoteHead);
      return ok();
    }
    case 'argo/syncComplete':
      return completeSync(w, a.app) ? ok() : fail(`no sync in progress for '${a.app}'`);

    case 'git/editFile': {
      const head = fileAt(w.git, w.git.localHead, a.path);
      if (head === undefined) return fail(`error: pathspec '${a.path}' did not match any file`);
      if (a.content === head) delete w.git.workingTree[a.path];
      else w.git.workingTree[a.path] = a.content;
      return ok();
    }
    case 'git/discard':
      if (a.path) delete w.git.workingTree[a.path];
      else w.git.workingTree = {};
      return ok();
    case 'git/commit': {
      const files = modifiedFiles(w.git);
      if (files.length === 0) return fail('nothing to commit, working tree clean');
      if (!a.message.trim()) return fail('Aborting commit due to empty commit message.');
      const changes = Object.fromEntries(files.map((p) => [p, w.git.workingTree[p] ?? '']));
      const sha = commitLocal(w, changes, a.message.trim());
      return ok(`[main ${sha}] ${a.message.trim()}\n ${files.length} file(s) changed`);
    }
    case 'git/commitAndPush': {
      const head = fileAt(w.git, w.git.localHead, a.path);
      if (head === undefined) return fail(`error: pathspec '${a.path}' did not match any file`);
      if (head === a.content) return fail('nothing to commit, working tree clean');
      if (w.git.localHead !== w.git.remoteHead) {
        const p = pull(w);
        if (!p.ok) return fail(p.error);
      }
      const sha = commitLocal(w, { [a.path]: a.content }, a.message.trim() || `update ${a.path}`);
      const from = w.git.remoteHead;
      const r = push(w);
      if (r.ok) onRemoteAdvanced(w, from);
      return r.ok ? ok(`[main ${sha}] pushed to origin/main`) : fail(r.error);
    }
    case 'git/revert': {
      const plan = planRevert(w.git, a.sha);
      if (!plan.ok) return fail(plan.error);
      if (modifiedFiles(w.git).some((p) => p in plan.changes)) {
        return fail(
          'error: your local changes would be overwritten by revert.\nhint: commit or discard them first.',
        );
      }
      const firstLine = plan.commit.message.split('\n')[0] ?? '';
      const sha = commitLocal(w, plan.changes, `Revert "${firstLine}"`);
      return ok(
        `[main ${sha}] Revert "${firstLine}"\n ${Object.keys(plan.changes).length} file(s) changed`,
      );
    }
    case 'git/push': {
      const from = w.git.remoteHead;
      const r = push(w);
      if (r.ok) onRemoteAdvanced(w, from);
      return r.ok ? ok(r.message) : fail(r.error);
    }
    case 'git/pull': {
      const r = pull(w);
      return r.ok ? ok(r.message) : fail(r.error);
    }

    case 'edge/update': {
      const { imgproxyRule, ...rest } = a.patch;
      Object.assign(w.edge, rest);
      if (imgproxyRule) Object.assign(w.edge.imgproxyRule, imgproxyRule);
      pushEvent(w, {
        level: 'info',
        source: 'edge',
        reason: 'ConfigChanged',
        message: `edge config updated: ${Object.keys(a.patch).join(', ')}`,
      });
      return ok();
    }
    case 'edge/wafRule': {
      const rule = w.edge.wafRules.find((r) => r.id === a.id);
      if (!rule) return fail(`WAF rule '${a.id}' not found`);
      if (a.mode) rule.mode = a.mode;
      if (a.addException && !rule.pathExceptions.includes(a.addException)) {
        if (!a.addException.startsWith('/')) return fail('path exceptions must start with /');
        rule.pathExceptions.push(a.addException);
      }
      if (a.removeException)
        rule.pathExceptions = rule.pathExceptions.filter((p) => p !== a.removeException);
      pushEvent(w, {
        level: 'info',
        source: 'edge',
        reason: 'WafRuleChanged',
        message: `WAF rule ${rule.id}: mode=${rule.mode}, exceptions=[${rule.pathExceptions.join(', ')}]`,
      });
      return ok();
    }

    case 'tsh/login':
      w.session.tshLoggedIn = true;
      w.session.tshExpiresTick = w.tick + TSH_TTL_TICKS;
      pushEvent(w, {
        level: 'info',
        source: 'session',
        reason: 'CertIssued',
        message: `Teleport issued a 12h certificate for ${a.user ?? 'oncall'}`,
      });
      return ok();
    case 'tsh/logout':
      w.session.tshLoggedIn = false;
      w.session.tshExpiresTick = null;
      w.session.tshDb = null;
      return ok('Logged out.');
    case 'tsh/dbLogin':
      if (!w.session.tshLoggedIn) return fail('ERROR: not logged in. Run tsh login first.');
      w.session.tshDb = a.db;
      return ok();

    case 'db/vacuum': {
      const target = dbFor(w, a.db);
      if (!target) return fail(`FATAL:  database "${a.db}" does not exist`);
      const tables = target.tables.filter((t) => !a.table || t.name === a.table);
      if (tables.length === 0) return fail(`ERROR:  relation "${a.table}" does not exist`);
      for (const t of tables) {
        t.deadTup = 0;
        t.lastAutovacuumTick = w.tick;
      }
      if (a.full)
        for (const ix of target.indexes)
          if (tables.some((t) => t.name === ix.table)) ix.bloatPct = 0;
      pushEvent(w, {
        level: a.full ? 'warn' : 'info',
        source: 'data',
        reason: 'Vacuum',
        message: `${a.full ? 'VACUUM FULL (ACCESS EXCLUSIVE lock)' : 'VACUUM'} ${a.table ?? '(all tables)'} on ${a.db ?? 'pg-prod'}`,
      });
      return ok(a.full ? 'VACUUM' : 'VACUUM');
    }
    case 'db/reindex': {
      const target = dbFor(w, a.db);
      const ix = target?.indexes.find((x) => x.name === a.index);
      if (!target || !ix) return fail(`ERROR:  relation "${a.index}" does not exist`);
      ix.bloatPct = 0;
      ix.sizeMb = Math.round(ix.sizeMb * 0.4);
      return ok('REINDEX');
    }
    case 'tsh/proxyDb': {
      if (!w.session.tshLoggedIn) return fail('ERROR: not logged in. Run tsh login first.');
      if (!(a.db in DB_NAMES)) return fail(`ERROR: database "${a.db}" not found. Run tsh db ls.`);
      if (a.port < 1024 || a.port > 65535)
        return fail('ERROR: --port must be between 1024 and 65535');
      w.session.dbTunnels[String(a.port)] = a.db;
      return ok();
    }

    case 'kube/deletePvc': {
      const c = w.clusters[a.env];
      const pvc = c.pvcs.find((p) => p.name === a.name);
      if (!pvc)
        return fail(`Error from server (NotFound): persistentvolumeclaims "${a.name}" not found`);
      if (pvc.usedBy !== null) {
        pvc.status = 'Terminating';
        pushEvent(w, {
          level: 'warn',
          source: 'kube',
          env: a.env,
          reason: 'FailedDelete',
          object: `persistentvolumeclaim/${pvc.name}`,
          message: `PVC is mounted by ${pvc.usedBy} pods. kubernetes.io/pvc-protection keeps it Terminating until those pods are gone.`,
        });
        return ok(
          `persistentvolumeclaim "${pvc.name}" deleted\n(it stays Terminating: the claim is still mounted by ${pvc.usedBy})`,
        );
      }
      c.pvcs = c.pvcs.filter((p) => p !== pvc);
      const pv = c.pvs.find((v) => v.name === pvc.volume);
      if (pv) {
        if (pv.reclaimPolicy === 'Delete') {
          c.pvs = c.pvs.filter((v) => v !== pv);
          for (const [id, vol] of Object.entries(w.volumes))
            if (vol.pv === pv.name) delete w.volumes[id];
        } else {
          pv.status = 'Released';
          for (const vol of Object.values(w.volumes))
            if (vol.pv === pv.name) vol.state = 'available';
        }
      }
      return ok(`persistentvolumeclaim "${pvc.name}" deleted`);
    }
    case 'kube/patchPv': {
      const pv = w.clusters[a.env].pvs.find((v) => v.name === a.name);
      if (!pv) return fail(`Error from server (NotFound): persistentvolumes "${a.name}" not found`);
      pv.reclaimPolicy = a.reclaimPolicy;
      return ok(`persistentvolume/${a.name} patched`);
    }
    case 'db/read':
      return ok();
    case 'db/setAutovacuum': {
      const target = a.db && a.db !== 'pg-prod' ? w.data.databases[a.db] : undefined;
      if (!a.db || a.db === 'pg-prod')
        return fail(
          'ERROR:  permission denied: prod table settings are managed in the provider console and by the platform team',
        );
      if (!target?.tables.some((t) => t.name === a.table))
        return fail(`ERROR:  relation "${a.table}" does not exist`);
      target.autovacuum = a.on;
      return ok('ALTER TABLE');
    }
    case 'kube/deletePv': {
      const c = w.clusters[a.env];
      const pv = c.pvs.find((v) => v.name === a.name);
      if (!pv) return fail(`Error from server (NotFound): persistentvolumes "${a.name}" not found`);
      if (pv.status === 'Bound')
        return fail(
          `error: persistentvolume "${pv.name}" is bound to ${pv.claim}. kubernetes.io/pv-protection blocks the delete; delete the claim first.`,
        );
      c.pvs = c.pvs.filter((v) => v !== pv);
      // Retain means Kubernetes never deletes the cloud disk: it is left unattached.
      for (const vol of Object.values(w.volumes)) if (vol.pv === pv.name) vol.pv = null;
      return ok(`persistentvolume "${pv.name}" deleted`);
    }
    case 'cloud/deleteVolume': {
      const vol = w.volumes[a.volumeId];
      if (!vol)
        return fail(
          `An error occurred (InvalidVolume.NotFound) when calling the DeleteVolume operation: The volume '${a.volumeId}' does not exist.`,
        );
      if (vol.state === 'in-use')
        return fail(
          `An error occurred (VolumeInUse) when calling the DeleteVolume operation: Volume ${a.volumeId} is currently attached.`,
        );
      if (vol.pv !== null)
        return fail(
          `An error occurred (VolumeInUse) when calling the DeleteVolume operation: Volume ${a.volumeId} still backs PersistentVolume ${vol.pv}. Delete the PV first.`,
        );
      delete w.volumes[a.volumeId];
      return ok();
    }
    case 'kube/patchSecret': {
      const sec = w.clusters[a.env].secrets[a.name];
      if (!sec) return fail(`Error from server (NotFound): secrets "${a.name}" not found`);
      Object.assign(sec.data, a.data);
      sec.rev += 1;
      sec.updatedTick = w.tick;
      pushEvent(w, {
        level: 'info',
        source: 'kube',
        env: a.env,
        reason: 'SecretUpdated',
        object: `secret/${a.name}`,
        message: `secret ${a.name} updated (keys: ${Object.keys(a.data).join(', ')}). Running pods keep the values they started with.`,
      });
      return ok(`secret/${a.name} patched`);
    }
    case 'jobs/trigger': {
      const cj = runCronJob(w, a.env, a.name, true);
      if (!cj) return fail(`Error from server (NotFound): cronjobs.batch "${a.name}" not found`);
      const run = cj.runs[cj.runs.length - 1];
      return ok(`job.batch/${a.name}-${run?.id ?? 0} created (${run?.status ?? 'Unknown'})`);
    }
    case 's3/putLifecycle': {
      w.data.s3[a.bucket].lifecycle = a.rule;
      pushEvent(w, {
        level: 'info',
        source: 'data',
        reason: 'LifecycleChanged',
        message: `s3://${a.bucket} lifecycle: ${a.rule ? JSON.stringify(a.rule) : 'removed'}`,
      });
      return ok();
    }
    case 'opensearch/setReplicas': {
      if (!Number.isInteger(a.replicas) || a.replicas < 0 || a.replicas > 5)
        return fail('{"error":"number_of_replicas must be 0..5"}');
      w.data.opensearch.replicas = a.replicas;
      return ok('{"acknowledged":true}');
    }
    case 'opensearch/deleteIndex': {
      if (!w.data.opensearch.indices.includes(a.index))
        return fail(
          `{"error":{"type":"index_not_found_exception","reason":"no such index [${a.index}]"},"status":404}`,
        );
      w.data.opensearch.indices = w.data.opensearch.indices.filter((i) => i !== a.index);
      return ok('{"acknowledged":true}');
    }
    case 'vm/ufwAllow': {
      const vm = w.vms[a.vm];
      if (!vm) return fail(`ssh: Could not resolve hostname ${a.vm}`);
      if (!vm.ufw.some((r) => r.port === a.port && r.from === a.from && r.proto === a.proto))
        vm.ufw.push({ port: a.port, proto: a.proto, from: a.from });
      return ok('Rule added');
    }
    case 'vm/ufwDelete': {
      const vm = w.vms[a.vm];
      if (!vm) return fail(`ssh: Could not resolve hostname ${a.vm}`);
      const before = vm.ufw.length;
      vm.ufw = vm.ufw.filter((r) => !(r.port === a.port && r.from === a.from));
      return before === vm.ufw.length
        ? fail('Could not delete non-existent rule')
        : ok('Rule deleted');
    }
    case 'vm/reconcile': {
      const vm = w.vms[a.vm];
      if (!vm) return fail(`ssh: Could not resolve hostname ${a.vm}`);
      if (a.op === 'start') vm.reconcile.runRequested = true;
      else vm.reconcile.enabled = a.op === 'enable';
      return ok();
    }

    case 's3/rm': {
      const b = w.data.s3[a.bucket];
      const keys = Object.keys(b.objects).filter((k) => {
        const latest = b.objects[k]?.[0];
        if (!latest || latest.isDeleteMarker) return false;
        return a.recursive ? k.startsWith(a.key) : k === a.key;
      });
      if (keys.length === 0) return fail(`delete failed: s3://${a.bucket}/${a.key} not found`);
      for (const k of keys) {
        if (b.versioning === 'Enabled') {
          b.objects[k]?.unshift({
            versionId: `dm${w.tick.toString(36)}FAKE${k.length}`,
            size: 0,
            tick: w.tick,
            isDeleteMarker: true,
          });
        } else {
          delete b.objects[k];
        }
      }
      pushEvent(w, {
        level: 'warn',
        source: 'data',
        reason: 'S3Delete',
        message: `deleted ${keys.length} object(s) from s3://${a.bucket}/${a.key}`,
      });
      return ok(keys.map((k) => `delete: s3://${a.bucket}/${k}`).join('\n'));
    }
    case 's3/deleteVersion': {
      const versions = w.data.s3[a.bucket].objects[a.key];
      const i = versions?.findIndex((v) => v.versionId === a.versionId) ?? -1;
      if (!versions || i < 0)
        return fail('An error occurred (NoSuchVersion) when calling the DeleteObject operation');
      const [removed] = versions.splice(i, 1);
      if (versions.length === 0) delete w.data.s3[a.bucket].objects[a.key];
      return ok(
        JSON.stringify(
          { DeleteMarker: removed?.isDeleteMarker ?? false, VersionId: a.versionId },
          null,
          4,
        ),
      );
    }
    case 's3/setVersioning': {
      const b = w.data.s3[a.bucket];
      if (a.status === 'Suspended' && b.versioning === 'Disabled')
        return fail('versioning was never enabled on this bucket');
      b.versioning = a.status;
      return ok();
    }

    case 'fault/set': {
      const def = faultDef(a.id);
      const active = a.id in w.faults;
      if (a.on && !active) {
        def.inject(w);
        w.faults[a.id] = { since: w.tick };
      } else if (!a.on && active) {
        def.revert(w);
        delete w.faults[a.id];
      }
      pushEvent(w, {
        level: a.on ? 'warn' : 'info',
        source: 'system',
        reason: a.on ? 'FaultInjected' : 'FaultReverted',
        message: `${def.label} ${a.on ? 'on' : 'off'}`,
      });
      return ok();
    }

    case 'mission/begin': {
      const m = w.mission;
      if (!m || m.status !== 'briefing') return fail('no mission is waiting to start');
      m.status = 'active';
      m.startTick = w.tick;
      pushEvent(w, {
        level: 'warn',
        source: 'system',
        reason: 'IncidentStarted',
        message: 'Incident clock started.',
      });
      return ok();
    }
    case 'mission/revealHint': {
      const m = w.mission;
      if (!m || (m.status !== 'active' && m.status !== 'checkpoint'))
        return fail('no active mission');
      const def = getMission(m.id);
      if (!def?.objectives.some((o) => o.id === a.objectiveId))
        return fail(`unknown objective ${a.objectiveId}`);
      const current = m.hintsUsed[a.objectiveId] ?? 0;
      if (a.tier !== current + 1) return fail('hints unlock in order');
      m.hintsUsed[a.objectiveId] = a.tier;
      return ok();
    }
    case 'mission/answerCheckpoint': {
      const m = w.mission;
      if (!m || m.status !== 'checkpoint') return fail('the checkpoint is not open');
      const def = getMission(m.id);
      if (!def) return fail(`unknown mission ${m.id}`);
      if (!def.checkpoint.options.some((o) => o.id === a.optionId))
        return fail(`unknown option ${a.optionId}`);
      m.checkpoint = { optionId: a.optionId, correct: a.optionId === def.checkpoint.correctId };
      m.status = 'complete';
      return ok();
    }
    case 'mission/abandon': {
      const m = w.mission;
      if (!m || m.status === 'complete' || m.status === 'abandoned')
        return fail('no mission in progress');
      m.status = 'abandoned';
      return ok();
    }
  }
}

export interface ReduceOutput {
  world: World;
  result: ActionResult;
}

/** Applies one action. Successful actions are recorded in actionLog for anti-pattern checks. */
export function reduce(
  world: World,
  action: Action,
  meta: ActionMeta = { source: 'ui' },
): ReduceOutput {
  const box: { result: ActionResult } = { result: { ok: true } };
  const next = produce(world, (d) => {
    box.result = apply(d, action);
    if (box.result.ok) {
      d.actionLog.push({
        tick: d.tick,
        type: action.type,
        source: meta.source,
        ...(meta.raw ? { raw: meta.raw } : {}),
        action: { ...action },
      });
    }
  });
  return { world: box.result.ok ? next : world, result: box.result };
}

/** Applies actions in order, stopping at the first failure. */
export function reduceAll(
  world: World,
  actions: Action[],
  meta?: ActionMeta,
): { world: World; results: ActionResult[] } {
  let w = world;
  const results: ActionResult[] = [];
  for (const a of actions) {
    const out = reduce(w, a, meta);
    w = out.world;
    results.push(out.result);
    if (!out.result.ok) break;
  }
  return { world: w, results };
}
