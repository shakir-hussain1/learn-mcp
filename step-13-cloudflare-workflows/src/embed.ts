// Embeddings helper for @cf/baai/bge-m3 (1,024 dimensions).
// Uses Cloudflare Workers AI binding in production, and a deterministic
// local embedder when EMBED_MODE="test" so unit tests & CI need no network.

export const EMBED_MODEL = "@cf/baai/bge-m3";
export const EMBED_DIMENSIONS = 1024;
export const DEFAULT_SIMILARITY_THRESHOLD = 0.45;

export interface AiBinding {
  run(model: string, input: { text: string[] }): Promise<unknown>;
}

const STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "can", "do", "for", "from",
  "give", "have", "how", "i", "in", "is", "it", "me", "my", "of", "on", "or",
  "our", "rule", "s", "should", "the", "to", "what", "when", "with", "you",
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9%]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w));
}

function hashToken(token: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < token.length; i++) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

// Deterministic, zero-network 1,024-dim unit-normalized bag-of-tokens embedding
// for unit tests and offline CI retrieval evaluation.
export function deterministicEmbed(text: string): number[] {
  const vec = new Array<number>(EMBED_DIMENSIONS).fill(0);
  const tokens = tokenize(text);
  if (tokens.length === 0) {
    vec[0] = 1;
    return vec;
  }

  for (const token of tokens) {
    const h1 = hashToken(token, 2166136261) % EMBED_DIMENSIONS;
    const h2 = hashToken(token, 16777619) % EMBED_DIMENSIONS;
    const sign = (hashToken(token, 37) & 1) === 0 ? 1 : -1;
    vec[h1] += 1;
    vec[h2] += 0.5 * sign;
  }

  let norm = 0;
  for (let i = 0; i < EMBED_DIMENSIONS; i++) norm += vec[i] * vec[i];
  const inv = norm > 0 ? 1 / Math.sqrt(norm) : 1;
  for (let i = 0; i < EMBED_DIMENSIONS; i++) vec[i] = vec[i] * inv;
  return vec;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) {
    throw new Error(`Vector dimension mismatch: ${a.length} vs ${b.length}`);
  }
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 0 ? dot / denom : 0;
}

export function assertValidVector(vec: unknown, label: string): number[] {
  if (!Array.isArray(vec) || vec.length !== EMBED_DIMENSIONS) {
    const len = Array.isArray(vec) ? vec.length : typeof vec;
    throw new Error(
      `Invalid embedding for ${label}: expected ${EMBED_DIMENSIONS} numbers, got ${len}.`,
    );
  }
  for (let i = 0; i < vec.length; i++) {
    if (typeof vec[i] !== "number" || !Number.isFinite(vec[i])) {
      throw new Error(`Invalid embedding value at index ${i} for ${label}.`);
    }
  }
  return vec as number[];
}

export function formatPgVector(vec: number[]): string {
  assertValidVector(vec, "pgvector literal");
  return `[${vec.join(",")}]`;
}

export async function embedTexts(
  texts: string[],
  options: { ai?: AiBinding; embedMode?: string },
): Promise<number[][]> {
  if (texts.length === 0) return [];

  if (options.embedMode === "test" || !options.ai) {
    return texts.map((t) => assertValidVector(deterministicEmbed(t), "test"));
  }

  const raw = (await options.ai.run(EMBED_MODEL, { text: texts })) as {
    data?: unknown[];
  };
  if (!raw || !Array.isArray(raw.data) || raw.data.length !== texts.length) {
    throw new Error(
      `Workers AI ${EMBED_MODEL} returned an unexpected payload for ${texts.length} input(s).`,
    );
  }

  return raw.data.map((vec, i) => assertValidVector(vec, `input[${i}]`));
}

// Splits a policy document into one passage per rule (line), preserving 1-based line numbers.
export function splitIntoPassages(
  content: string,
): Array<{ line: number; content: string }> {
  const lines = content.split(/\r?\n/);
  const passages: Array<{ line: number; content: string }> = [];
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i].trim();
    if (!text) continue;
    passages.push({ line: i + 1, content: text });
  }
  return passages;
}
