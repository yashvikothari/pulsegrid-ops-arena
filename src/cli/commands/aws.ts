/** `aws s3` / `aws s3api` (task 10.7). */
import { S3_BUCKETS, type BucketName } from '../../data/network';
import type { World } from '../../sim/world/types';
import { bucketGb } from '../../sim/controllers/jobs';
import { timestamp } from '../format';
import { flagStr } from '../parse';
import { fail, lines, muted, out, type CliContext, type CliResult } from '../types';

function isBucket(b: string): b is BucketName {
  return (S3_BUCKETS as readonly string[]).includes(b);
}

function s3Url(u: string): { bucket: string; key: string } | null {
  const m = /^s3:\/\/([^/]+)\/?(.*)$/.exec(u);
  return m ? { bucket: m[1] ?? '', key: m[2] ?? '' } : null;
}

function noBucket(b: string): CliResult {
  return fail(
    `An error occurred (NoSuchBucket) when calling the ListObjectsV2 operation: The specified bucket "${b}" does not exist`,
  );
}

function current(world: World, bucket: BucketName): [string, { size: number; tick: number }][] {
  return Object.entries(world.data.s3[bucket].objects)
    .filter(([, v]) => v[0] && !v[0].isDeleteMarker)
    .map(([k, v]) => [k, { size: v[0]?.size ?? 0, tick: v[0]?.tick ?? 0 }]);
}

const date = (tick: number) => timestamp(tick).replace('T', ' ').replace('Z', '');

function s3(ctx: CliContext): CliResult {
  const { world, args: p } = ctx;
  const [, verb, target, dest] = p.positionals;
  const recursive = p.flags['recursive'] === true;
  if (verb === 'ls') {
    if (!target) return { lines: S3_BUCKETS.map((b) => out(`${date(-200_000)} ${b}`)) };
    const t = s3Url(target);
    if (!t) return fail(`Invalid S3 URI: ${target}`);
    if (!isBucket(t.bucket)) return noBucket(t.bucket);
    const objs = current(world, t.bucket).filter(([k]) => k.startsWith(t.key));
    if (recursive) {
      const rows = objs.map(([k, o]) => out(`${date(o.tick)} ${String(o.size).padStart(10)} ${k}`));
      if (p.flags['summarize'] !== true) return { lines: rows };
      const bytes = objs.reduce((n, [, o]) => n + o.size, 0);
      const gb = bucketGb(world.data.s3[t.bucket]);
      return {
        lines: [
          ...rows,
          out(''),
          out(`Total Objects: ${objs.length}`),
          out(`   Total Size: ${(bytes / 1e9).toFixed(1)} GiB`),
          muted(
            `(ls only counts current versions. Noncurrent versions add ${gb.noncurrent.toFixed(1)} GiB that you still pay for.)`,
          ),
        ],
      };
    }
    const prefixes = new Set<string>();
    const L: string[] = [];
    for (const [k, o] of objs) {
      const rest = k.slice(t.key.length);
      const slash = rest.indexOf('/');
      if (slash >= 0) prefixes.add(rest.slice(0, slash + 1));
      else L.push(`${date(o.tick)} ${String(o.size).padStart(10)} ${rest}`);
    }
    return {
      lines: [
        ...[...prefixes].map((x) => out(`                           PRE ${x}`)),
        ...L.map(out),
      ],
    };
  }
  if (verb === 'rm') {
    const t = target ? s3Url(target) : null;
    if (!t || !t.key) return fail('usage: aws s3 rm s3://<bucket>/<key> [--recursive]');
    if (!isBucket(t.bucket)) return noBucket(t.bucket);
    return {
      lines: [],
      actions: [{ type: 's3/rm', bucket: t.bucket, key: t.key, recursive }],
      after: (w) =>
        w.data.s3[t.bucket as BucketName].versioning === 'Enabled'
          ? [
              muted(
                'note: versioning is Enabled, so S3 added delete markers. Older versions still exist (and still cost storage).',
              ),
            ]
          : [muted('note: versioning is not enabled on this bucket. The data is gone.')],
    };
  }
  if (verb === 'cp') {
    const t = target ? s3Url(target) : null;
    if (!t) return fail('usage: aws s3 cp s3://<bucket>/<key> <local-path>');
    if (!isBucket(t.bucket)) return noBucket(t.bucket);
    const exists = current(world, t.bucket).some(([k]) => k === t.key);
    if (!exists)
      return fail(
        'fatal error: An error occurred (404) when calling the HeadObject operation: Not Found',
      );
    return {
      lines: [
        out(
          `download: s3://${t.bucket}/${t.key} to ${dest ?? './'}${t.key.split('/').pop() ?? ''}`,
        ),
      ],
    };
  }
  return { lines: lines('usage: aws s3 (ls|rm|cp) ...') };
}

