import type { Health } from '../sim/world/types';

/** Map node health: an icon and a label as well as a color (R22.6). */
export const NODE_HEALTH: Record<
  Health,
  { icon: string; label: string; stroke: string; text: string }
> = {
  healthy: { icon: '✓', label: 'healthy', stroke: '#34d399', text: 'text-emerald-300' },
  degraded: { icon: '!', label: 'degraded', stroke: '#fbbf24', text: 'text-amber-300' },
  down: { icon: '✕', label: 'down', stroke: '#fb7185', text: 'text-rose-300' },
};
