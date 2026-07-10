/**
 * Pure fuzzy-subject-matching logic for dedup/conflict detection.
 *
 * Deliberately rule-based (normalization + Levenshtein + token overlap), not
 * embeddings or an LLM judgment at write time: deterministic, dependency-free,
 * and fully unit-testable — appropriate for a local single-user tool.
 */

/**
 * Minimum similarity for an existing active fact to count as a dedup/conflict
 * candidate. Untested against real phrasing variance — expect to retune after
 * real usage, which is why it is a named constant and not a magic number.
 */
export const SUBJECT_SIMILARITY_THRESHOLD = 0.7;

/**
 * When several candidates score within this of the top score, the match is
 * ambiguous and all of them are surfaced rather than silently picking one.
 */
export const SUBJECT_SIMILARITY_EPSILON = 0.05;

const STOPWORDS = new Set(['a', 'the', 'to', 'trip', 'of']);

/** Lowercase, strip punctuation and common stopwords, collapse whitespace. */
export function normalizeSubject(subject: string): string {
  return subject
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 0 && !STOPWORDS.has(token))
    .join(' ');
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const curr = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1]! + 1, prev[j]! + 1, prev[j - 1]! + cost);
    }
    prev = curr;
  }
  return prev[b.length]!;
}

/**
 * Similarity in [0,1] between two subjects after normalization. The score is
 * the better of two signals: a Levenshtein ratio (catches typos and small
 * edits) and a shared-token containment ratio (catches reorderings and
 * additive qualifiers like "japan trip 2026" vs "Japan trip", which pure
 * edit distance under-scores).
 */
export function subjectSimilarity(a: string, b: string): number {
  const na = normalizeSubject(a);
  const nb = normalizeSubject(b);
  if (na === nb) return na.length > 0 ? 1 : 0;
  if (na.length === 0 || nb.length === 0) return 0;

  const levRatio = 1 - levenshtein(na, nb) / Math.max(na.length, nb.length);

  const tokensA = new Set(na.split(' '));
  const tokensB = new Set(nb.split(' '));
  let shared = 0;
  for (const t of tokensA) if (tokensB.has(t)) shared++;
  const containment = shared / Math.min(tokensA.size, tokensB.size);

  return Math.max(levRatio, containment);
}

export interface ScoredCandidate<T> {
  item: T;
  score: number;
}

/** Score items against a subject; keep those at/above the threshold, sorted best-first. */
export function rankCandidates<T>(subject: string, items: T[], subjectOf: (item: T) => string): ScoredCandidate<T>[] {
  return items
    .map((item) => ({ item, score: subjectSimilarity(subject, subjectOf(item)) }))
    .filter((c) => c.score >= SUBJECT_SIMILARITY_THRESHOLD)
    .sort((x, y) => y.score - x.score);
}

/**
 * The plausible set: the top candidate plus every other candidate within
 * EPSILON of its score. Length > 1 means the match is ambiguous and callers
 * must surface all of them instead of silently choosing the top one.
 */
export function plausibleCandidates<T>(ranked: ScoredCandidate<T>[]): ScoredCandidate<T>[] {
  const top = ranked[0];
  if (!top) return [];
  // 1e-9 guards the inclusive boundary against float error (0.9 - 0.85 > 0.05).
  return ranked.filter((c) => top.score - c.score <= SUBJECT_SIMILARITY_EPSILON + 1e-9);
}
