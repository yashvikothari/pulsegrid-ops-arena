import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyImport,
  buildExport,
  exportFileName,
  importFromFile,
  parseImport,
  resetAll,
} from './persistence';
import { emptyProgress, PROGRESS_KEY, useProgressStore } from './progressStore';
import {
  isUsingMemoryStorage,
  onStorageFallback,
  resetSafeStorageForTests,
  safeStorage,
} from './safeStorage';
import { defaultSettings, SETTINGS_KEY, useSettingsStore } from './settingsStore';

beforeEach(() => {
  resetSafeStorageForTests();
  useSettingsStore.setState({ ...defaultSettings });
  useProgressStore.setState(emptyProgress());
});

afterEach(() => {
  vi.restoreAllMocks();
});

function seed() {
  useSettingsStore.getState().setDifficulty('hardcore');
  const p = useProgressStore.getState();
  p.recordConcept('edge.dns-proxied', 'b', true);
  p.revealHint('quiz:edge.dns-proxied', 1);
  p.recordMission('m1-selfheal-trap', 'A', 412);
  p.pushTerminalHistory('kubectl --context=prod get pods');
}

describe('export and import (R4.3, R4.4)', () => {
  it('round-trips all persisted state', () => {
    seed();
    const json = JSON.stringify(buildExport(new Date('2026-01-02T03:04:05Z')));
    resetAll();
    expect(useSettingsStore.getState().difficulty).toBe('practice');
    expect(useProgressStore.getState().missionBests).toEqual({});

    const result = parseImport(json);
    expect(result.ok).toBe(true);
    if (result.ok) applyImport(result.data);
    expect(useSettingsStore.getState().difficulty).toBe('hardcore');
    expect(useProgressStore.getState().missionBests['m1-selfheal-trap']?.rank).toBe('A');
    expect(useProgressStore.getState().hintUsage['quiz:edge.dns-proxied']).toBe(1);
    expect(useProgressStore.getState().terminalHistory).toEqual([
      'kubectl --context=prod get pods',
    ]);
  });

  it('names the file with the date', () => {
    expect(exportFileName(new Date('2026-01-02T03:04:05Z'))).toBe(
      'pulsegrid-ops-arena-20260102.json',
    );
  });

  it('rejects invalid files with a specific error and leaves state unchanged (R4.5)', async () => {
    seed();
    const before = JSON.stringify(buildExport(new Date(0)));

    expect(parseImport('{not json')).toEqual({ ok: false, error: 'File is not valid JSON.' });

    const bad = JSON.parse(before);
    bad.progress.hintUsage['x'] = 7;
    const r = parseImport(JSON.stringify(bad));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('progress.hintUsage.x');

    const wrongApp = { ...JSON.parse(before), app: 'other' };
    const file = new File([JSON.stringify(wrongApp)], 'x.json', { type: 'application/json' });
    const fr = await importFromFile(file);
    expect(fr.ok).toBe(false);

    expect(JSON.stringify(buildExport(new Date(0)))).toBe(before);
  });

  it('rejects files over 2 MB', async () => {
    const big = new File(['x'.repeat(2 * 1024 * 1024 + 1)], 'big.json');
    expect(await importFromFile(big)).toEqual({ ok: false, error: 'File is larger than 2 MB.' });
  });
});

describe('reset (R4.6)', () => {
  it('clears stores and storage keys', () => {
    seed();
    resetAll();
    expect(useProgressStore.getState().conceptResults).toEqual({});
    expect(window.localStorage.getItem(SETTINGS_KEY)).toBeNull();
    expect(window.localStorage.getItem(PROGRESS_KEY)).toBeNull();
  });
});

describe('persistence to localStorage (R4.1)', () => {
  it('writes progress under its key', () => {
    useProgressStore.getState().recordDrill('tracer.https-api', true, 1);
    const raw = window.localStorage.getItem(PROGRESS_KEY);
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw ?? '{}').state.drillResults['tracer.https-api'].mistakes).toBe(1);
  });
});

