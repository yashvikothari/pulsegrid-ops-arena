import { FAULTS } from '../../data/faults';
import type { FaultId } from '../../types/content';
import type { TickContext } from '../engine/context';
import type { World } from '../world/types';

export function faultDef(id: FaultId) {
  const def = FAULTS.find((f) => f.id === id);
  if (!def) throw new Error(`unknown fault ${id}`);
  return def;
}

/** Applies per-tick modifiers of active faults (tick stage 1). */
export function faultsStage(w: World, _ctx: TickContext): void {
  for (const id of Object.keys(w.faults) as FaultId[]) faultDef(id).modifiers?.(w);
}
