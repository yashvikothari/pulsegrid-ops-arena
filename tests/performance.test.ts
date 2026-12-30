import { describe, expect, it } from 'vitest';
import { FAULT_IDS } from '../src/types/content';
import { act, advance, baseWorld } from './helpers/sim';
import { tick } from '../src/sim/engine/tick';

describe('performance budget (R22.2)', () => {
  it('a tick with every fault active stays well under one 16 ms frame', () => {
    let w = baseWorld();
    for (const id of FAULT_IDS) w = act(w, { type: 'fault/set', id, on: true });
    w = advance(w, 5);
    const n = 40;
    const t0 = performance.now();
    for (let i = 0; i < n; i++) w = tick(w);
    const avg = (performance.now() - t0) / n;
    // The engine gets at most half the frame; React renders in the other half.
    expect(avg).toBeLessThan(8);
  });
});
