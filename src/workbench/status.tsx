import { Badge, type BadgeTone } from '../components/ui/Badge';
import type { ArgoApp } from '../sim/world/types';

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
