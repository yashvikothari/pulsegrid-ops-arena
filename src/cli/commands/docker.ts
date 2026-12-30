/** `docker` on the Obs-VM (task 10.7). */
import { PRIVATE_IPS } from '../../data/network';
import { MAX_SERIES } from '../../sim/metrics/obs';
import type { World } from '../../sim/world/types';
import { age, table, timestamp, unitHash } from '../format';
import { flagStr } from '../parse';
import { fail, lines, muted, out, type CliContext, type CliResult } from '../types';

export const DOCKER_SUBCOMMANDS = ['ps', 'logs', 'inspect', 'stats'] as const;

function containerId(name: string): string {
  return Math.floor(unitHash(name) * 0xffffffffffff)
    .toString(16)
    .padStart(12, '0')
    .slice(0, 12);
}

function memMb(world: World, name: string): number {
  const series = world.obs.prometheus.series;
  const base: Record<string, number> = {
    'otel-collector': 310,
    prometheus: 900 + (series / MAX_SERIES) * 9000,
    loki: 640,
    tempo: 520,
    grafana: 180,
  };
  return base[name] ?? 200;
}

function logsFor(world: World, name: string, tail: number): string[] {
  const out: string[] = [];
  const crawler = world.traffic.crawler.active;
  const prom = world.obs.prometheus;
  for (let i = 0; i < tail; i++) {
    const ts = timestamp(world.tick, -(tail - i) * 2300);
    const r = unitHash(`${name}:${world.tick}:${i}`);
    switch (name) {
      case 'loki':
        out.push(
          crawler && r < 0.5
            ? `${ts} level=info msg="request" src_ip=${world.traffic.crawler.sourceIp} user_agent="${world.traffic.crawler.userAgent}" path="/imgproxy/w_${[320, 640, 1280][Math.floor(r * 3)]}/hero.jpg?v=${Math.floor(r * 1e6)}" cache=MISS`
            : `${ts} level=info msg="request" src_ip=203.0.113.${40 + Math.floor(r * 50)} user_agent="Mozilla/5.0" path="/api/v1/feed" status=200`,
        );
        break;
      case 'prometheus':
        out.push(
          prom.cardinalityLeak && r < 0.6
            ? `${ts} level=warn component=tsdb msg="Head series high" series=${Math.round(prom.series)} hint="label request_id has unbounded values"`
            : `${ts} level=info component=tsdb msg="Head GC completed" series=${Math.round(prom.series)}`,
        );
        if (prom.cardinalityLeak && i === tail - 1)
          out.push(
            `${ts} level=info component=tsdb msg="Deleting obsolete block" reason="size retention (${prom.sizeCapGb}GB) exceeded"`,
          );
        break;
      case 'otel-collector':
        out.push(
          `${ts} info tailsamplingprocessor policy=errors-and-slow kept=${world.obs.otel.keepPct}% decision=${r < 0.2 ? 'sampled' : 'dropped'}`,
        );
        break;
      case 'tempo':
        out.push(`${ts} level=info msg="flushed block" traces=${Math.floor(200 + r * 300)}`);
        break;
      default:
        out.push(`${ts} logger=http status=200 path=/api/dashboards/uid/pulsegrid-overview`);
    }
  }
  return out.slice(-tail);
}

export function dockerCommand(ctx: CliContext): CliResult {
  const { world, args: p } = ctx;
  const [sub, name] = p.positionals;
  const containers = world.obs.containers;
  const find = (n?: string) =>
    containers.find((c) => c.name === n || (n && containerId(c.name).startsWith(n)));
  const note = muted(`(docker on obs-vm-01, ${PRIVATE_IPS.obsVm})`);
  switch (sub) {
    case 'ps':
      return {
        lines: [
          note,
          ...table(
            ['CONTAINER ID', 'IMAGE', 'CREATED', 'STATUS', 'PORTS', 'NAMES'],
            containers.map((c) => [
              containerId(c.name),
              c.image,
              `${age(world.tick - c.createdTick)} ago`,
              `Up ${age(world.tick - c.createdTick)}`,
              `${PRIVATE_IPS.obsVm}:${c.ports}`,
              c.name,
            ]),
          ).map(out),
        ],
      };
    case 'logs': {
      const c = find(name);
      if (!c) return fail(`Error response from daemon: No such container: ${name ?? ''}`);
      const tail = Math.min(40, Math.max(1, Number(flagStr(p, 'tail', 'n') ?? 10) || 10));
      return { lines: logsFor(world, c.name, tail).map(out) };
    }
    case 'inspect': {
      const c = find(name);
      if (!c) return fail(`Error: No such object: ${name ?? ''}`);
      const doc = [
        {
          Id: containerId(c.name),
          Name: `/${c.name}`,
          Config: { Image: c.image },
          State: { Status: 'running', Running: true },
          NetworkSettings: { IPAddress: PRIVATE_IPS.obsVm },
          ...(c.name === 'prometheus'
            ? {
                Args: [
                  `--storage.tsdb.retention.time=${world.obs.prometheus.timeCapDays}d`,
                  `--storage.tsdb.retention.size=${world.obs.prometheus.sizeCapGb}GB`,
                ],
              }
            : {}),
        },
      ];
      return { lines: lines(JSON.stringify(doc, null, 4)) };
    }
    case 'stats':
      return {
        lines: [
          note,
          ...table(
            ['CONTAINER ID', 'NAME', 'CPU %', 'MEM USAGE / LIMIT'],
            containers.map((c) => [
              containerId(c.name),
              c.name,
              `${(2 + unitHash(c.name + world.tick) * 8).toFixed(2)}%`,
              `${Math.round(memMb(world, c.name))}MiB / 16GiB`,
            ]),
          ).map(out),
        ],
      };
  }
  return { lines: lines(`Usage: docker <command>\nCommands: ${DOCKER_SUBCOMMANDS.join(', ')}`) };
}
