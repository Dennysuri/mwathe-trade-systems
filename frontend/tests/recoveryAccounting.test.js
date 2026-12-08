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

test('configured 1.5x recovery progresses once per settled loss and resets only when deficit clears',()=>{
  let ledger=createRecoveryLedger(1);
  let currentStake=1;
  const rate=0.54;
  const settle=(profit)=>{
    ledger=recordRecoveryOutcome(ledger,{profit,baseStakeWinProfit:1*rate});
    const next=nextRecoveryStake(ledger,{baseStake:1,currentStake,martingaleFactor:1.5,netProfitPerUnit:rate});
    assert.equal(next.allowed,true);
    currentStake=next.stake;
    return currentStake;
  };
  assert.equal(settle(-1),1.5);
  assert.equal(settle(-1.5),2.25);
  assert.equal(settle(-2.25),3.38);
  assert.equal(settle(10),1);
  assert.equal(ledger.deficit,0);
});

test('recovery stake does not compound when the same settlement is merely repriced',()=>{
  let ledger=createRecoveryLedger(1);
  ledger=recordRecoveryOutcome(ledger,{profit:-1,baseStakeWinProfit:0.54});
  const first=nextRecoveryStake(ledger,{baseStake:1,currentStake:1,martingaleFactor:1.5,netProfitPerUnit:0.54});
  const repriced=nextRecoveryStake(ledger,{baseStake:1,currentStake:1,martingaleFactor:1.5,netProfitPerUnit:0.54});
  assert.equal(first.stake,1.5);
  assert.equal(repriced.stake,1.5);
});
