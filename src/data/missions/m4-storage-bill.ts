/** Mission 4: Phantom Storage Bill (S3 versioning, CronJob timeout, orphaned PVCs). */
import { lastRun } from '../../sim/controllers/jobs';
import { jobsValuesPath, parseJobsValues } from '../../sim/world/opsConfig';
import type { ActionLogEntry, World } from '../../sim/world/types';
import type { MissionDef } from '../../types/content';
import { payload, pushedFile } from './helpers';

const BUCKET = 'pulsegrid-backups';
const ENV = 'prod';
/** v1 claims left behind by the search-idx / media-worker / events-olap v2 rename. */
export const M4_ORPHANS = [
  { pvc: 'search-idx-v1-data-0', pv: 'pvc-5e1a0c01', gi: 20, policy: 'Retain', sc: 'gp3-retain' },
  { pvc: 'search-idx-v1-data-1', pv: 'pvc-5e1a0c02', gi: 20, policy: 'Retain', sc: 'gp3-retain' },
  { pvc: 'search-idx-v1-data-2', pv: 'pvc-5e1a0c03', gi: 20, policy: 'Retain', sc: 'gp3-retain' },
  { pvc: 'media-worker-v1-scratch', pv: 'pvc-7b20d4a1', gi: 50, policy: 'Delete', sc: 'gp3' },
  { pvc: 'events-olap-v1-buffer', pv: 'pvc-9c31e5b2', gi: 30, policy: 'Delete', sc: 'gp3' },
] as const;
/** The live v2 claim with a confusingly similar name. Deleting it is the trap. */
export const M4_LIVE_PVC = 'search-idx-v2-data-0';

const LIFECYCLE_JSON = JSON.stringify({
  Rules: [
    {
      ID: 'expire-noncurrent',
      Status: 'Enabled',
      Filter: { Prefix: '' },
      NoncurrentVersionExpiration: { NoncurrentDays: 30 },
      Expiration: { ExpiredObjectDeleteMarker: true },
    },
  ],
});

