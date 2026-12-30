import { Settings } from 'lucide-react';
import { Brand } from './Brand';

export function MobileHeader({ onOpenSettings }: { onOpenSettings: () => void }) {
  return (
    <header className="sticky top-0 z-40 flex items-center justify-between border-b border-slate-800 bg-slate-950/95 px-3 pt-[env(safe-area-inset-top)] backdrop-blur">
      <Brand />
      <button
        type="button"
        onClick={onOpenSettings}
        aria-label="Settings"
        className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-100"
      >
        <Settings size={20} aria-hidden />
      </button>
    </header>
  );
}
