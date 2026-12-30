/**
 * Content schemas (design.md §11). Content lives in typed modules under src/data/.
 *
 * FaultDef and MissionDef are generic over the World type so that this module has no
 * dependency on the simulation core. The simulation core binds them to its concrete
 * World type (task group 6).
 */
import type { EnvId } from '../data/network';

export type HintTier = 1 | 2 | 3;

export interface HintSet {
  /** Level 1: Gentle Nudge. Points at where to look. */
  l1: string;
  /** Level 2: First-Principles Clue. Explains the mechanism. */
  l2: string;
  /** Level 3: Exact Step. The exact action or command, plus why it works. */
  l3: { text: string; command?: string; why: string };
}

export interface QuizOption {
  id: string;
  text: string;
  /** Why this option is right or wrong, from first principles. */
  explanation: string;
}

export interface QuizQuestion {
  prompt: string;
  options: QuizOption[];
  correctId: string;
  hints: HintSet;
}

export const PILLARS = [
  { id: 'edge', title: 'Edge & Networking' },
  { id: 'k8s', title: 'Kubernetes & Containers' },
  { id: 'gitops', title: 'GitOps & Delivery' },
  { id: 'data', title: 'Data & Zero-Trust Access' },
  { id: 'obs', title: 'Observability & SRE Math' },
] as const;
export type PillarId = (typeof PILLARS)[number]['id'];

/** Nodes on the War-Room architecture map (requirements R11.1). */
export const MAP_NODES = [
  'users',
  'dns',
  'cdn-waf',
  'l4-lb',
  'traefik',
  'cluster-dev',
  'argocd',
  'cluster-stage',
  'cluster-prod',
  'bastion-teleport',
  'postgres',
  'redis',
  'clickhouse',
  'opensearch',
  's3',
  'otel',
  'prometheus',
  'loki',
  'tempo',
  'grafana',
] as const;
export type MapNodeId = (typeof MAP_NODES)[number];

/** Chaos faults (requirements Appendix G). */
export const FAULT_IDS = [
  'cache-key-explosion',
  'nat-gateway-detached',
  'traefik-single-replica',
  'stage-mem-overcommit',
  'postgres-autovacuum-off',
  'prometheus-cardinality',
] as const;
export type FaultId = (typeof FAULT_IDS)[number];

export const METRIC_KEYS = [
  'cdnHitPct',
  'edgeRps',
  'originRps',
  'originP99Ms',
  'rate5xxPct',
  'rate504Pct',
  'cpuUsageM',
  'memUsageMi',
  'errorBudgetPct',
  'burnRate',
  'dbLatencyMs',
  'tsdbSeries',
  'retentionDays',
  'egressErrors',
] as const;
export type MetricKey = (typeof METRIC_KEYS)[number];

/**
 * A small request-flow diagram: steps drawn in order with arrows between them
 * (left to right on wide screens, top to bottom on phones). `broken` describes the
 * state after the misconfiguration, so one component draws every concept (R6.4).
 */
export interface DiagramStep {
  id: string;
  label: string;
  sub?: string;
}

export interface DiagramSpec {
  steps: DiagramStep[];
  /** Optional label for each arrow; index i is the arrow from steps[i] to steps[i + 1]. */
  links?: (string | null)[];
  broken: {
    /** Steps that fail or become unreachable. */
    down?: string[];
    /** Arrow indexes that stop carrying traffic. */
    cut?: number[];
    /** Replacement sub-labels in the broken state (step id → text). */
    sub?: Record<string, string>;
    /** One-line caption shown under the broken diagram. */
    note: string;
  };
}

export interface ConceptDef {
  id: string;
  pillar: PillarId;
  title: string;
  /** Plain-English mental model, at most about 120 words. */
  mentalModel: string;
  diagram: DiagramSpec;
  breaks: { toggleLabel: string; whatBreaks: string; mechanism: string };
  check: QuizQuestion;
  links: { drills: string[]; missions: string[] };
}

export interface TracerHop {
  label: string;
  /** One-line explanation shown in the completed path summary. */
  explain: string;
}

export interface TracerScenario {
  id: string;
  title: string;
  request: string;
  /** One variant normally; two for HIT/MISS style scenarios. */
  variants: { id: string; label: string; path: string[] }[];
  hops: Record<string, TracerHop>;
  distractors: { hop: string; feedback: string }[];
  /** Feedback when a hop that belongs to the path is clicked too early. */
  wrongOrderFeedback: Record<string, string>;
  hints: HintSet;
}

export interface BlastScenario {
  id: string;
  title: string;
  setup: string;
  action: string;
  question: QuizQuestion;
  affected: MapNodeId[];
  saferAlternative: string;
}

export interface CommandDrill<W = unknown> {
  id: string;
  title: string;
  goal: string;
  /** kube context for the drill World. Commands without --context use it. */
  context: EnvId;
  /**
   * Accepted commands. After normalization they must match exactly, except that
   * `<pod>` is the drill's subject pod and `<any>` matches any single token.
   */
  accepted: string[];
  /** Clickable suggestions (hidden in Hardcore Mode). `<pod>` is filled in. */
  chips: string[];
  /** Plausible wrong commands and why they do not answer the goal. */
  wrong: { command: string; why: string }[];
  /** Which part of the output answers the goal. */
  readOutput: string;
  /** Builds the drill's World. */
  world: {
    faults?: FaultId[];
    setup?(w: W): void;
    /** Ticks simulated after setup so the symptom is visible. */
    ticks?: number;
  };
  /** The pod `<pod>` refers to: prefers a restarted pod of this workload. */
  pod?: { workload: string };
  hints: HintSet;
}

export interface FaultDef<W> {
  id: FaultId;
  label: string;
  pillar: PillarId;
  mechanism: string;
  affects: { nodes: MapNodeId[]; metrics: MetricKey[] };
  inject(w: W): void;
  revert(w: W): void;
  modifiers?(w: W): void;
}

export interface ActionLogEntryBase {
  tick: number;
  type: string;
  source: 'cli' | 'ui' | 'sandbox' | 'system';
  raw?: string;
}

export interface MissionObjective<W> {
  id: string;
  label: string;
  check(w: W): boolean;
  hints: HintSet;
}

export interface MissionAntiPattern<W, L extends ActionLogEntryBase = ActionLogEntryBase> {
  id: string;
  label: string;
  why: string;
  detect(log: L[], w: W): boolean;
}

export interface MissionDef<W, L extends ActionLogEntryBase = ActionLogEntryBase> {
  id: string;
  number: 1 | 2 | 3;
  title: string;
  pillars: PillarId[];
  briefing: { situation: string; impact: string; pages: string[] };
  parMttrSec: number;
  faults: FaultId[];
  setup(w: W): void;
  objectives: MissionObjective<W>[];
  antiPatterns: MissionAntiPattern<W, L>[];
  checkpoint: QuizQuestion;
  postmortem: {
    rootCause: string;
    contributing: string[];
    lessons: string[];
    creditActions?: { match(a: L): boolean; label: string }[];
  };
  /** CLI lines and 'ui:' actions that solve the mission. Used by the replay test. */
  solutionScript: string[];
}
