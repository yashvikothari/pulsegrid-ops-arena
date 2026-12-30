import type { Action } from '../sim/actions/types';
import type { EnvId, World } from '../sim/world/types';
import type { ParsedArgs } from './parse';

export type LineTone = 'out' | 'muted' | 'ok' | 'warn' | 'err' | 'cmd';

export interface Line {
  text: string;
  tone?: LineTone;
}

export interface CliResult {
  lines: Line[];
  /** Actions to dispatch, in order. Their result messages are printed after `lines`. */
  actions?: Action[];
  /** Suppress success messages from actions (the handler printed its own). */
  quietActions?: boolean;
  /** Clear the terminal (the `clear` builtin). */
  clear?: boolean;
  /** Printed after actions were applied, using the new World. */
  after?: (world: World) => Line[];
}

export interface CliContext {
  world: World;
  /** Arguments after the command root (for example after `kubectl`). */
  args: ParsedArgs;
  raw: string;
  history: readonly string[];
}

export type Handler = (ctx: CliContext) => CliResult;

export interface CommandFamily {
  name: string;
  summary: string;
  usage: string[];
  run: Handler;
}

export const out = (text: string): Line => ({ text });
export const muted = (text: string): Line => ({ text, tone: 'muted' });
export const err = (text: string): Line => ({ text, tone: 'err' });
export const okLine = (text: string): Line => ({ text, tone: 'ok' });
export const warn = (text: string): Line => ({ text, tone: 'warn' });
export const lines = (text: string, tone?: LineTone): Line[] =>
  text.split('\n').map((t) => (tone ? { text: t, tone } : { text: t }));
export const fail = (text: string): CliResult => ({ lines: lines(text, 'err') });

export const CONTEXTS: readonly EnvId[] = ['dev', 'stage', 'prod'];
