/**
 * Mission registry (design.md §11–12). Missions 1–3 are added in task group 15.
 * The engine only reads missions through this registry, so it has no mission-specific code.
 */
import type { ActionLogEntry, World } from '../../sim/world/types';
import type { MissionDef } from '../../types/content';

export type Mission = MissionDef<World, ActionLogEntry>;

const registry: Mission[] = [];

export function listMissions(): readonly Mission[] {
  return registry;
}

export function getMission(id: string): Mission | undefined {
  return registry.find((m) => m.id === id);
}

/** Adds a mission (used by mission modules and by tests). Returns an unregister function. */
export function registerMission(def: Mission): () => void {
  if (registry.some((m) => m.id === def.id))
    throw new Error(`mission ${def.id} is already registered`);
  registry.push(def);
  registry.sort((a, b) => a.number - b.number);
  return () => {
    const i = registry.indexOf(def);
    if (i >= 0) registry.splice(i, 1);
  };
}

/** Shown on the mission list until each mission's data file lands. */
export const PLANNED_MISSIONS = [
  {
    number: 1,
    title: 'GitOps selfHeal Rollback Trap',
    sub: 'plus a stuck Blue-Green rollout',
    parMttrSec: 360,
  },
  {
    number: 2,
    title: 'Flannel vs Cilium NetworkPolicy Split',
    sub: 'plus stage memory overcommit',
    parMttrSec: 480,
  },
  {
    number: 3,
    title: 'CDN 504 Image Storm',
    sub: 'cache key, S3 latency, Traefik, WAF, and a dev crawler',
    parMttrSec: 600,
  },
] as const;
