import { NavLink } from 'react-router-dom';
import { cn } from '../lib/cn';
import { MODES } from './modes';

/** Fixed bottom tab bar for viewports under 768 px (R3.3). */
export function BottomTabs() {
  return (
    <nav
      aria-label="Modes"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-800 bg-slate-950/95 pb-[env(safe-area-inset-bottom)] backdrop-blur"
    >
      <ul className="grid grid-cols-4">
        {MODES.map(({ id, path, label, title, icon: Icon }) => (
          <li key={id}>
            <NavLink
              to={path}
              aria-label={title}
              className={({ isActive }) =>
                cn(
                  'flex min-h-16 flex-col items-center justify-center gap-1 text-[11px] font-medium',
                  isActive ? 'text-cyan-300' : 'text-slate-400 hover:text-slate-100',
                )
              }
            >
              <Icon size={22} aria-hidden />
              <span aria-hidden>{label}</span>
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