function s3api(ctx: CliContext): CliResult {
  const { world, args: p } = ctx;
  const op = p.positionals[1];
  const bucket = flagStr(p, 'bucket');
  if (!op)
    return {
      lines: lines(
        'usage: aws s3api (get-bucket-versioning|put-bucket-versioning|list-object-versions|delete-object) --bucket <name>',
      ),
    };
  if (!bucket) return fail('aws: error: the following arguments are required: --bucket');
  if (!isBucket(bucket)) return noBucket(bucket);
  const b = world.data.s3[bucket];
  switch (op) {
    case 'get-bucket-versioning':
      return {
        lines: lines(
          b.versioning === 'Disabled' ? '{}' : JSON.stringify({ Status: b.versioning }, null, 4),
        ),
      };
    case 'put-bucket-versioning': {
      const cfg = flagStr(p, 'versioning-configuration') ?? '';
      const m = /Status=(Enabled|Suspended)/.exec(cfg);
      if (!m) return fail('usage: --versioning-configuration Status=Enabled|Suspended');
      return {
        lines: [],
        actions: [{ type: 's3/setVersioning', bucket, status: m[1] as 'Enabled' | 'Suspended' }],
      };
    }
    case 'list-object-versions': {
      const prefix = flagStr(p, 'prefix') ?? '';
      const Versions: unknown[] = [];
      const DeleteMarkers: unknown[] = [];
      for (const [key, versions] of Object.entries(b.objects)) {
        if (!key.startsWith(prefix)) continue;
        versions.forEach((v, i) => {
          const item = {
            Key: key,
            VersionId: v.versionId,
            IsLatest: i === 0,
            LastModified: timestamp(v.tick),
          };
          if (v.isDeleteMarker) DeleteMarkers.push(item);
          else Versions.push({ ...item, Size: v.size });
        });
      }
      const arch = b.archive;
      const more = arch.noncurrentVersions + arch.deleteMarkers;
      return {
        lines: [
          ...lines(
            JSON.stringify(
              { Versions, ...(DeleteMarkers.length ? { DeleteMarkers } : {}) },
              null,
              4,
            ),
          ),
          ...(more > 0
            ? [
                muted(
                  `NextToken: FAKEpage2 (… ${arch.noncurrentVersions.toLocaleString('en-US')} more noncurrent versions, ${arch.noncurrentGb.toFixed(0)} GB, and ${arch.deleteMarkers.toLocaleString('en-US')} delete markers under pg/wal/ and pg/daily-*; use --max-items to page)`,
                ),
              ]
            : []),
        ],
      };
    }
    case 'get-bucket-lifecycle-configuration': {
      if (!b.lifecycle) {
        return fail(
          `An error occurred (NoSuchLifecycleConfiguration) when calling the GetBucketLifecycleConfiguration operation: The lifecycle configuration does not exist`,
        );
      }
      const rule: Record<string, unknown> = {
        ID: 'expire-old-versions',
        Filter: { Prefix: '' },
        Status: 'Enabled',
      };
      if (b.lifecycle.noncurrentDays !== null)
        rule['NoncurrentVersionExpiration'] = { NoncurrentDays: b.lifecycle.noncurrentDays };
      if (b.lifecycle.expiredObjectDeleteMarker)
        rule['Expiration'] = { ExpiredObjectDeleteMarker: true };
      return { lines: lines(JSON.stringify({ Rules: [rule] }, null, 4)) };
    }
    case 'put-bucket-lifecycle-configuration': {
      const raw = flagStr(p, 'lifecycle-configuration');
      if (!raw)
        return fail('aws: error: the following arguments are required: --lifecycle-configuration');
      let doc: unknown;
      try {
        doc = JSON.parse(raw.replace(/^file:\/\//, ''));
      } catch {
        return fail(
          "Error parsing parameter '--lifecycle-configuration': Invalid JSON (paste the JSON inline; file:// is not simulated)",
        );
      }
      const rules = (
        doc as {
          Rules?: {
            Status?: string;
            NoncurrentVersionExpiration?: { NoncurrentDays?: number };
            Expiration?: { ExpiredObjectDeleteMarker?: boolean; Days?: number };
          }[];
        }
      ).Rules;
      if (!Array.isArray(rules) || rules.length === 0)
        return fail('An error occurred (MalformedXML): Rules must contain at least one rule');
      const enabled = rules.filter((r) => (r.Status ?? 'Enabled') === 'Enabled');
      if (enabled.some((r) => r.Expiration?.Days !== undefined)) {
        return fail(
          'Expiration.Days deletes CURRENT objects (your latest backups). This lab only simulates NoncurrentVersionExpiration and ExpiredObjectDeleteMarker.',
        );
      }
      const days = enabled
        .map((r) => r.NoncurrentVersionExpiration?.NoncurrentDays)
        .find((d) => d !== undefined);
      if (days !== undefined && (!Number.isInteger(days) || days < 1))
        return fail(
          'An error occurred (InvalidArgument): NoncurrentDays must be a positive integer',
        );
      const marker = enabled.some((r) => r.Expiration?.ExpiredObjectDeleteMarker === true);
      return {
        lines: [],
        actions: [
          {
            type: 's3/putLifecycle',
            bucket,
            rule: { noncurrentDays: days ?? null, expiredObjectDeleteMarker: marker },
          },
        ],
      };
    }
    case 'delete-bucket-lifecycle':
      return { lines: [], actions: [{ type: 's3/putLifecycle', bucket, rule: null }] };
    case 'delete-object': {
      const key = flagStr(p, 'key');
      if (!key) return fail('aws: error: the following arguments are required: --key');
      const versionId = flagStr(p, 'version-id');
      if (versionId)
        return { lines: [], actions: [{ type: 's3/deleteVersion', bucket, key, versionId }] };
      return {
        lines: [],
        actions: [{ type: 's3/rm', bucket, key }],
        quietActions: true,
        after: (w) =>
          lines(
            w.data.s3[bucket].versioning === 'Enabled'
              ? JSON.stringify({ DeleteMarker: true }, null, 4)
              : '{}',
          ),
      };
    }
  }
  return fail(`aws: error: argument operation: Invalid choice: '${op}'`);
}

function ec2(ctx: CliContext): CliResult {
  const { world, args: p } = ctx;
  const op = p.positionals[1];
  if (op === 'describe-volumes') {
    const onlyAvailable = /status,Values=available/.test(flagStr(p, 'filters') ?? '');
    const Volumes = Object.entries(world.volumes)
      .filter(([, v]) => !onlyAvailable || v.state === 'available')
      .map(([id, v]) => ({
        VolumeId: id,
        Size: v.sizeGi,
        State: v.state,
        VolumeType: 'gp3',
        Tags: [
          { Key: 'kubernetes.io/created-for/pv/name', Value: v.pv ?? '(pv deleted)' },
          { Key: 'env', Value: v.env },
        ],
      }));
    return { lines: lines(JSON.stringify({ Volumes }, null, 4)) };
  }
  if (op === 'delete-volume') {
    const id = flagStr(p, 'volume-id');
    if (!id) return fail('aws: error: the following arguments are required: --volume-id');
    return { lines: [], actions: [{ type: 'cloud/deleteVolume', volumeId: id }] };
  }
  return fail(
    'usage: aws ec2 (describe-volumes [--filters Name=status,Values=available] | delete-volume --volume-id <id>)',
  );
}

export function awsCommand(ctx: CliContext): CliResult {
  const svc = ctx.args.positionals[0];
  if (svc === 's3') return s3(ctx);
  if (svc === 's3api') return s3api(ctx);
  if (svc === 'ec2') return ec2(ctx);
  if (svc === 'sts' && ctx.args.positionals[1] === 'get-caller-identity') {
    return {
      lines: lines(
        JSON.stringify(
          {
            UserId: 'AROAFAKEONCALL',
            Account: '000000000000',
            Arn: 'arn:aws:sts::000000000000:assumed-role/sre-oncall/oncall',
          },
          null,
          4,
        ),
      ),
    };
  }
  return fail('usage: aws (s3|s3api|ec2) ... (only S3 and EBS volumes are simulated)');
}
