import { useSettingsStore } from '../store/settingsStore';
import { useMediaQuery } from './useMediaQuery';

/** True when the user turned on Reduce motion or the OS prefers reduced motion. */
export function useReducedMotion(): boolean {
  const setting = useSettingsStore((s) => s.reducedMotion);
  const os = useMediaQuery('(prefers-reduced-motion: reduce)');
  return setting || os;
}
