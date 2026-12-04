import test from 'node:test';
import assert from 'node:assert/strict';
import { getForwardContractCalibration, recordContractOutcome } from '../src/services/contractOutcomeIntelligence.js';

function resetStorage() {
  const values = new Map();
  globalThis.window = {};
  globalThis.localStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key)
  };
}
const signal = {
  symbol: 'R_100', tradeType: 'Ups & Downs', subTradeType: 'Rise/Fall',
  option: 'Rise', duration: 1, timeframeUnit: 'Ticks', currency: 'USD'
};
const quote = { ask_price: 1, payout: 2, currency: 'USD', date_start: 1000 };

test('broker-settled demo outcomes calibrate a non-Digits profile for real-account gating', () => {
  resetStorage();
  for (let i = 0; i < 200; i++) {
    recordContractOutcome(signal, {
      profit: 1, stake: 1, contractId: `rise-${i}`, accountType: 'demo', quote
    });
  }
  const result = getForwardContractCalibration(signal, 'USD');
  assert.equal(result.trades, 200);
  assert.equal(result.wins, 200);
  assert.equal(result.recentTrades, 50);
  assert.equal(result.recentWinRate, 1);
  assert.equal(result.calibrated, true);
});

test('real-account settlements cannot contaminate demo forward calibration', () => {
  resetStorage();
  for (let i = 0; i < 220; i++) {
    recordContractOutcome(signal, {
      profit: 1, stake: 1, contractId: `real-${i}`, accountType: 'real', quote
    });
  }
  assert.equal(getForwardContractCalibration(signal, 'USD').trades, 0);
  assert.equal(getForwardContractCalibration(signal, 'USD').calibrated, false);
});

test('calibration is isolated by exact contract profile and currency', () => {
  resetStorage();
  for (let i = 0; i < 200; i++) {
    recordContractOutcome(signal, {
      profit: 1, stake: 1, contractId: `profile-${i}`, accountType: 'demo', quote
    });
  }
  assert.equal(getForwardContractCalibration({ ...signal, option: 'Fall' }, 'USD').trades, 0);
  const otherMarket = getForwardContractCalibration({ ...signal, symbol: 'R_10' }, 'USD');
  assert.equal(otherMarket.trades, 0, 'forward evidence must remain isolated to the exact volatility market');
  assert.notEqual(otherMarket.key, getForwardContractCalibration(signal, 'USD').key);
  assert.equal(getForwardContractCalibration(signal, 'EUR').trades, 0);
});

test('digit calibration target adapts to the exact barrier baseline', () => {
  resetStorage();
  const over8={symbol:'R_100',tradeType:'Digits',subTradeType:'Over/Under',option:'Over',
    predictedDigit:8,barrier:'8',duration:1,timeframeUnit:'Ticks'};
  for(let i=0;i<200;i++){
    recordContractOutcome(over8,{profit:i%4===0?9:-1,stake:1,contractId:`over8-${i}`,
      accountType:'demo',quote:{ask_price:1,payout:10,currency:'USD'}});
  }
  const result=getForwardContractCalibration(over8,'USD');
  assert.equal(result.theoreticalBaseline,0.1);
  assert.equal(result.targetWinRate,0.9);
  assert.equal(result.calibrated,false, 'A 25% observed win rate must not pass the 90% minimum.');
});

test('current proposal break-even is included in the calibration gate', () => {
  resetStorage();
  const over8={symbol:'R_100',tradeType:'Digits',subTradeType:'Over/Under',option:'Over',
    predictedDigit:8,barrier:'8',duration:1,timeframeUnit:'Ticks'};
  for(let i=0;i<200;i++){
    recordContractOutcome(over8,{profit:1,stake:1,contractId:`quote-${i}`,
      accountType:'demo',quote:{ask_price:1,payout:10,currency:'USD'}});
  }
  const goodQuote=getForwardContractCalibration(over8,'USD',{ask_price:1,payout:10});
  const poorQuote=getForwardContractCalibration(over8,'USD',{ask_price:1,payout:1.02});
  assert.equal(goodQuote.calibrated,true);
  assert.equal(poorQuote.calibrated,false);
  assert.ok(poorQuote.currentBreakEvenRate > 0.98);
});

test('invalid current quotes cannot inherit a previously calibrated profile', () => {
  resetStorage();
  for(let i=0;i<200;i++){
    recordContractOutcome(signal,{profit:1,stake:1,contractId:`invalid-quote-${i}`,
      accountType:'demo',quote});
  }
  const result=getForwardContractCalibration(signal,'USD',{ask_price:2,payout:1});
  assert.equal(result.currentQuoteValid,false);
  assert.equal(result.calibrated,false);
});

test('Digit calibration does not fragment when session target and stop balances change', () => {
  resetStorage();
  const first={symbol:'R_50',tradeType:'Digits',subTradeType:'Even/Odd',option:'Even',
    predictedDigit:2,duration:1,timeframeUnit:'Ticks',takeProfit:20,contractStopLoss:10};
  const second={...first,takeProfit:12,contractStopLoss:6};
  for(let i=0;i<200;i++){
    recordContractOutcome(first,{profit:1,stake:1,contractId:`session-${i}`,
      accountType:'demo',quote:{ask_price:1,payout:2,currency:'USD'}});
  }
  assert.equal(getForwardContractCalibration(second,'USD').trades,200);
});

test('a deteriorating latest 50 outcomes disables a previously strong profile', () => {
  resetStorage();
  for (let i = 0; i < 200; i++) {
    recordContractOutcome(signal, {
      profit: 1, stake: 1, contractId: `stable-${i}`, accountType: 'demo', quote
    });
  }
  assert.equal(getForwardContractCalibration(signal, 'USD').calibrated, true);
  for (let i = 0; i < 10; i++) {
    recordContractOutcome(signal, {
      profit: -1, stake: 1, contractId: `recent-loss-${i}`, accountType: 'demo', quote
    });
  }
  const result = getForwardContractCalibration(signal, 'USD');
  assert.equal(result.recentTrades, 50);
  assert.equal(result.recentWinRate, 0.8);
  assert.equal(result.calibrated, false);
});


test('volatility-scaled barriers share a normalized profile while fixed contract parameters remain isolated', () => {
  resetStorage();
  const touchA = {
    symbol:'R_100', tradeType:'Touch & No Touch', subTradeType:'Touch/No Touch',
    option:'Touch', duration:5, timeframeUnit:'Ticks',
    barrierMode:'volatility-multiple', barrierMultiple:3, barrier:'+0.0010'
  };
  const touchB = { ...touchA, barrier:'+0.0024' };
  const touchDifferentModel = { ...touchB, barrierMultiple:2 };
  assert.equal(getForwardContractCalibration(touchA, 'USD').key,
    getForwardContractCalibration(touchB, 'USD').key);
  assert.notEqual(getForwardContractCalibration(touchA, 'USD').key,
    getForwardContractCalibration(touchDifferentModel, 'USD').key);
  const multiplier = {
    symbol:'R_100', tradeType:'Multipliers', subTradeType:'Multipliers',
    option:'Up', duration:1, timeframeUnit:'Auto', multiplier:100
  };
  assert.notEqual(getForwardContractCalibration(multiplier, 'USD').key,
    getForwardContractCalibration({ ...multiplier, multiplier:200 }, 'USD').key);
});
