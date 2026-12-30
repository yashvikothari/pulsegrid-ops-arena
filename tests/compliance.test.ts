import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scanText } from './compliance/scan';

// Vitest runs from the repo root. import.meta.url is not a file: URL under jsdom.
const ROOT = process.cwd();

function listSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...listSourceFiles(p));
    else if (/\.(ts|tsx|json|ya?ml|md)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

describe('compliance scanner', () => {
  it('accepts synthetic addresses, domains, and FAKE secrets', () => {
    const ok = [
      'lb 198.51.100.20 edge 203.0.113.10 vpc 10.50.0.0/21 pod 10.50.7.255',
      'https://api.pulsegrid.sim/v1 and argocd.dev.pulsegrid.sim',
      "token: 'pgs_FAKE_12345678'",
      'apiVersion: argoproj.io/v1alpha1',
      'file values.yaml and image.tag v2.4.1',
      'code: data.sim.world and topology.kubernetes.io/zone=sim-a',
    ].join('\n');
    expect(scanText(ok)).toEqual([]);
  });

  it('flags real IPs, real domains, and secret-shaped strings', () => {
    const bad = [
      'resolver 8.8.8.8',
      'host 10.60.0.1',
      'see https://example.com/docs',
      'key AKIAABCDEFGHIJKLMNOP',
      "password: 'hunter2hunter2'",
    ].join('\n');
    const kinds = scanText(bad).map((f) => `${f.kind}@${f.line}`);
    expect(kinds).toEqual(['ip@1', 'ip@2', 'domain@3', 'secret@4', 'secret@5']);
  });
});

describe('synthetic data compliance (R2.5)', () => {
  const files = [...listSourceFiles(join(ROOT, 'src')), join(ROOT, 'index.html')];

  it('scans at least the data and network modules', () => {
    const rel = files.map((f) => relative(ROOT, f));
    expect(rel).toContain(join('src', 'data', 'network.ts'));
  });

  for (const file of files) {
    it(`${relative(ROOT, file)} contains only synthetic data`, () => {
      expect(scanText(readFileSync(file, 'utf8'))).toEqual([]);
    });
  }
});
