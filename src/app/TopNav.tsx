import { Settings } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { cn } from '../lib/cn';
import { Brand } from './Brand';
import { MODES } from './modes';

export function TopNav({ onOpenSettings }: { onOpenSettings: () => void }) {
  return (
    <header className="sticky top-0 z-40 border-b border-slate-800 bg-slate-950/95 backdrop-blur">
      <div className="mx-auto flex max-w-7xl items-center gap-6 px-4">
        <Brand />
        <nav aria-label="Primary" className="flex flex-1 gap-1">
          {MODES.map(({ id, path, title, icon: Icon }) => (
            <NavLink
              key={id}
              to={path}
              className={({ isActive }) =>
                cn(
                  'inline-flex min-h-14 items-center gap-2 border-b-2 px-3 text-sm font-medium',
                  isActive
                    ? 'border-cyan-400 text-cyan-300'
                    : 'border-transparent text-slate-400 hover:text-slate-100',
                )
              }
            >
              <Icon size={18} aria-hidden />
              {title}
            </NavLink>
          ))}
        </nav>
        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Settings"
          className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-100"
        >
          <Settings size={20} aria-hidden />
        </button>
      </div>
    </header>
  );
}
