import { ComingSoon, PageHeader } from '../../components/layout/PageHeader';
import { Card } from '../../components/ui/Card';

const DRILLS = [
  {
    title: 'Request Flow Tracer',
    count: '5 scenarios',
    body: 'Click each hop in the order a request travels. Wrong hops explain why that component cannot be next.',
  },
  {
    title: 'Blast Radius Predictor',
    count: '10 scenarios',
    body: 'Predict what happens after a risky change, then see which components are affected and a safer alternative.',
  },
  {
    title: 'Guided Command Logic',
    count: '8 drills',
    body: 'Pick or type the diagnostic command that answers a goal, and learn which output field matters.',
  },
];

export default function DrillsPage() {
  return (
    <>
      <PageHeader
        title="Fundamental Drills"
        intro="Short, focused practice that turns the Lab's mental models into reflexes."
      />
      <ul className="grid gap-4 md:grid-cols-3">
        {DRILLS.map((d) => (
          <li key={d.title}>
            <Card className="h-full">
              <h2 className="text-lg font-semibold text-slate-50">{d.title}</h2>
              <p className="text-xs text-cyan-400">{d.count}</p>
              <p className="mt-2 text-sm text-slate-300">{d.body}</p>
            </Card>
          </li>
        ))}
      </ul>
      <div className="mt-6">
        <ComingSoon what="Drills are being built and will open from these cards." />
      </div>
    </>
  );
}
