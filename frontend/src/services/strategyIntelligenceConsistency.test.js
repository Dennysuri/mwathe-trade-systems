import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateStrategyEnsemble } from './strategyIntelligence.js';

const makeWindow = (over, under) => Array.from({ length: over + under }, (_, index) =>
  index % 10 < over ? 4 + (index % 6) : index % 4
);

test('digit candidate requires support above baseline in both rolling windows', async () => {
  const prices = [
    ...makeWindow(7, 3),
    ...makeWindow(7, 3),
    ...makeWindow(7, 3),
    ...makeWindow(7, 3)
  ];
  const report = await evaluateStrategyEnsemble(prices, {
    tradeType: 'Digits', subTradeType: 'Over/Under', option: 'Over', predictedDigit: 3
  });
  assert.equal(report.candidate?.option, 'Over');
  assert.equal(report.candidate?.consistentAcrossWindows, true);
});

test('strong full-sample digit frequency is not enough when the latest window contradicts it', async () => {
  const prices = [
    ...makeWindow(8, 2),
    ...makeWindow(8, 2),
    ...makeWindow(8, 2),
    ...makeWindow(5, 5)
  ];
  const report = await evaluateStrategyEnsemble(prices, {
    tradeType: 'Digits', subTradeType: 'Over/Under', option: 'Over', predictedDigit: 3
  });
  assert.equal(report.candidate, null);
  assert.equal(report.watchCandidate?.consistentAcrossWindows, false);
});
