/** Request rate carried by each map edge, used for the traffic animation (R11.3). */
import type { World } from '../sim/world/types';
import type { MapEdge } from './layouts';

export function edgeRps(w: World, e: MapEdge): number {
  const m = w.metrics;
  const prod = m.services.prod;
  switch (`${e.from}>${e.to}`) {
    case 'users>cdn-waf':
      return m.edge.edgeRps;
    case 'cdn-waf>l4-lb':
      return m.env.prod.originRps;
    case 'l4-lb>traefik':
      return m.env.prod.originRps + m.env.stage.originRps + m.env.dev.originRps;
    case 'traefik>cluster-dev':
      return m.env.dev.originRps;
    case 'traefik>cluster-stage':
      return m.env.stage.originRps;
    case 'traefik>cluster-prod':
      return m.env.prod.originRps;
    case 'cluster-prod>postgres':
      return prod['pulse-api'].rps * 6;
    case 'cluster-prod>redis':
      return prod['pulse-api'].rps + prod['realtime-hub'].rps;
    case 'cluster-prod>clickhouse':
      return prod['events-olap'].rps;
    case 'cluster-prod>opensearch':
      return prod['search-idx'].rps;
    case 'cluster-prod>s3':
      return prod['img-proxy'].rps + prod['media-worker'].rps;
  }
  return e.kind === 'telemetry' ? 50 : 0;
}

/** Seconds per dash cycle: faster for busier edges, 0 for idle ones. */
export function flowDuration(rps: number): number {
  if (rps <= 0) return 0;
  return Math.max(0.35, 3.2 - Math.log10(rps + 1));
}
