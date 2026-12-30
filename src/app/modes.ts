import { Dumbbell, FlaskConical, Siren, Zap, type LucideIcon } from 'lucide-react';

export interface ModeDef {
  id: 'lab' | 'drills' | 'missions' | 'chaos';
  path: string;
  /** Short label for the mobile tab bar. */
  label: string;
  title: string;
  icon: LucideIcon;
}

/** The four top-level modes (R3.1). */
export const MODES: readonly ModeDef[] = [
  { id: 'lab', path: '/lab', label: 'Lab', title: 'First-Principles Lab', icon: FlaskConical },
  { id: 'drills', path: '/drills', label: 'Drills', title: 'Fundamental Drills', icon: Dumbbell },
  { id: 'missions', path: '/missions', label: 'War Room', title: 'War-Room Missions', icon: Siren },
  { id: 'chaos', path: '/chaos', label: 'Chaos', title: 'Chaos Sandbox', icon: Zap },
];

export function isModePath(path: string): boolean {
  return MODES.some((m) => path === m.path || path.startsWith(`${m.path}/`));
}
