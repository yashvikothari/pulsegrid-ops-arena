/** Deterministic, non-cryptographic hashing for synthetic IDs (git SHAs, ReplicaSet hashes). */

export function fnv1a(input: string, seed = 0x811c9dc5): number {
  let h = seed >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** 7-char lowercase hex, like a short git SHA. */
export function shortSha(input: string): string {
  const a = fnv1a(input).toString(16).padStart(8, '0');
  const b = fnv1a(input, 0x9e3779b9).toString(16).padStart(8, '0');
  return (a + b).slice(0, 7);
}

/** Alphabet Kubernetes uses for generated name suffixes (no vowels, no ambiguous chars). */
export const KUBE_ALPHABET = 'bcdfghjklmnpqrstvwxz2456789';

export function kubeHash(input: string, length = 10): string {
  let out = '';
  let h = fnv1a(input);
  let salt = 0;
  while (out.length < length) {
    out += KUBE_ALPHABET[h % KUBE_ALPHABET.length];
    h = Math.floor(h / KUBE_ALPHABET.length);
    if (h < KUBE_ALPHABET.length) h = fnv1a(`${input}:${++salt}`);
  }
  return out;
}
