import { X } from 'lucide-react';
import { useEffect } from 'react';
import { cn } from '../../lib/cn';
import { useToastStore, type Toast, type ToastTone } from '../../store/toastStore';

const TONES: Record<ToastTone, string> = {
  info: 'ring-cyan-700',
  success: 'ring-emerald-700',
  warn: 'ring-amber-600',
  error: 'ring-rose-600',
};

function ToastItem({ t }: { t: Toast }) {
  const dismiss = useToastStore((s) => s.dismiss);
  useEffect(() => {
    const h = setTimeout(
      () => dismiss(t.id),
      t.tone === 'error' || t.tone === 'warn' ? 8000 : 4000,
    );
    return () => clearTimeout(h);
  }, [t.id, t.tone, dismiss]);
  return (
    <div
      role={t.tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'pointer-events-auto flex items-start gap-2 rounded-lg bg-slate-900 py-1 pl-3 text-sm text-slate-100 shadow-lg ring-1',
        TONES[t.tone],
      )}
    >
      <p className="py-2">{t.message}</p>
      <button
        type="button"
        aria-label="Dismiss notification"
        onClick={() => dismiss(t.id)}
        className="inline-flex h-11 w-11 shrink-0 items-center justify-center text-slate-400 hover:text-slate-100"
      >
        <X size={16} aria-hidden />
      </button>
    </div>
  );
}

/** Toast stack. Sits above the mobile bottom tab bar. */
export function Toaster() {
  const toasts = useToastStore((s) => s.toasts);
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-[calc(72px+env(safe-area-inset-bottom))] z-[60] flex flex-col items-center gap-2 px-4 md:bottom-4 md:items-end"
    >
      {toasts.map((t) => (
        <ToastItem key={t.id} t={t} />
      ))}
    </div>
  );
}
