/**
 * Mission registry (design.md §11–12).
 * The engine only reads missions through this registry, so it has no mission-specific code.
 */
import type { ActionLogEntry, World } from '../../sim/world/types';
import type { MissionDef } from '../../types/content';
import { m1 } from './m1-selfheal-trap';
import { m2 } from './m2-cni-split';
import { m3 } from './m3-cdn-storm';
import { m4 } from './m4-storage-bill';
import { m5 } from './m5-bloat-hunt';
import { m6 } from './m6-missing-slo';
import { m7 } from './m7-drift-audit';

export type Mission = MissionDef<World, ActionLogEntry>;

const registry: Mission[] = [m1, m2, m3, m4, m5, m6, m7];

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
