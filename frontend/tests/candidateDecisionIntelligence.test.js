import test from 'node:test';
import assert from 'node:assert/strict';
import { assessCandidateConfidence, rankValidatedCandidates } from '../src/services/candidateDecisionIntelligence.js';

test('Thamira validation outranks raw setup score when the lower-scoring candidate is better validated', () => {
  const make = (score, edge, sampleSize, stabilityDrift, winRate) => {
    const candidate = { score, evidence: { conservativeEdge: edge, sampleSize, stabilityDrift } };
    const report = { ready: true, candidate, sampleSize, historicalPerformance: { trades: 40, winRate } };
    return { score, edge, thamira: assessCandidateConfidence({ candidate, report, marketProfile: { fresh: true } }) };
  };
  const highestRawScore = make(95, 0.025, 220, 0.12, 0.55);
  const betterValidated = make(87, 0.085, 420, 0.015, 0.78);
  const ranked = rankValidatedCandidates([highestRawScore, betterValidated]);
  assert.equal(ranked[0], betterValidated);
  assert.ok(betterValidated.thamira.confidenceIndex > highestRawScore.thamira.confidenceIndex);
  assert.match(betterValidated.thamira.reason, /not a win probability/i);
});

test('Thamira does not qualify a stale or unsupported candidate', () => {
  const candidate = { score: 90, evidence: { conservativeEdge: 0.1, sampleSize: 300 } };
  const report = { ready: true, candidate, sampleSize: 300 };
  const result = assessCandidateConfidence({ candidate, report, marketProfile: { fresh: false } });
  assert.equal(result.qualified, false);
  assert.equal(result.confidenceIndex, 0);
});
