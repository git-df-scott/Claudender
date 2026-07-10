import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeSubject,
  plausibleCandidates,
  rankCandidates,
  subjectSimilarity,
  SUBJECT_SIMILARITY_EPSILON,
  SUBJECT_SIMILARITY_THRESHOLD,
} from '../src/matching.js';

describe('normalizeSubject', () => {
  it('lowercases, strips stopwords, and collapses whitespace', () => {
    assert.equal(normalizeSubject('The Trip to Japan'), 'japan');
    assert.equal(normalizeSubject('  Japan   trip  '), 'japan');
    assert.equal(normalizeSubject('japan trip 2026'), 'japan 2026');
  });

  it('strips punctuation', () => {
    assert.equal(normalizeSubject('Japan-trip (2026)!'), 'japan 2026');
  });
});

describe('subjectSimilarity', () => {
  it('scores phrasing variants of the same subject at/above the threshold', () => {
    assert.ok(subjectSimilarity('Japan trip', 'trip to Japan') >= SUBJECT_SIMILARITY_THRESHOLD);
    assert.ok(subjectSimilarity('Japan trip', 'japan trip 2026') >= SUBJECT_SIMILARITY_THRESHOLD);
    assert.equal(subjectSimilarity('Japan trip', 'Japan trip'), 1);
  });

  it('tolerates small typos via the Levenshtein signal', () => {
    assert.ok(subjectSimilarity('Japn trip', 'Japan trip') >= SUBJECT_SIMILARITY_THRESHOLD);
  });

  it('scores unrelated subjects below the threshold', () => {
    assert.ok(subjectSimilarity('Japan trip', 'Kyoto trip') < SUBJECT_SIMILARITY_THRESHOLD);
    assert.ok(subjectSimilarity('dentist appointment', 'tax deadline') < SUBJECT_SIMILARITY_THRESHOLD);
  });

  it('returns 0 when either side normalizes to nothing', () => {
    assert.equal(subjectSimilarity('the', 'Japan trip'), 0);
    assert.equal(subjectSimilarity('', ''), 0);
  });
});

describe('rankCandidates', () => {
  const subjects = ['trip to Japan', 'Kyoto trip', 'tax deadline', 'japan trip 2026'];

  it('keeps only candidates at/above the threshold, sorted best-first', () => {
    const ranked = rankCandidates('Japan trip', subjects, (s) => s);
    const kept = ranked.map((c) => c.item);
    assert.ok(kept.includes('trip to Japan'));
    assert.ok(kept.includes('japan trip 2026'));
    assert.ok(!kept.includes('Kyoto trip'));
    assert.ok(!kept.includes('tax deadline'));
    for (let i = 1; i < ranked.length; i++) {
      assert.ok(ranked[i - 1]!.score >= ranked[i]!.score);
    }
  });

  it('returns empty when nothing clears the threshold', () => {
    assert.deepEqual(rankCandidates('mortgage payment', subjects, (s) => s), []);
  });
});

describe('plausibleCandidates (multi-candidate ambiguity)', () => {
  it('surfaces ALL candidates within epsilon of the top score, never silently picking one', () => {
    // Three active facts all plausibly matching a new "Japan trip" fact.
    const ranked = [
      { item: 'Japan trip', score: 0.95 },
      { item: 'trip to Kyoto and Tokyo', score: 0.93 },
      { item: 'Tokyo/Kobe trip', score: 0.91 },
    ];
    const plausible = plausibleCandidates(ranked);
    assert.equal(plausible.length, 3);
  });

  it('returns only the top candidate when the runner-up is outside epsilon', () => {
    const ranked = [
      { item: 'Japan trip', score: 0.98 },
      { item: 'Japan tax deadline', score: 0.72 },
    ];
    const plausible = plausibleCandidates(ranked);
    assert.equal(plausible.length, 1);
    assert.equal(plausible[0]!.item, 'Japan trip');
  });

  it('boundary: a runner-up exactly epsilon below the top is still plausible', () => {
    const ranked = [
      { item: 'a', score: 0.9 },
      { item: 'b', score: 0.9 - SUBJECT_SIMILARITY_EPSILON },
    ];
    assert.equal(plausibleCandidates(ranked).length, 2);
  });

  it('returns empty for an empty ranking', () => {
    assert.deepEqual(plausibleCandidates([]), []);
  });
});
