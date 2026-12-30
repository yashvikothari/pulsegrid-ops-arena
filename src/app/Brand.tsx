import { Link } from 'react-router-dom';

export function Brand() {
  return (
    <Link
      to="/lab"
      className="inline-flex min-h-11 items-center gap-2 font-semibold text-slate-100"
    >
      <svg viewBox="0 0 32 32" width="28" height="28" aria-hidden>
        <rect width="32" height="32" rx="7" fill="#0f172a" />
        <path
          d="M4 17h6l3-8 5 15 3-7h7"
          fill="none"
          stroke="#22d3ee"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span>
        PulseGrid <span className="text-cyan-300">Ops Arena</span>
      </span>
    </Link>
  );
}
