/**
 * Registry of all authored content. Content modules are added here as they are written
 * (Lab: task group 16, Drills: 17, Missions: 15). tests/content.test.ts validates
 * everything registered here.
 */
import type { BlastScenario, CommandDrill, ConceptDef, TracerScenario } from '../types/content';

export const concepts: ConceptDef[] = [];
export const tracerScenarios: TracerScenario[] = [];
export const blastScenarios: BlastScenario[] = [];
export const commandDrills: CommandDrill[] = [];
