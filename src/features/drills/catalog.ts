import { blastScenarios, commandDrills, tracerScenarios } from '../../data/content';

export const DRILL_KINDS = [
  {
    kind: 'tracer',
    title: 'Request Flow Tracer',
    body: 'Click each hop in the order a request travels. Wrong hops explain why that component cannot be next.',
    items: tracerScenarios.map((t) => ({ id: t.id, title: t.title })),
  },
  {
    kind: 'blast',
    title: 'Blast Radius Predictor',
    body: 'Predict what happens after a risky change, then see which components are affected and a safer alternative.',
    items: blastScenarios.map((b) => ({ id: b.id, title: b.title })),
  },
  {
    kind: 'commands',
    title: 'Guided Command Logic',
    body: 'Pick or type the diagnostic command that answers a goal, and learn which output field matters.',
    items: commandDrills.map((d) => ({ id: d.id, title: d.title })),
  },
] as const;

export type DrillKind = (typeof DRILL_KINDS)[number]['kind'];
