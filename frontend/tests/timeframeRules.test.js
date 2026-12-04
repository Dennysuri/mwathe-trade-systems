import test from 'node:test';
import assert from 'node:assert/strict';
import { TIMEFRAME_RULES, getTimeframeRule, normalizeTimeframe, isValidTimeframe } from '../src/services/timeframeRules.js';

test('timeframe rules expose the agreed unit ranges for every trade family', () => {
  assert.deepEqual(TIMEFRAME_RULES.Digits.ranges.Ticks, [1,10]);
  assert.deepEqual(TIMEFRAME_RULES['Ups & Downs'].ranges, {Ticks:[5,10],Seconds:[15,59],Minutes:[1,59],Hours:[1,23]});
  assert.deepEqual(getTimeframeRule('Ups & Downs','Rise/Fall').ranges.Ticks, [1,10]);
  assert.deepEqual(getTimeframeRule('Ups & Downs','Higher/Lower').ranges.Ticks, [5,10]);
  assert.deepEqual(TIMEFRAME_RULES['Touch & No Touch'].ranges, {Ticks:[5,10],Minutes:[2,59],Hours:[1,23]});
  assert.deepEqual(TIMEFRAME_RULES.Multipliers.units, ['Auto']);
  assert.deepEqual(TIMEFRAME_RULES.Accumulators.ranges.Ticks, [1,85]);
  assert.deepEqual(TIMEFRAME_RULES.Vanillas.ranges, {Minutes:[1,59],Hours:[1,23]});
  assert.deepEqual(TIMEFRAME_RULES.Turbos.ranges, {Ticks:[5,10],Seconds:[15,59],Minutes:[1,59],Hours:[1,23]});
});

test('normalization clamps values to selected contract timeframe bounds', () => {
  assert.deepEqual(normalizeTimeframe('Ups & Downs','Ticks',1,'Rise/Fall').duration,1);
  assert.deepEqual(normalizeTimeframe('Ups & Downs','Ticks',1,'Higher/Lower').duration,5);
  assert.deepEqual(normalizeTimeframe('Vanillas','Minutes',80), {timeframeUnit:'Minutes',duration:59,minDuration:1,maxDuration:59,autoExit:false});
  assert.equal(normalizeTimeframe('Touch & No Touch','Minutes',1).duration,2);
  assert.equal(normalizeTimeframe('Accumulators','Ticks',90).duration,85);
  assert.equal(isValidTimeframe('Ups & Downs','Seconds',59),true);
  assert.equal(isValidTimeframe('Ups & Downs','Seconds',60),false);
});
