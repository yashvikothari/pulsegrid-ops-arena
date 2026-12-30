/** Hand-authored SVG layouts for the architecture map (task 12.1, R11.1, R11.5). */
import type { MapNodeId } from '../types/content';
import type { MapGroup } from './nodes';

export type EdgeKind = 'flow' | 'control' | 'telemetry';

export interface MapEdge {
  from: MapNodeId;
  to: MapNodeId;
  kind: EdgeKind;
}

export interface MapLayout {
  width: number;
  height: number;
  radius: number;
  nodes: Record<MapNodeId, { x: number; y: number }>;
  groups: { id: MapGroup; label: string; x: number; y: number; w: number; h: number }[];
}

export const MAP_EDGES: MapEdge[] = [
  { from: 'users', to: 'dns', kind: 'control' },
  { from: 'users', to: 'cdn-waf', kind: 'flow' },
  { from: 'cdn-waf', to: 'l4-lb', kind: 'flow' },
  { from: 'l4-lb', to: 'traefik', kind: 'flow' },
  { from: 'traefik', to: 'cluster-dev', kind: 'flow' },
  { from: 'traefik', to: 'cluster-stage', kind: 'flow' },
  { from: 'traefik', to: 'cluster-prod', kind: 'flow' },
  { from: 'argocd', to: 'cluster-dev', kind: 'control' },
  { from: 'argocd', to: 'cluster-stage', kind: 'control' },
  { from: 'argocd', to: 'cluster-prod', kind: 'control' },
  { from: 'cluster-prod', to: 'postgres', kind: 'flow' },
  { from: 'bastion-teleport', to: 'postgres', kind: 'control' },
  { from: 'cluster-prod', to: 'redis', kind: 'flow' },
  { from: 'cluster-prod', to: 'clickhouse', kind: 'flow' },
  { from: 'cluster-prod', to: 'opensearch', kind: 'flow' },
  { from: 'cluster-prod', to: 's3', kind: 'flow' },
  { from: 'cluster-dev', to: 'otel', kind: 'telemetry' },
  { from: 'cluster-stage', to: 'otel', kind: 'telemetry' },
  { from: 'cluster-prod', to: 'otel', kind: 'telemetry' },
  { from: 'otel', to: 'prometheus', kind: 'telemetry' },
  { from: 'otel', to: 'loki', kind: 'telemetry' },
  { from: 'otel', to: 'tempo', kind: 'telemetry' },
  { from: 'prometheus', to: 'grafana', kind: 'telemetry' },
  { from: 'loki', to: 'grafana', kind: 'telemetry' },
  { from: 'tempo', to: 'grafana', kind: 'telemetry' },
];

export const HORIZONTAL: MapLayout = {
  width: 800,
  height: 570,
  radius: 22,
  nodes: {
    users: { x: 40, y: 230 },
    dns: { x: 140, y: 120 },
    'cdn-waf': { x: 140, y: 230 },
    'l4-lb': { x: 230, y: 230 },
    traefik: { x: 320, y: 230 },
    'cluster-dev': { x: 425, y: 100 },
    'cluster-stage': { x: 425, y: 230 },
    'cluster-prod': { x: 425, y: 360 },
    argocd: { x: 525, y: 100 },
    'bastion-teleport': { x: 560, y: 260 },
    postgres: { x: 655, y: 215 },
    redis: { x: 655, y: 300 },
    clickhouse: { x: 655, y: 385 },
    opensearch: { x: 750, y: 255 },
    s3: { x: 750, y: 345 },
    otel: { x: 425, y: 490 },
    prometheus: { x: 535, y: 455 },
    loki: { x: 535, y: 530 },
    tempo: { x: 645, y: 490 },
    grafana: { x: 750, y: 490 },
  },
  groups: [
    { id: 'edge', label: 'Edge', x: 100, y: 70, w: 255, h: 220 },
    { id: 'clusters', label: 'Kubernetes', x: 380, y: 55, w: 195, h: 355 },
    { id: 'data', label: 'Data layer', x: 595, y: 175, w: 200, h: 250 },
    { id: 'obs', label: 'Obs-VM', x: 380, y: 430, w: 415, h: 135 },
  ],
};

export const VERTICAL: MapLayout = {
  width: 420,
  height: 1150,
  radius: 24,
  nodes: {
    users: { x: 210, y: 40 },
    dns: { x: 90, y: 140 },
    'cdn-waf': { x: 210, y: 160 },
    'l4-lb': { x: 210, y: 260 },
    traefik: { x: 210, y: 360 },
    'cluster-dev': { x: 80, y: 480 },
    'cluster-stage': { x: 210, y: 480 },
    'cluster-prod': { x: 340, y: 480 },
    argocd: { x: 80, y: 590 },
    'bastion-teleport': { x: 65, y: 720 },
    postgres: { x: 165, y: 720 },
    redis: { x: 265, y: 720 },
    s3: { x: 360, y: 720 },
    clickhouse: { x: 140, y: 820 },
    opensearch: { x: 290, y: 820 },
    otel: { x: 210, y: 935 },
    prometheus: { x: 90, y: 1030 },
    loki: { x: 210, y: 1030 },
    tempo: { x: 330, y: 1030 },
    grafana: { x: 210, y: 1110 },
  },
  groups: [
    { id: 'edge', label: 'Edge', x: 30, y: 95, w: 360, h: 315 },
    { id: 'clusters', label: 'Kubernetes', x: 20, y: 430, w: 380, h: 215 },
    { id: 'data', label: 'Data layer', x: 15, y: 665, w: 390, h: 210 },
    { id: 'obs', label: 'Obs-VM', x: 30, y: 890, w: 360, h: 250 },
  ],
};
