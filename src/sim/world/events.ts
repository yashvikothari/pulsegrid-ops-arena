import type { SimEvent, World } from './types';

export const EVENTS_MAX = 200;
export const ACTION_LOG_MAX = 300;

/** Appends an event to a World draft, keeping the newest EVENTS_MAX. */
export function pushEvent(w: World, e: Omit<SimEvent, 'tick'> & { tick?: number }): void {
  w.events.push({ ...e, tick: e.tick ?? w.tick });
  if (w.events.length > EVENTS_MAX) w.events.splice(0, w.events.length - EVENTS_MAX);
}
