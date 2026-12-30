import { describe, expect, it } from 'vitest';
import { baselineValues, baselineValuesText } from './baseline';
import { formatCpu, formatMemory, parseCpu, parseMemory } from './quantity';
import { parseValues, renderValues } from './values';

describe('quantities', () => {
  it('parses and formats CPU and memory', () => {
    expect(parseCpu('250m')).toBe(250);
    expect(parseCpu('1.5')).toBe(1500);
    expect(parseCpu(2)).toBe(2000);
    expect(parseCpu('abc')).toBeNull();
    expect(parseMemory('256Mi')).toBe(256);
    expect(parseMemory('2Gi')).toBe(2048);
    expect(parseMemory('nope')).toBeNull();
    expect(formatCpu(1000)).toBe('1');
    expect(formatCpu(750)).toBe('750m');
    expect(formatMemory(2048)).toBe('2Gi');
    expect(formatMemory(1536)).toBe('1536Mi');
  });
});

describe('values.yaml', () => {
  it('round-trips every baseline file', () => {
    for (const [name, env] of [
      ['pulse-api', 'prod'],
      ['auth-core', 'prod'],
      ['traefik', 'stage'],
      ['media-worker', 'dev'],
    ] as const) {
      const r = parseValues(baselineValuesText(name, env));
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.values).toEqual(baselineValues(name, env));
    }
  });

  it('renders the prod auth-core allow-list as a readable ingress rule', () => {
    const text = baselineValuesText('auth-core', 'prod');
    expect(text).toContain(
      '    - from:\n        - app: pulse-api\n        - app: realtime-hub\n      ports: [8443]',
    );
  });

  it('reports YAML syntax errors with a line number (R15.4)', () => {
    const text = baselineValuesText('pulse-api', 'stage').replace(
      'replicaCount: 2',
      'replicaCount: [2',
    );
    const r = parseValues(text);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toMatch(/YAML syntax error/);
      expect(r.line).toBeGreaterThan(0);
    }
  });

  it('reports schema errors with the field path and line', () => {
    const text = baselineValuesText('pulse-api', 'stage').replace(
      'replicaCount: 2',
      'replicaCount: two',
    );
    const r = parseValues(text);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toContain('replicaCount');
      expect(r.line).toBe(text.split('\n').findIndex((l) => l.startsWith('replicaCount')) + 1);
    }
  });

  it('rejects requests above limits and bad quantities', () => {
    const v = baselineValues('media-worker', 'stage');
    const bad = renderValues('media-worker', 'stage', {
      ...v,
      resources: { ...v.resources, memReqMi: 4096 },
    });
    expect(parseValues(bad)).toMatchObject({
      ok: false,
      error: expect.stringContaining('requests cannot be greater'),
    });
    expect(parseValues(bad.replace(/memory: 1792Mi/, 'memory: lots'))).toMatchObject({ ok: false });
  });
});
