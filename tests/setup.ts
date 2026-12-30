import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach } from 'vitest';
import { installMatchMedia, setViewportWidth } from './helpers/viewport';

installMatchMedia();

beforeEach(() => {
  setViewportWidth(1280);
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});
