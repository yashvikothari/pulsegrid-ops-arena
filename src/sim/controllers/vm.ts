/**
 * VM configuration management (Phase 2). The Obs-VM is not in Kubernetes, so ArgoCD does not
 * manage it. A systemd timer runs /opt/ops/reconcile.sh, which pulls the GitOps repo and runs
 * Ansible: UFW is reset to the host vars in git, and the Obs-VM config files are applied.
 */
import { pushEvent } from '../world/events';
import { fileAt } from '../world/git';
import {
  ANSIBLE_HOST_VARS_PATH,
  OTEL_GATEWAY_PATH,
  parseHostVars,
  parseOtelGateway,
  parsePrometheus,
  parseSloRules,
  PROMETHEUS_PATH,
  SLO_RULES_PATH,
  type FileParse,
} from '../world/opsConfig';
import type { World } from '../world/types';
import { timestampFor } from './clock';

const LOG_MAX = 40;

function log(w: World, vmName: string, lines: string[]): void {
  const vm = w.vms[vmName];
  if (!vm) return;
  vm.reconcile.log.push(...lines);
  if (vm.reconcile.log.length > LOG_MAX)
    vm.reconcile.log.splice(0, vm.reconcile.log.length - LOG_MAX);
}

/** Runs the playbook once against `origin/main`. Returns false if any task failed. */
export function reconcileVm(w: World, vmName: string): boolean {
  const vm = w.vms[vmName];
  if (!vm) return false;
  const ts = timestampFor(w.tick);
  const head = w.git.remoteHead;
  const lines = [
    `${ts} reconcile.sh: git pull pulsegrid/gitops (main ${head})`,
    `${ts} ansible-playbook site.yml --limit ${vmName}`,
  ];
  let ok = true;
  const step = <T>(
    name: string,
    path: string,
    parse: (t: string) => FileParse<T>,
    apply: (v: T) => string,
  ): void => {
    const text = fileAt(w.git, head, path);
    if (text === undefined) {
      lines.push(`${ts} TASK [${name}] skipped: ${path} not found`);
      return;
    }
    const r = parse(text);
    if (!r.ok) {
      ok = false;
      lines.push(`${ts} TASK [${name}] FAILED: ${path}${r.line ? `:${r.line}` : ''} ${r.error}`);
      return;
    }
    lines.push(`${ts} TASK [${name}] ${apply(r.value)}`);
  };
  step('ufw', ANSIBLE_HOST_VARS_PATH, parseHostVars, (v) => {
    const before = JSON.stringify(vm.ufw);
    const manual = vm.ufw.filter(
      (r) => !v.ufw.some((d) => d.port === r.port && d.from === r.from && d.proto === r.proto),
    );
    vm.ufw = v.ufw.map((r) => ({ port: r.port, proto: r.proto, from: r.from }));
    const removed = manual.length
      ? `; removed rules not in git: ${manual.map((r) => `${r.port}/${r.proto} from ${r.from}`).join(', ')}`
      : '';
    return `${before === JSON.stringify(vm.ufw) ? 'ok' : 'changed'}: ufw reset to ${vm.ufw.length} rule(s) from git${removed}`;
  });
  step('prometheus', PROMETHEUS_PATH, parsePrometheus, (v) => {
    const p = w.obs.prometheus;
    const changed =
      p.sizeCapGb !== v.sizeCapGb ||
      p.timeCapDays !== v.timeCapDays ||
      JSON.stringify(p.dropMetrics) !== JSON.stringify(v.dropMetrics);
    p.sizeCapGb = v.sizeCapGb;
    p.timeCapDays = v.timeCapDays;
    p.dropMetrics = v.dropMetrics;
    return `${changed ? 'changed: reloaded' : 'ok'}: retention ${v.timeCapDays}d / ${v.sizeCapGb}GB, ${v.dropMetrics.length} dropped metric(s)`;
  });
  step('slo-rules', SLO_RULES_PATH, parseSloRules, (v) => {
    const changed = w.obs.samplingBaseline !== v.samplingBaseline;
    w.obs.samplingBaseline = v.samplingBaseline;
    return `${changed ? 'changed' : 'ok'}: sampling_baseline = ${v.samplingBaseline}`;
  });
  step('otel-gateway', OTEL_GATEWAY_PATH, parseOtelGateway, (v) => {
    const changed = w.obs.otel.keepPct !== v.keepPct;
    w.obs.otel.keepPct = v.keepPct;
    return `${changed ? 'changed: restarted' : 'ok'}: tail sampling keeps ${v.keepPct}% of OK traces`;
  });
  lines.push(`${ts} PLAY RECAP ${vmName}: ${ok ? 'ok' : 'failed=1'}`);
  log(w, vmName, lines);
  vm.reconcile.lastRunTick = w.tick;
  vm.reconcile.runRequested = false;
  if (!ok)
    pushEvent(w, {
      level: 'warn',
      source: 'obs',
      reason: 'ReconcileFailed',
      message: `ansible reconcile on ${vmName} failed; see /var/log/ansible/reconcile.log`,
    });
  return ok;
}

export function vmStage(w: World): void {
  for (const vm of Object.values(w.vms)) {
    const due =
      vm.reconcile.enabled && w.tick - vm.reconcile.lastRunTick >= vm.reconcile.everyTicks;
    if (vm.reconcile.runRequested || due) reconcileVm(w, vm.name);
  }
}
