/**
 * Runs one CLI line against a World: tokenize → parse → handler → actions → output.
 * Pure: returns the new World and the output lines. The terminal UI stores both.
 */
import { reduce } from '../sim/actions/reducer';
import type { World } from '../sim/world/types';
import { parseArgs } from './parse';
import { findFamily, helpLines, NOT_SIMULATED, rootNames } from './registry';
import { suggest } from './suggest';
import { tokenize } from './tokenize';
import { err, lines, muted, out, type Line } from './types';

export interface ExecResult {
  world: World;
  lines: Line[];
  clear?: boolean;
}

export interface ExecOptions {
  history?: readonly string[];
}

export function execute(world: World, raw: string, opts: ExecOptions = {}): ExecResult {
  const line = raw.trim();
  if (!line) return { world, lines: [] };
  const tk = tokenize(line);
  if (!tk.ok) return { world, lines: [err(`error: ${tk.error}`)] };
  const [root, ...rest] = tk.tokens;
  if (!root) return { world, lines: [] };

  if (root === 'help') return { world, lines: helpLines(rest[0], world) };
  if (root === 'clear') return { world, lines: [], clear: true };
  if (root === 'history') {
    const h = opts.history ?? [];
    return { world, lines: h.map((cmd, i) => out(`${String(i + 1).padStart(4)}  ${cmd}`)) };
  }

  const family = findFamily(root);
  if (!family) {
    const alt = NOT_SIMULATED[root];
    if (alt) return { world, lines: [err(`${root}: not simulated in PulseGrid`), muted(alt)] };
    const s = suggest(root, rootNames());
    return {
      world,
      lines: [
        err(`command not found: ${root}`),
        ...(s ? [muted(`Did you mean "${s}"?`)] : [muted('Type help to list commands.')]),
      ],
    };
  }

  const args = parseArgs(rest);
  let result;
  try {
    result = family.run({ world, args, raw: line, history: opts.history ?? [] });
  } catch (e) {
    return {
      world,
      lines: [err(`internal simulator error: ${e instanceof Error ? e.message : String(e)}`)],
    };
  }

  const output: Line[] = [...result.lines];
  let w = world;
  let failed = false;
  for (const action of result.actions ?? []) {
    const r = reduce(w, action, { source: 'cli', raw: line });
    if (!r.result.ok) {
      output.push(...lines(r.result.error, 'err'));
      failed = true;
      break;
    }
    w = r.world;
    if (!result.quietActions && r.result.message) output.push(...lines(r.result.message));
  }
  if (!failed && result.after) output.push(...result.after(w));
  if ((result.actions ?? []).length === 0 && !output.some((l) => l.tone === 'err')) {
    w = reduce(w, { type: 'cli/run' }, { source: 'cli', raw: line }).world;
  }
  return { world: w, lines: output, ...(result.clear ? { clear: true } : {}) };
}
