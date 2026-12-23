import test from 'node:test';
import assert from 'node:assert/strict';
import { createEntryExecutionGuard, recordSettledSetup, shouldBlockRepeatedSetup, selectNextEligibleCandidate, candidateExecutionKey } from './entryExecutionGuard.js';
const setup = { symbol: '1HZ90V', market: 'Volatility 90 (1s) Index', tradeType: 'Digits', subTradeType: 'Over/Under', option: 'Over', duration: 1, timeframeUnit: 'Ticks' };
test('an unchanged losing setup remains blocked regardless of elapsed live ticks', () => {
  const guard = createEntryExecutionGuard(); recordSettledSetup(guard, setup, 18, false);
  assert.equal(shouldBlockRepeatedSetup(guard, setup, 18), true);
  assert.equal(shouldBlockRepeatedSetup(guard, setup, 21), true);
  assert.equal(shouldBlockRepeatedSetup(guard, setup, 1000), true);
});
test('a different market or direction remains independently eligible', () => {
  const guard = createEntryExecutionGuard(); recordSettledSetup(guard, setup, 18, false);
  assert.equal(shouldBlockRepeatedSetup(guard, { ...setup, symbol: '1HZ50V' }, 18), false);
  assert.equal(shouldBlockRepeatedSetup(guard, { ...setup, option: 'Under' }, 18), false);
  assert.equal(shouldBlockRepeatedSetup(guard, { ...setup, barrier: '4.5' }, 18), false);
});
test('a winning settlement clears a matching blocked setup', () => {
  const guard = createEntryExecutionGuard(); recordSettledSetup(guard, setup, 18, false);
  recordSettledSetup(guard, setup, 19, true);
  assert.equal(shouldBlockRepeatedSetup(guard, setup, 19), false);
});

const candidate = (symbol, option = 'Over') => ({
  symbol,
  signal: { symbol, tradeType: 'Digits', subTradeType: 'Over/Under', option, barrier: 3, duration: 1, timeframeUnit: 'Ticks', createdAt: 101 }
});
test('skips the exact losing setup and selects the next ranked market', () => {
  const guard = createEntryExecutionGuard();
  const losing = candidate('1HZ25V');
  recordSettledSetup(guard, losing.signal, 10, false);
  const next = candidate('1HZ50V');
  assert.equal(selectNextEligibleCandidate([losing, next], guard), next);
});
test('returns no candidate when every candidate is the blocked losing setup', () => {
  const guard = createEntryExecutionGuard();
  const losing = candidate('1HZ25V');
  recordSettledSetup(guard, losing.signal, 10, false);
  assert.equal(selectNextEligibleCandidate([losing], guard), null);
});
test('post-loss selection requires a fresh tick on the selected candidate market', () => {
  const guard = createEntryExecutionGuard();
  const losing = candidate('1HZ25V');
  recordSettledSetup(guard, losing.signal, 10, false);
  const next = candidate('1HZ50V');
  const options = { postLossAt: 100, researchUpdatedAt: 101, lastLiveAtBySymbol: { '1HZ50V': 99 }, liveTickCountBySymbol: { '1HZ50V': 2 }, postLossTickCountsBySymbol: { '1HZ50V': 0 } };
  assert.equal(selectNextEligibleCandidate([losing, next], guard, options), null);
  assert.equal(selectNextEligibleCandidate([losing, next], guard, {
    ...options, lastLiveAtBySymbol: { '1HZ50V': 102 }
  }), next);
});
test('post-loss selection waits for a newer full research pass', () => {
  const guard = createEntryExecutionGuard();
  const next = candidate('1HZ50V');
  assert.equal(selectNextEligibleCandidate([next], guard, {
    postLossAt: 100, researchUpdatedAt: 100, lastLiveAtBySymbol: { '1HZ50V': 102 }
  }), null);
});


test('post-loss recovery requires two fresh ticks on the candidate market', () => {
  const next = candidate('1HZ50V');
  const base = {
    postLossAt: 100, researchUpdatedAt: 101,
    lastLiveAtBySymbol: { '1HZ50V': 102 },
    postLossTickCountsBySymbol: { '1HZ50V': 20 },
    minimumPostLossTicks: 2
  };
  assert.equal(selectNextEligibleCandidate([next], createEntryExecutionGuard(), {
    ...base, liveTickCountBySymbol: { '1HZ50V': 21 }
  }), null);
  assert.equal(selectNextEligibleCandidate([next], createEntryExecutionGuard(), {
    ...base, liveTickCountBySymbol: { '1HZ50V': 22 }
  }), next);
});

test('post-loss recovery rejects a signal created before the loss', () => {
  const stale = candidate('1HZ50V');
  stale.signal.createdAt = 99;
  assert.equal(selectNextEligibleCandidate([stale], createEntryExecutionGuard(), {
    postLossAt: 100, researchUpdatedAt: 101,
    lastLiveAtBySymbol: { '1HZ50V': 102 },
    liveTickCountBySymbol: { '1HZ50V': 22 },
    postLossTickCountsBySymbol: { '1HZ50V': 20 }
  }), null);
});

test('candidate execution key includes contract fields nested inside signal', () => {
  const first = candidate('1HZ25V', 'Over');
  const second = candidate('1HZ25V', 'Under');
  assert.notEqual(candidateExecutionKey(first), candidateExecutionKey(second));
});

test('candidate execution key distinguishes market and contract setup for same-scan retries', () => {
  const first = candidate('1HZ25V', 'Over');
  const second = candidate('1HZ50V', 'Over');
  const excluded = new Set([candidateExecutionKey(first)]);
  assert.equal(selectNextEligibleCandidate([first, second], createEntryExecutionGuard(), { excludedCandidateKeys: excluded }), second);
});
