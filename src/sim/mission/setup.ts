/** Builds the World a mission starts from. */
import { produce } from 'immer';
import type { Mission } from '../../data/missions';
import { completeAllSyncs } from '../controllers/argocd';
import { tick } from '../engine/tick';
import { faultDef } from '../faults/registry';
import { initialWorld } from '../world/initialWorld';
import type { MetricSnapshot, World } from '../world/types';
import { newRuntime } from './runtime';

/** Ticks simulated before the briefing, so the incident is already visible. */
export const WARMUP_TICKS = 5;

export interface MissionWorld {
  world: World;
  /** Metric snapshots from the warm-up ticks, for Grafana history. */
  snapshots: MetricSnapshot[];
}

/** Fresh World with the mission's faults and setup applied, warmed up, waiting at the briefing. */
export function createMissionWorld(def: Mission, seed: number): MissionWorld {
  let w = produce(initialWorld(seed), (d) => {
    for (const id of def.faults) {
      faultDef(id).inject(d);
      d.faults[id] = { since: d.tick };
    }
    def.setup(d);
    d.mission = newRuntime(def.id);
  });
  const snapshots: MetricSnapshot[] = [];
  for (let i = 0; i < WARMUP_TICKS; i++) {
    w = produce(tick(w), (d) => completeAllSyncs(d));
    snapshots.push(w.metrics);
  }
  w = produce(w, (d) => {
    d.actionLog = [];
  });
  return { world: w, snapshots };
}
