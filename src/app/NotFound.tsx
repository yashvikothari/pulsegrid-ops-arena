import { Link } from 'react-router-dom';
import { PageHeader } from '../components/layout/PageHeader';
import { MODES } from './modes';

export default function NotFound() {
  return (
    <>
      <PageHeader
        title="Page not found"
        intro="That page does not exist. Pick a mode to continue."
      />
      <ul className="flex flex-wrap gap-2">
        {MODES.map((m) => (
          <li key={m.id}>
            <Link
              to={m.path}
              className="inline-flex min-h-11 items-center rounded-lg px-4 text-sm text-cyan-300 ring-1 ring-inset ring-slate-700 hover:bg-slate-800"
            >
              {m.title}
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
