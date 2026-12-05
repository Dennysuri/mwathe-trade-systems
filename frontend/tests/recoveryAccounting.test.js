import test from 'node:test';
import assert from 'node:assert/strict';
import { createRecoveryLedger, recordRecoveryOutcome, nextRecoveryStake } from '../src/services/recoveryAccounting.js';

test('configured martingale controls stake size instead of jumping to clear the full theoretical deficit', () => {
  let ledger = createRecoveryLedger(1);
  ledger = recordRecoveryOutcome(ledger, { profit: -1, baseStakeWinProfit: 0.54 });
  const next = nextRecoveryStake(ledger, { baseStake: 1, currentStake: 1, martingaleFactor: 1.5, netProfitPerUnit: 0.54 });
  assert.equal(ledger.deficit, 1.54);
  assert.equal(next.requiredStake, 2.85);
  assert.equal(next.stake, 1.5);
});

test('partial wins retain the recovery stake while reducing the cumulative deficit', () => {
  let ledger = createRecoveryLedger(1);
  ledger = recordRecoveryOutcome(ledger, { profit: -1, baseStakeWinProfit: 0.54 });
  ledger = recordRecoveryOutcome(ledger, { profit: 0.81, baseStakeWinProfit: 0.54 });
  const next = nextRecoveryStake(ledger, { baseStake: 1, currentStake: 1.5, martingaleFactor: 1.5, netProfitPerUnit: 0.54 });
  assert.equal(ledger.deficit, 1.27);
  assert.equal(next.stake, 1.5);
});

test('another loss compounds from the current stake using the configured factor', () => {
  let ledger = createRecoveryLedger(1);
  ledger = recordRecoveryOutcome(ledger, { profit: -1, baseStakeWinProfit: 0.54 });
  ledger = recordRecoveryOutcome(ledger, { profit: 0.81, baseStakeWinProfit: 0.54 });
  ledger = recordRecoveryOutcome(ledger, { profit: -1.5, baseStakeWinProfit: 0.54 });
  const next = nextRecoveryStake(ledger, { baseStake: 1, currentStake: 1.5, martingaleFactor: 1.5, netProfitPerUnit: 0.54 });
  assert.equal(next.stake, 2.25);
});

test('base stake is restored when the cumulative ideal-profit deficit is cleared', () => {
  let ledger = createRecoveryLedger(1);
  ledger = recordRecoveryOutcome(ledger, { profit: -1, baseStakeWinProfit: 0.54 });
  ledger = recordRecoveryOutcome(ledger, { profit: 2.1, baseStakeWinProfit: 0.54 });
  const next = nextRecoveryStake(ledger, { baseStake: 1, currentStake: 2.25, martingaleFactor: 1.5, netProfitPerUnit: 0.54 });
  assert.equal(ledger.deficit, 0);
  assert.equal(next.recovered, true);
  assert.equal(next.stake, 1);
});
