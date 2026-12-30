import { useSyncExternalStore } from 'react';

/**
 * Lets hints and drills paste a command into whichever terminal is mounted (R5.4).
 * A terminal registers a paste handler while mounted. Pasting never runs the command.
 */
type PasteHandler = (command: string) => void;

const handlers = new Set<PasteHandler>();
const subscribers = new Set<() => void>();

function notify() {
  for (const s of subscribers) s();
}

export const terminalBus = {
  paste(command: string): boolean {
    if (handlers.size === 0) return false;
    for (const h of handlers) h(command);
    return true;
  },
  register(handler: PasteHandler): () => void {
    handlers.add(handler);
    notify();
    return () => {
      handlers.delete(handler);
      notify();
    };
  },
  subscribe(cb: () => void): () => void {
    subscribers.add(cb);
    return () => subscribers.delete(cb);
  },
  isOpen(): boolean {
    return handlers.size > 0;
  },
};

export function useTerminalOpen(): boolean {
  return useSyncExternalStore(terminalBus.subscribe, terminalBus.isOpen, () => false);
}
