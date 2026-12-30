import { Badge, type BadgeTone } from '../components/ui/Badge';
import type { ArgoApp, Health } from '../sim/world/types';

/** Every status has an icon and text, so color is never the only signal (R22.6). */
const SYNC: Record<ArgoApp['sync'], { tone: BadgeTone; icon: string }> = {
  Synced: { tone: 'ok', icon: '✓' },
  OutOfSync: { tone: 'warn', icon: '↻' },
  Syncing: { tone: 'info', icon: '⟳' },
  Unknown: { tone: 'err', icon: '?' },
};
const HEALTH: Record<ArgoApp['health'], { tone: BadgeTone; icon: string }> = {
  Healthy: { tone: 'ok', icon: '♥' },
  Progressing: { tone: 'info', icon: '◌' },
  Degraded: { tone: 'err', icon: '✕' },
  Suspended: { tone: 'warn', icon: '॥' },
  Missing: { tone: 'err', icon: '∅' },
};

export function SyncBadge({ value }: { value: ArgoApp['sync'] }) {
  const s = SYNC[value];
  return (
    <Badge tone={s.tone}>
      <span aria-hidden>{s.icon}</span> {value}
    </Badge>
  );
}

export function HealthBadge({ value }: { value: ArgoApp['health'] }) {
  const s = HEALTH[value];
  return (
    <Badge tone={s.tone}>
      <span aria-hidden>{s.icon}</span> {value}
    </Badge>
  );
}

export const NODE_HEALTH: Record<
  Health,
  { icon: string; label: string; stroke: string; text: string }
> = {
  healthy: { icon: '✓', label: 'healthy', stroke: '#34d399', text: 'text-emerald-300' },
  degraded: { icon: '!', label: 'degraded', stroke: '#fbbf24', text: 'text-amber-300' },
  down: { icon: '✕', label: 'down', stroke: '#fb7185', text: 'text-rose-300' },
};