describe('storage failure fallback (R4.7)', () => {
  it('switches to memory once and keeps values readable', () => {
    const listener = vi.fn();
    onStorageFallback(listener);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    safeStorage.setItem('k', 'v1');
    safeStorage.setItem('k', 'v2');
    expect(isUsingMemoryStorage()).toBe(true);
    expect(safeStorage.getItem('k')).toBe('v2');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith('Browser storage is full.');

    const late = vi.fn();
    onStorageFallback(late);
    expect(late).toHaveBeenCalledTimes(1);
  });

  it('keeps the app working when stores write during a failure', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    expect(() => useProgressStore.getState().recordDrill('d', true, 0)).not.toThrow();
    expect(useProgressStore.getState().drillResults['d']?.correct).toBe(true);
  });
});

describe('progress rules', () => {
  it('only reveals hint tiers in order (R5.2)', () => {
    const p = useProgressStore.getState();
    expect(p.revealHint('i', 2)).toBe(false);
    expect(p.revealHint('i', 1)).toBe(true);
    expect(p.revealHint('i', 3)).toBe(false);
    expect(p.revealHint('i', 2)).toBe(true);
    expect(useProgressStore.getState().hintUsage['i']).toBe(2);
  });

  it('keeps the best rank and best MTTR separately', () => {
    const p = useProgressStore.getState();
    p.recordMission('m', 'B', 300);
    p.recordMission('m', 'S', 500);
    p.recordMission('m', 'A', 200);
    expect(useProgressStore.getState().missionBests['m']).toMatchObject({
      rank: 'S',
      mttrSec: 200,
    });
  });

  it('caps terminal history at 100 and skips consecutive duplicates', () => {
    const p = useProgressStore.getState();
    for (let i = 0; i < 120; i++) p.pushTerminalHistory(`cmd ${i}`);
    p.pushTerminalHistory('cmd 119');
    const h = useProgressStore.getState().terminalHistory;
    expect(h).toHaveLength(100);
    expect(h[0]).toBe('cmd 20');
    expect(h[99]).toBe('cmd 119');
  });
});

describe('simulator snapshot in export and import (R4.2, R4.3)', () => {
  it('exports the World and restores it on import', async () => {
    const { useSimStore } = await import('./simStore');
    useSimStore.getState().reset();
    useSimStore.getState().tickOnce();
    useSimStore.getState().dispatch({ type: 'session/useContext', env: 'stage' });
    const file = buildExport(new Date('2026-01-02T03:04:05Z'));
    expect(file.sim?.world.tick).toBe(1);
    useSimStore.getState().reset();
    expect(useSimStore.getState().world.session.kubeContext).toBe('prod');
    const r = parseImport(JSON.stringify(file));
    expect(r.ok).toBe(true);
    if (r.ok) applyImport(r.data);
    expect(useSimStore.getState().world.tick).toBe(1);
    expect(useSimStore.getState().world.session.kubeContext).toBe('stage');
  });

  it('rejects a corrupted World and changes nothing', async () => {
    const { useSimStore } = await import('./simStore');
    useSimStore.getState().reset();
    const before = useSimStore.getState().world;
    const file = JSON.parse(JSON.stringify(buildExport(new Date(0)))) as {
      sim: { world: { clusters: { prod: { cni: string } } } };
    };
    file.sim.world.clusters.prod.cni = 'mystery-cni';
    const r = parseImport(JSON.stringify(file));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('sim.world.clusters.prod.cni');
    expect(useSimStore.getState().world).toBe(before);
  });

  it('still imports files exported before the simulator existed', () => {
    const file = buildExport(new Date(0)) as Record<string, unknown>;
    delete file['sim'];
    expect(parseImport(JSON.stringify(file)).ok).toBe(true);
  });
});
