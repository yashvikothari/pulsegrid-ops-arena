/**
 * Registry of all authored content. tests/content.test.ts validates everything here.
 */
import type { World } from '../sim/world/types';
import type { BlastScenario, CommandDrill, ConceptDef, TracerScenario } from '../types/content';
import { dataConcepts } from './concepts/data';
import { edgeConcepts } from './concepts/edge';
import { gitopsConcepts } from './concepts/gitops';
import { k8sConcepts } from './concepts/k8s';
import { obsConcepts } from './concepts/obs';
import { blastScenarios as blast } from './drills/blast';
import { commandDrills as commands } from './drills/commands';
import { tracerScenarios as tracer } from './drills/tracer';

export const concepts: ConceptDef[] = [
  ...edgeConcepts,
  ...k8sConcepts,
  ...gitopsConcepts,
  ...dataConcepts,
  ...obsConcepts,
];
export const tracerScenarios: TracerScenario[] = tracer;
export const blastScenarios: BlastScenario[] = blast;
export const commandDrills: CommandDrill<World>[] = commands;
