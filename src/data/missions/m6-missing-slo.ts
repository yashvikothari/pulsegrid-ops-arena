/** Mission 6: Missing 30-Day SLO (TSDB size cap, histogram cardinality, sampling_baseline drift). */
import { reconcileVm } from '../../sim/controllers/vm';
import { effectiveRetentionDays, SLO_QUERY_TIMEOUT_SEC } from '../../sim/metrics/obs';
import { systemCommit } from '../../sim/world/gitOps';
import {
  OBS_VM,
  OTEL_GATEWAY_PATH,
  parseOtelGateway,
  parsePrometheus,
  PROMETHEUS_PATH,
  renderOtelGateway,
  renderPrometheus,
  renderSloRules,
  SLO_RULES_PATH,
} from '../../sim/world/opsConfig';
import type { ActionLogEntry, World } from '../../sim/world/types';
import type { MissionDef } from '../../types/content';
import { pushedFile } from './helpers';

export const NOISY = [
  'apiserver_request_duration_seconds_bucket',
  'traces_spanmetrics_duration_seconds_bucket',
] as const;
const SLO_SOURCE = 'traces_spanmetrics_calls_total';
const SIZE_CAP_GB = 80;
const KEEP_PCT = 10;

const fixedPrometheus = renderPrometheus({
  timeCapDays: 180,
  sizeCapGb: SIZE_CAP_GB,
  drops: { 'kubernetes-apiservers': [NOISY[0]], 'otel-gateway-spanmetrics': [NOISY[1]] },
});

