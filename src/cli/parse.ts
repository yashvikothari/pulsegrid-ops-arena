/**
 * Generic argument parser. Supports `--k=v`, `--k v` (for known value flags), `-n v`,
 * grouped short booleans (`-sI`), and everything after `--` as `rest`.
 */

/** Long and short flags that take a value, across all command families. */
export const VALUE_FLAGS = new Set([
  'context',
  'namespace',
  'n',
  'output',
  'o',
  'selector',
  'l',
  'replicas',
  'tail',
  'container',
  'c',
  'p',
  'patch',
  'type',
  'm',
  'message',
  'proxy',
  'user',
  'bucket',
  'prefix',
  'key',
  'version-id',
  'versioning-configuration',
  'H',
  'header',
  'max-time',
  'd',
  'dbname',
  'U',
  'X',
  'request',
  'from',
  'tunnel-port',
  'lifecycle-configuration',
  'volume-id',
  'filters',
  'port',
  'db',
  'h',
  'sync-policy',
  'format',
  'since',
  'revision',
]);

/** Short boolean flags that may be grouped (-sI, -it). */
export const BOOL_SHORT = new Set([
  's',
  'S',
  'I',
  'v',
  'i',
  't',
  'A',
  'a',
  'L',
  'k',
  'f',
  'q',
  'w',
  'r',
]);

export interface ParsedArgs {
  positionals: string[];
  flags: Record<string, string | true>;
  /** Tokens after a bare `--`. */
  rest: string[];
  /** Every flag occurrence in order (for repeatable flags like -H). */
  flagList: [string, string | true][];
}

export function parseArgs(
  tokens: readonly string[],
  valueFlags: ReadonlySet<string> = VALUE_FLAGS,
): ParsedArgs {
  const res: ParsedArgs = { positionals: [], flags: {}, rest: [], flagList: [] };
  const setFlag = (k: string, v: string | true) => {
    res.flags[k] = v;
    res.flagList.push([k, v]);
  };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i] as string;
    if (t === '--') {
      res.rest = tokens.slice(i + 1);
      break;
    }
    if (t.startsWith('--') && t.length > 2) {
      const body = t.slice(2);
      const eq = body.indexOf('=');
      if (eq >= 0) setFlag(body.slice(0, eq), body.slice(eq + 1));
      else if (valueFlags.has(body) && i + 1 < tokens.length) setFlag(body, tokens[++i] as string);
      else setFlag(body, true);
      continue;
    }
    if (t.startsWith('-') && t.length > 1 && !/^-\d/.test(t)) {
      const body = t.slice(1);
      const eq = body.indexOf('=');
      if (eq > 0) {
        setFlag(body.slice(0, eq), body.slice(eq + 1));
      } else if (body.length === 1) {
        if (valueFlags.has(body) && i + 1 < tokens.length) setFlag(body, tokens[++i] as string);
        else setFlag(body, true);
      } else if (
        body
          .split('')
          .every((ch, idx) => BOOL_SHORT.has(ch) || (idx === body.length - 1 && valueFlags.has(ch)))
      ) {
        // Grouped booleans: -sI → -s -I. A trailing value flag takes the next token (-sm 5).
        const chars = body.split('');
        chars.forEach((ch, idx) => {
          const last = idx === chars.length - 1;
          if (last && valueFlags.has(ch) && !BOOL_SHORT.has(ch) && i + 1 < tokens.length)
            setFlag(ch, tokens[++i] as string);
          else setFlag(ch, true);
        });
      } else if (valueFlags.has(body[0] as string)) {
        // Attached value: -n5, -owide
        setFlag(body[0] as string, body.slice(1));
      } else {
        for (const ch of body) setFlag(ch, true);
      }
      continue;
    }
    res.positionals.push(t);
  }
  return res;
}

/** First defined value among flag aliases. */
export function flag(args: ParsedArgs, ...names: string[]): string | true | undefined {
  for (const n of names) if (args.flags[n] !== undefined) return args.flags[n];
  return undefined;
}

export function flagStr(args: ParsedArgs, ...names: string[]): string | undefined {
  const v = flag(args, ...names);
  return typeof v === 'string' ? v : undefined;
}

export function hasFlag(args: ParsedArgs, ...names: string[]): boolean {
  return flag(args, ...names) !== undefined;
}
