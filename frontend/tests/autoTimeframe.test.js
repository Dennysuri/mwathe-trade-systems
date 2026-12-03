import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveAutoContractTiming } from '../src/services/autoTimeframe.js';

test('tick-native AutoD contract families use a one-tick horizon', () => {
  for (const tradeType of ['Digits','Ups & Downs','Touch & No Touch','Turbos']) {
    const timing=resolveAutoContractTiming({tradeType,prices:[100,100.1,99.9]});
    assert.equal(timing.timeframeUnit,'Ticks',tradeType);
    assert.equal(timing.duration,1,tradeType);
    assert.equal(timing.timeframeMode,'Auto');
  }
});

test('Multipliers retain their broker-native no-expiry behavior', () => {
  assert.deepEqual(resolveAutoContractTiming({tradeType:'Multipliers'}), {
    timeframeMode:'Auto',timeframeUnit:'Auto',duration:null,expiryEpoch:null
  });
});

test('Accumulators retain their broker minimum of 10 ticks', () => {
  const timing=resolveAutoContractTiming({tradeType:'Accumulators'});
  assert.equal(timing.timeframeUnit,'Ticks');
  assert.equal(timing.duration,10);
});

test('Vanillas retain their shortest timestamp-based expiry instead of an invalid tick duration', () => {
  const timing=resolveAutoContractTiming({tradeType:'Vanillas'});
  assert.equal(timing.timeframeUnit,'Minutes');
  assert.equal(timing.duration,1);
  assert.ok(timing.expiryEpoch > Math.floor(Date.now()/1000));
});
