/** Architecture map nodes: labels, groups, and which workbench tab each opens (Appendix E). */
import { HOSTS } from '../data/network';
import type { WorkbenchFocus, WorkbenchTab } from '../store/workbenchStore';
import type { MapNodeId } from '../types/content';

export type MapGroup = 'edge' | 'clusters' | 'data' | 'obs';

export interface MapNodeDef {
  id: MapNodeId;
  label: string;
  sub?: string;
  group: MapGroup | 'users';
  tab: WorkbenchTab;
  focus?: WorkbenchFocus;
}

export const MAP_NODE_DEFS: Record<MapNodeId, MapNodeDef> = {
  users: {
    id: 'users',
    label: 'Users',
    group: 'users',
    tab: 'config',
    focus: { configSection: 'edge' },
  },
  dns: {
    id: 'dns',
    label: 'DNS',
    sub: 'pulsegrid.sim',
    group: 'edge',
    tab: 'config',
    focus: { configSection: 'edge' },
  },
  'cdn-waf': {
    id: 'cdn-waf',
    label: 'CDN / WAF',
    sub: 'edge',
    group: 'edge',
    tab: 'config',
    focus: { configSection: 'edge' },
  },
  'l4-lb': {
    id: 'l4-lb',
    label: 'L4 LB',
    sub: 'TCP',
    group: 'edge',
    tab: 'grafana',
    focus: { grafana: { env: 'prod', service: 'traefik' } },
  },
  traefik: {
    id: 'traefik',
    label: 'Traefik',
    sub: 'L7 ingress',
    group: 'edge',
    tab: 'grafana',
    focus: { grafana: { env: 'prod', service: 'traefik' } },
  },
  'cluster-dev': {
    id: 'cluster-dev',
    label: 'dev-k3s',
    sub: 'Flannel',
    group: 'clusters',
    tab: 'terminal',
    focus: { terminalInput: 'kubectl --context=dev get pods' },
  },
  argocd: {
    id: 'argocd',
    label: 'ArgoCD',
    sub: 'on dev-k3s',
    group: 'clusters',
    tab: 'argocd',
    focus: { argocdEnv: 'all' },
  },
  'cluster-stage': {
    id: 'cluster-stage',
    label: 'stage',
    sub: 'Calico',
    group: 'clusters',
    tab: 'terminal',
    focus: { terminalInput: 'kubectl --context=stage get pods' },
  },
  'cluster-prod': {
    id: 'cluster-prod',
    label: 'prod',
    sub: 'Cilium',
    group: 'clusters',
    tab: 'terminal',
    focus: { terminalInput: 'kubectl --context=prod get pods' },
  },
  'bastion-teleport': {
    id: 'bastion-teleport',
    label: 'Teleport',
    sub: 'bastion',
    group: 'data',
    tab: 'terminal',
    focus: { terminalInput: `tsh login --proxy=${HOSTS.teleport}` },
  },
  postgres: {
    id: 'postgres',
    label: 'Postgres',
    sub: 'via PgBouncer',
    group: 'data',
    tab: 'terminal',
    focus: {
      terminalInput:
        'psql -c "SELECT relname, n_live_tup, n_dead_tup FROM pg_stat_user_tables ORDER BY n_dead_tup DESC"',
    },
  },
  redis: {
    id: 'redis',
    label: 'Redis',
    group: 'data',
    tab: 'terminal',
    focus: { terminalInput: 'kubectl --context=prod logs deploy/pulse-api --tail=10' },
  },
  clickhouse: {
    id: 'clickhouse',
    label: 'ClickHouse',
    group: 'data',
    tab: 'terminal',
    focus: { terminalInput: 'kubectl --context=prod top pod -l app=events-olap' },
  },
  opensearch: {
    id: 'opensearch',
    label: 'OpenSearch',
    sub: '1 node',
    group: 'data',
    tab: 'terminal',
    focus: { terminalInput: 'kubectl --context=prod logs deploy/search-idx --tail=10' },
  },
  s3: {
    id: 's3',
    label: 'S3',
    group: 'data',
    tab: 'terminal',
    focus: { terminalInput: 'aws s3 ls s3://pulsegrid-media-prod/' },
  },
  otel: { id: 'otel', label: 'OTel', sub: 'collector', group: 'obs', tab: 'grafana' },
  prometheus: { id: 'prometheus', label: 'Prometheus', group: 'obs', tab: 'grafana' },
  loki: { id: 'loki', label: 'Loki', group: 'obs', tab: 'grafana' },
  tempo: { id: 'tempo', label: 'Tempo', group: 'obs', tab: 'grafana' },
  grafana: { id: 'grafana', label: 'Grafana', group: 'obs', tab: 'grafana' },
};

export const TAB_LABELS: Record<WorkbenchTab, string> = {
  terminal: 'Terminal',
  argocd: 'ArgoCD',
  grafana: 'Grafana',
  config: 'Config',
};
