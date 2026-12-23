import test from 'node:test';
import assert from 'node:assert/strict';
import { createEntryExecutionGuard, recordSettledSetup, shouldBlockRepeatedSetup } from './entryExecutionGuard.js';
const setup = { symbol: '1HZ90V', market: 'Volatility 90 (1s) Index', tradeType: 'Digits', subTradeType: 'Over/Under', option: 'Over', duration: 1, timeframeUnit: 'Ticks' };
test('a losing setup is blocked until three new live ticks arrive', () => {
  const guard = createEntryExecutionGuard(); recordSettledSetup(guard, setup, 18, false);
  assert.equal(shouldBlockRepeatedSetup(guard, setup, 18), true);
  assert.equal(shouldBlockRepeatedSetup(guard, setup, 20), true);
  assert.equal(shouldBlockRepeatedSetup(guard, setup, 21), false);
});
test('a different market or direction remains independently eligible', () => {
  const guard = createEntryExecutionGuard(); recordSettledSetup(guard, setup, 18, false);
  assert.equal(shouldBlockRepeatedSetup(guard, { ...setup, symbol: '1HZ50V' }, 18), false);
  assert.equal(shouldBlockRepeatedSetup(guard, { ...setup, option: 'Under' }, 18), false);
});
test('a winning settlement clears a matching blocked setup', () => {
  const guard = createEntryExecutionGuard(); recordSettledSetup(guard, setup, 18, false);
  recordSettledSetup(guard, setup, 19, true);
  assert.equal(shouldBlockRepeatedSetup(guard, setup, 19), false);
});
