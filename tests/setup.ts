import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach } from 'vitest';
import { useWorkbenchStore, WELCOME_LINES } from '../src/store/workbenchStore';
import { installMatchMedia, setViewportWidth } from './helpers/viewport';

installMatchMedia();

// jsdom has no ResizeObserver (used by the map and Recharts).
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}

beforeEach(() => {
  setViewportWidth(1280);
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  useWorkbenchStore.setState({ focus: {}, terminalLines: WELCOME_LINES, terminalScope: null });
});