export const m6: MissionDef<World, ActionLogEntry> = {
  id: 'm6-missing-slo',
  number: 6,
  title: 'Missing 30-Day SLO',
  pillars: ['obs'],
  briefing: {
    situation:
      'The quarterly review needs the 30-day SLO, but the Grafana SLO tiles time out and the error budget panel shows a negative number. Prometheus on obs-vm-01 was configured last quarter to keep 180 days with an 80GB size cap. The OTel gateway was moved from 50% to 10% sampling of OK traces last month to cut trace storage.',
    impact:
      'There is no trustworthy SLO number, and the negative budget has the release team asking for a deploy freeze that may not be needed.',
    pages: [
      'TICKET sre-review: 30d SLO tile "query timed out"',
      'ALERT grafana: slo:error_budget_remaining < 0',
    ],
  },
  parMttrSec: 480,
  faults: [],
  setup(w) {
    systemCommit(
      w,
      {
        [PROMETHEUS_PATH]: renderPrometheus({ timeCapDays: 180, sizeCapGb: SIZE_CAP_GB }),
        [SLO_RULES_PATH]: renderSloRules(0.5),
        [OTEL_GATEWAY_PATH]: renderOtelGateway(KEEP_PCT),
      },
      'chore(obs): 180d retention, 10% baseline sampling',
      'platform-team <platform@dev.pulsegrid.sim>',
    );
    const p = w.obs.prometheus;
    p.families = [
      { name: NOISY[0], series: 1_200_000 },
      { name: NOISY[1], series: 750_000 },
    ];
    reconcileVm(w, OBS_VM);
    p.series = p.baselineSeries + 1_950_000;
  },
  objectives: [
    {
      id: 'retention',
      label: 'Prometheus keeps at least 30 days within the 80GB cap',
      check: (w) => {
        const p = w.obs.prometheus;
        return p.sizeCapGb <= SIZE_CAP_GB && effectiveRetentionDays(p) >= 30;
      },
      hints: {
        l1: 'Find out which metrics own most of the series.',
        l2: 'Retention ends at whichever cap is hit first. Bytes per day grow with series count, so 2.1 million series fill 80GB in about 25 days. Histogram buckets multiply series: every bucket times every label combination is its own series.',
        l3: {
          text: `Drop ${NOISY[0]} (kubernetes-apiservers job) and ${NOISY[1]} (otel-gateway-spanmetrics job) with metric_relabel_configs in ${PROMETHEUS_PATH}, commit, and let Ansible apply it.`,
          command: 'tsh ssh obs-vm-01 -- curl -s localhost:9090/api/v1/status/tsdb',
          why: 'The TSDB status lists series per metric name. The two histograms are 90% of all series and no dashboard needs their buckets. Dropping them at scrape time brings projected retention back to the full 180 days.',
        },
      },
    },
    {
      id: 'slo-tile',
      label: 'the 30-day SLO tile loads (query under 30 s)',
      check: (w) =>
        w.metrics.obs.sloQuerySec < SLO_QUERY_TIMEOUT_SEC && w.metrics.obs.retentionDays >= 30,
      hints: {
        l1: 'A range query has to read every matching series for the whole window.',
        l2: 'Query cost grows with the number of series scanned. Once the noisy series stop being ingested, the query reads far less data and finishes in seconds.',
        l3: {
          text: 'This follows from the first objective. After the reconcile applies the drop rules, wait two ticks.',
          command: 'tsh ssh obs-vm-01 -- sudo systemctl start ansible-reconcile',
          why: 'The reconcile applies the new prometheus.yml now instead of at the next hourly run.',
        },
      },
    },
    {
      id: 'baseline',
      label:
        'the sampling_baseline recording rule matches the gateway’s 10% sampling, and the error budget reads normally',
      check: (w) =>
        Math.abs(w.obs.samplingBaseline - w.obs.otel.keepPct / 100) < 0.005 &&
        w.obs.otel.keepPct === KEEP_PCT &&
        w.metrics.slo.reportedBudgetPct >= 0,
      hints: {
        l1: 'Compare the sampling percentage in the gateway config with the recording rule.',
        l2: 'SLO queries divide sampled OK counts by sampling_baseline to estimate real traffic. The rule still says 0.5 but the gateway keeps 0.1 of OK traces, so OK traffic is undercounted 5× and the error ratio looks 5× worse.',
        l3: {
          text: `Set sampling_baseline to vector(0.10) in ${SLO_RULES_PATH}, commit, and run the reconcile.`,
          why: 'The rule must follow the gateway, not the other way round. Raising the gateway back to 50% would fix the math but quintuple trace storage cost.',
        },
      },
    },
  ],
  antiPatterns: [
    {
      id: 'raised-cap',
      label: 'Raised the TSDB size cap',
      why: 'The 80GB cap protects a 100GB disk. A bigger cap fills the disk and Prometheus crashes, taking every alert with it. Cut cardinality instead.',
      detect: (log) =>
        log.some((e) => {
          const t = pushedFile(e, PROMETHEUS_PATH);
          const r = t ? parsePrometheus(t) : undefined;
          return !!r?.ok && r.value.sizeCapGb > SIZE_CAP_GB;
        }),
    },
    {
      id: 'raised-sampling',
      label: 'Raised gateway sampling to match the stale rule',
      why: 'Sampling 50% of OK traces again fixes the budget math by multiplying trace storage. The recording rule is the thing that was wrong.',
      detect: (log) =>
        log.some((e) => {
          const t = pushedFile(e, OTEL_GATEWAY_PATH);
          const r = t ? parseOtelGateway(t) : undefined;
          return !!r?.ok && r.value.keepPct > KEEP_PCT;
        }),
    },
    {
      id: 'dropped-slo-source',
      label: 'Dropped the metric the SLO is built from',
      why: `${SLO_SOURCE} carries the request and error counts. Dropping it makes the SLO disappear instead of fixing it.`,
      detect: (log) =>
        log.some((e) => {
          const t = pushedFile(e, PROMETHEUS_PATH);
          const r = t ? parsePrometheus(t) : undefined;
          return !!r?.ok && r.value.dropMetrics.includes(SLO_SOURCE);
        }),
    },
  ],
  checkpoint: {
    prompt: 'Prometheus was set to keep 180 days. Why did it only have about 25?',
    correctId: 'a',
    options: [
      {
        id: 'a',
        text: 'Retention stops at whichever cap is hit first, and 2.1 million series filled the 80GB size cap in about 25 days.',
        explanation:
          'Correct. Days kept ≈ size cap ÷ (series × bytes per series per day). Fewer series means more days within the same cap.',
      },
      {
        id: 'b',
        text: 'The time cap was never applied because Ansible failed.',
        explanation:
          'The reconcile log shows the 180d setting applied. Both caps were active; the size cap was simply reached first.',
      },
      {
        id: 'c',
        text: 'Tail sampling deleted old metrics from Prometheus.',
        explanation:
          'Sampling decides which traces are kept. It never deletes stored metric samples.',
      },
      {
        id: 'd',
        text: 'Grafana only queries 25 days by default.',
        explanation: 'Grafana asked for 30 days. Prometheus had no data for the first five.',
      },
    ],
    hints: {
      l1: 'There are two retention settings. Which one wins?',
      l2: 'Bytes on disk per day scale with the number of series.',
      l3: {
        text: '80GB ÷ (2.1M series × ~1.5 kB per day) ≈ 25 days.',
        why: 'The size cap deletes the oldest blocks once it is full.',
      },
    },
  },
  postmortem: {
    rootCause:
      'Two histograms with high label cardinality (apiserver request durations and span-metrics durations) added 1.95 million series. The 80GB size cap filled in about 25 days, so the 180-day time cap never mattered and 30-day queries had no data for their first days.',
    contributing: [
      'The sampling_baseline recording rule still said 0.5 after the gateway moved to 10% sampling, so the SLO undercounted OK traffic 5× and the budget looked negative.',
      'Large range queries over 2 million series timed out in Grafana.',
      'Nobody reviewed series counts when the span-metrics connector was enabled.',
    ],
    lessons: [
      'Retention = min(time cap, size cap ÷ ingest per day). Watch series count, not just the time setting.',
      'Drop histogram buckets you never graph, at scrape time.',
      'A recording rule that undoes sampling must change in the same commit as the sampling config.',
      'Deleted blocks do not come back: the 30-day window fills in over the following weeks.',
    ],
    creditActions: [
      {
        label: 'Checked series per metric with the TSDB status API',
        match: (e) => /api\/v1\/status\/tsdb/.test(e.raw ?? ''),
      },
    ],
  },
  solutionScript: [
    'tsh login --proxy=teleport.dev.pulsegrid.sim',
    'tsh ssh obs-vm-01 -- curl -s localhost:9090/api/v1/status/tsdb',
    `ui:${JSON.stringify({ type: 'git/commitAndPush', path: PROMETHEUS_PATH, content: fixedPrometheus, message: 'fix(prometheus): drop unused histogram buckets' })}`,
    `ui:${JSON.stringify({ type: 'git/commitAndPush', path: SLO_RULES_PATH, content: renderSloRules(0.1), message: 'fix(slo): sampling_baseline matches 10% gateway sampling' })}`,
    'tsh ssh obs-vm-01 -- sudo systemctl start ansible-reconcile',
    'tick 4',
  ],
};
