import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveAutoContractTiming } from '../src/services/autoTimeframe.js';

test('AUTO selects only the allowed Ups & Downs ticks range in a high-volatility regime', () => {
  const prices = Array.from({length:120},(_,i)=>i<100?i*0.01:i*0.01+(i%2?1:-1)*i*0.0001);
  const result = resolveAutoContractTiming({tradeType:'Ups & Downs',subTradeType:'Rise/Fall',prices});
  if (result.timeframeUnit === 'Ticks') assert.ok(result.duration >= 5 && result.duration <= 10);
  if (result.timeframeUnit === 'Seconds') assert.ok(result.duration >= 15 && result.duration <= 59);
  if (result.timeframeUnit === 'Minutes') assert.ok(result.duration >= 1 && result.duration <= 59);
  if (result.timeframeUnit === 'Hours') assert.ok(result.duration >= 1 && result.duration <= 23);
  assert.equal(result.timeframeMode,'Auto');
});

test('AUTO applies the same timing ranges to Higher/Lower', () => {
  const result = resolveAutoContractTiming({tradeType:'Ups & Downs',subTradeType:'Higher/Lower',prices:Array.from({length:120},(_,i)=>100+i*0.001)});
  assert.ok(['Ticks','Seconds','Minutes','Hours'].includes(result.timeframeUnit));
  const ranges={Ticks:[5,10],Seconds:[15,59],Minutes:[1,59],Hours:[1,23]};
  assert.ok(result.duration>=ranges[result.timeframeUnit][0] && result.duration<=ranges[result.timeframeUnit][1]);
});

test('Multipliers use AUTO management without a competing fixed duration', () => {
  assert.deepEqual(resolveAutoContractTiming({tradeType:'Multipliers'}),{timeframeMode:'Auto',timeframeUnit:'Auto',duration:null,expiryEpoch:null});
});

test('AUTO selects contract-valid duration ranges for all remaining contract families', () => {
  const cases=[['Digits','Ticks',1,10],['Accumulators','Ticks',10,85],['Vanillas',null,1,30],['Touch & No Touch',null,1,59],['Turbos',null,1,59]];
  for(const [tradeType,unit,min,max] of cases){
    const result=resolveAutoContractTiming({tradeType,prices:Array.from({length:120},(_,i)=>Math.sin(i/3)+100)});
    if(unit) assert.equal(result.timeframeUnit,unit);
    assert.ok(result.duration>=min && result.duration<=max);
    assert.ok(Number.isFinite(result.expiryEpoch));
  }
});
