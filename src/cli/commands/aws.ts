/** `aws s3` / `aws s3api` (task 10.7). */
import { S3_BUCKETS, type BucketName } from '../../data/network';
import type { World } from '../../sim/world/types';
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
    if (recursive)
      return {
        lines: objs.map(([k, o]) => out(`${date(o.tick)} ${String(o.size).padStart(10)} ${k}`)),
      };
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
      return {
        lines: lines(
          JSON.stringify({ Versions, ...(DeleteMarkers.length ? { DeleteMarkers } : {}) }, null, 4),
        ),
      };
    }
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

export function awsCommand(ctx: CliContext): CliResult {
  const svc = ctx.args.positionals[0];
  if (svc === 's3') return s3(ctx);
  if (svc === 's3api') return s3api(ctx);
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
  return fail('usage: aws (s3|s3api) ... (only S3 is simulated)');
}
