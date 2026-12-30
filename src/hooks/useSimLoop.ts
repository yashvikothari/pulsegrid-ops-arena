import { useEffect } from 'react';
import { useSimStore } from '../store/simStore';

/** Runs the single simulation loop while `active` and the component is mounted. */
export function useSimLoop(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    useSimStore.getState().start();
    return () => useSimStore.getState().stop();
  }, [active]);
}
