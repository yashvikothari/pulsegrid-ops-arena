/** Shell-like tokenizer: single and double quotes, backslash escapes, and `--`. */
export type TokenizeResult =
  { ok: true; tokens: string[] } | { ok: false; error: string; tokens: string[] };

export function tokenize(line: string): TokenizeResult {
  const tokens: string[] = [];
  let cur = '';
  let inToken = false;
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i] as string;
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else if (ch === '\\' && quote === '"' && (line[i + 1] === '"' || line[i + 1] === '\\')) {
        cur += line[++i];
      } else {
        cur += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      inToken = true;
    } else if (ch === '\\' && i + 1 < line.length) {
      cur += line[++i];
      inToken = true;
    } else if (/\s/.test(ch)) {
      if (inToken) tokens.push(cur);
      cur = '';
      inToken = false;
    } else {
      cur += ch;
      inToken = true;
    }
  }
  if (inToken) tokens.push(cur);
  if (quote)
    return {
      ok: false,
      error: `unterminated ${quote === '"' ? 'double' : 'single'} quote`,
      tokens,
    };
  return { ok: true, tokens };
}