export const m4: MissionDef<World, ActionLogEntry> = {
  id: 'm4-storage-bill',
  number: 4,
  title: 'Phantom Storage Bill',
  pillars: ['data', 'k8s'],
  briefing: {
    situation:
      'Finance flagged the storage bill: it has grown every month for nine months. The backup bucket is versioned, and the backup-retention CronJob deletes dumps older than 7 days every night. Since the search-idx v1 to v2 rename, nobody has looked at the old volumes either.',
    impact:
      'ArgoCD shows platform-jobs-prod Degraded because bucket-quota-monitor fails every run, so nobody gets storage alerts. Block storage for v1 workloads is still billed.',
    pages: [
      'ALERT argocd: platform-jobs-prod health Degraded',
      'TICKET finance: pulsegrid-backups up 2.3 TB since last year',
    ],
  },
  parMttrSec: 540,
  faults: [],
  setup(w) {
    const b = w.data.s3[BUCKET];
    b.lifecycle = null;
    b.archive = { noncurrentVersions: 1_150_000, noncurrentGb: 2_380, deleteMarkers: 380_000 };
    for (let i = 3; i <= 9; i++) {
      b.objects[`pg/daily-000${i}.dump`] = [
        {
          versionId: `Bk${i}xFAKEm4`,
          size: 3_400_000_000,
          tick: w.tick - (10 - i) * 6,
          isDeleteMarker: false,
        },
      ];
    }
    const c = w.clusters[ENV];
    const add = (
      pvc: string,
      pv: string,
      gi: number,
      policy: 'Retain' | 'Delete',
      sc: string,
      usedBy: 'search-idx' | null,
      n: number,
    ) => {
      c.pvcs.push({
        name: pvc,
        namespace: 'pulsegrid',
        capacityGi: gi,
        storageClass: sc,
        reclaimPolicy: policy,
        volume: pv,
        createdTick: -60_000,
        usedBy,
        status: 'Bound',
      });
      c.pvs.push({
        name: pv,
        capacityGi: gi,
        storageClass: sc,
        reclaimPolicy: policy,
        status: 'Bound',
        claim: `pulsegrid/${pvc}`,
        createdTick: -60_000,
      });
      w.volumes[`vol-sim-prod-m4${n}`] = {
        env: ENV,
        sizeGi: gi,
        state: usedBy ? 'in-use' : 'available',
        pv,
        createdTick: -60_000,
      };
    };
    M4_ORPHANS.forEach((o, i) => add(o.pvc, o.pv, o.gi, o.policy, o.sc, null, i + 1));
    add(M4_LIVE_PVC, 'pvc-5e1a0c10', 20, 'Retain', 'gp3-retain', 'search-idx', 9);
  },
  objectives: [
    {
      id: 'quota-monitor',
      label: 'bucket-quota-monitor runs successfully and platform-jobs-prod is Healthy',
      check: (w) => {
        const cj = w.clusters[ENV].cronJobs['bucket-quota-monitor'];
        return (
          !!cj &&
          lastRun(cj)?.status === 'Succeeded' &&
          w.argo.apps['platform-jobs-prod']?.health === 'Healthy'
        );
      },
      hints: {
        l1: 'ArgoCD says Degraded. Read what the failing job printed before you change anything.',
        l2: 'The monitor lists every object version to add up bytes. A list call costs time per key, so a bucket with over a million versions cannot be listed inside the job deadline. The fix is fewer versions, not a longer deadline.',
        l3: {
          text: 'Read the latest run, then re-run the job once the bucket is cleaned up.',
          command: 'kubectl --context=prod logs cronjob/bucket-quota-monitor',
          why: 'The log shows ListObjectVersions timing out with about 1.5 million versions. After the lifecycle rule expires them, `kubectl create job --from=cronjob/bucket-quota-monitor` confirms it passes without waiting an hour.',
        },
      },
    },
    {
      id: 'lifecycle',
      label:
        'pulsegrid-backups expires noncurrent versions (≤ 90 days) and old delete markers, with versioning still Enabled',
      check: (w) => {
        const b = w.data.s3[BUCKET];
        return (
          b.versioning === 'Enabled' &&
          !!b.lifecycle &&
          b.lifecycle.noncurrentDays !== null &&
          b.lifecycle.noncurrentDays <= 90 &&
          b.lifecycle.expiredObjectDeleteMarker &&
          b.archive.noncurrentVersions === 0
        );
      },
      hints: {
        l1: 'Compare what `aws s3 ls` shows with what the bucket really stores.',
        l2: 'On a versioned bucket, delete adds a delete marker and the old data becomes a noncurrent version. It is still stored and billed. Only a lifecycle rule (or deleting versions by ID) removes it.',
        l3: {
          text: `Add a lifecycle rule: NoncurrentVersionExpiration 30 days and ExpiredObjectDeleteMarker.`,
          command: `aws s3api put-bucket-lifecycle-configuration --bucket ${BUCKET} --lifecycle-configuration '${LIFECYCLE_JSON}'`,
          why: 'Noncurrent versions older than 30 days are expired, which removes the hidden 2.3 TB, and markers with no versions left behind are cleaned up. Versioning stays on, so a bad delete is still recoverable for 30 days.',
        },
      },
    },
    {
      id: 'orphans',
      label:
        'no orphaned block storage in prod (unused PVCs, Released PVs, or unattached volumes), with the v2 claim kept',
      check: (w) => {
        const c = w.clusters[ENV];
        const live = c.pvcs.find((p) => p.name === M4_LIVE_PVC);
        const noOrphanVolume = Object.values(w.volumes).every(
          (v) => v.env !== ENV || v.pv !== null,
        );
        return (
          !!live &&
          c.pvcs.every((p) => p.usedBy !== null) &&
          c.pvs.every((v) => v.status === 'Bound') &&
          noOrphanVolume
        );
      },
      hints: {
        l1: 'List the claims and check which ones a pod actually mounts. Then check the reclaim policy of each one before deleting.',
        l2: 'A PVC with nothing in "Used By" is safe to remove. What happens to the disk depends on the PV reclaim policy: Delete removes the cloud volume with the claim, Retain keeps the PV (Released) and the volume until someone deletes them.',
        l3: {
          text: 'For each v1 claim: describe it (Used By must be <none>). Delete the Delete-policy claims directly. For Retain claims, either patch the PV to Delete first, or delete the claim, then the PV, then the volume (aws ec2 delete-volume).',
          command: 'kubectl --context=prod describe pvc search-idx-v1-data-0',
          why: `Checking "Used By" proves nothing mounts the claim, so the delete cannot break a running pod. ${M4_LIVE_PVC} looks similar but is mounted by search-idx v2, so it must stay.`,
        },
      },
    },
  ],
  antiPatterns: [
    {
      id: 'suspended-versioning',
      label: 'Suspended versioning on the backup bucket',
      why: 'Suspending versioning does not delete a single existing version, so the bill stays. It only removes protection against accidental deletes of new backups.',
      detect: (log) =>
        log.some(
          (e) =>
            e.type === 's3/setVersioning' &&
            payload(e)['bucket'] === BUCKET &&
            payload(e)['status'] === 'Suspended',
        ),
    },
    {
      id: 'deleted-live-pvc',
      label: 'Deleted a PVC that a pod still mounts',
      why: 'The pvc-protection finalizer saved you this time: the claim is stuck Terminating, and the next search-idx pod restart cannot mount its data. Check "Used By" before deleting.',
      detect: (_log, w) => w.clusters[ENV].pvcs.some((p) => p.status === 'Terminating'),
    },
    {
      id: 'raised-timeout',
      label: 'Hid the failing monitor instead of fixing the bucket',
      why: 'A longer deadline or a suspended job turns the alert off while the bucket keeps growing. The job was right: there are too many versions.',
      detect: (log) =>
        log.some((e) => {
          const text = pushedFile(e, jobsValuesPath(ENV));
          if (!text) return false;
          const r = parseJobsValues(text);
          const spec = r.ok ? r.value.cronJobs['bucket-quota-monitor'] : undefined;
          return !spec || spec.suspend === true || (spec.timeoutSeconds ?? 120) > 120;
        }),
    },
  ],
  checkpoint: {
    prompt:
      'The retention job deleted every dump older than 7 days, yet the bucket kept growing. Why?',
    correctId: 'b',
    options: [
      {
        id: 'a',
        text: 'The retention job was failing silently, so nothing was ever deleted.',
        explanation:
          'No. Its runs succeed and its log lists every delete. The deletes simply do not free space on a versioned bucket.',
      },
      {
        id: 'b',
        text: 'With versioning on, a delete only adds a delete marker; the data becomes a noncurrent version that is kept and billed until a lifecycle rule expires it.',
        explanation:
          'Correct. Versioning trades storage for recoverability. Without NoncurrentVersionExpiration, every "deleted" dump stays forever.',
      },
      {
        id: 'c',
        text: 'S3 bills for list requests, and the quota monitor made the bill grow.',
        explanation:
          'List requests cost very little. The 2.3 TB of stored noncurrent data is the bill.',
      },
      {
        id: 'd',
        text: 'The orphaned PVCs were writing their data into the backup bucket.',
        explanation:
          'No. PVCs are block volumes, billed separately. They are a second leak, not this one.',
      },
    ],
    hints: {
      l1: 'What does DeleteObject actually do when versioning is Enabled?',
      l2: 'Compare `aws s3 ls --summarize` with `aws s3api list-object-versions`.',
      l3: {
        text: 'Delete markers hide objects; noncurrent versions keep the bytes.',
        why: 'Only a lifecycle rule or a delete by version ID frees the space.',
      },
    },
  },
  postmortem: {
    rootCause:
      'The backup bucket lost its lifecycle rule during a migration. With versioning on, every nightly retention delete turned a dump into a noncurrent version, so 2.3 TB of "deleted" backups piled up and the quota monitor could no longer list the bucket in time.',
    contributing: [
      'bucket-quota-monitor failed for weeks, but its alert only surfaced as an ArgoCD health state nobody watched.',
      'The v1 to v2 rename left five PVCs behind; three used Retain, so even deleting them would have kept the cloud volumes.',
      'Nobody owned a regular "unused volume" report.',
    ],
    lessons: [
      'A versioned bucket needs NoncurrentVersionExpiration, or deletes never free space.',
      'Retain protects data from accidental deletes, but it also means cleanup is manual: claim, PV, then volume.',
      'Check "Used By" before deleting any PVC.',
    ],
    creditActions: [
      {
        label: 'Read the failing CronJob logs first',
        match: (e) => /logs (cronjob|cj|job)\/bucket-quota-monitor/.test(e.raw ?? ''),
      },
      {
        label: 'Listed object versions to find the hidden data',
        match: (e) =>
          /list-object-versions --bucket pulsegrid-backups|ls s3:\/\/pulsegrid-backups.*--summarize/.test(
            e.raw ?? '',
          ),
      },
    ],
  },
  solutionScript: [
    'kubectl --context=prod logs cronjob/bucket-quota-monitor',
    `aws s3api list-object-versions --bucket ${BUCKET} --prefix pg/`,
    `aws s3api put-bucket-lifecycle-configuration --bucket ${BUCKET} --lifecycle-configuration '${LIFECYCLE_JSON}'`,
    'kubectl --context=prod create job quota-check --from=cronjob/bucket-quota-monitor',
    'kubectl --context=prod get pvc',
    'kubectl --context=prod describe pvc search-idx-v1-data-0',
    'kubectl --context=prod delete pvc media-worker-v1-scratch',
    'kubectl --context=prod delete pvc events-olap-v1-buffer',
    ...M4_ORPHANS.filter((o) => o.policy === 'Retain').flatMap((o) => [
      `kubectl --context=prod patch pv ${o.pv} -p '{"spec":{"persistentVolumeReclaimPolicy":"Delete"}}'`,
      `kubectl --context=prod delete pvc ${o.pvc}`,
    ]),
    'tick 3',
  ],
};
