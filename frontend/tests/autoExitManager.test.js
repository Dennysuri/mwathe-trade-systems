import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateAutoExit } from '../src/services/autoExitManager.js';

test('holds open contracts while session P/L remains inside configured limits', () => {
  assert.equal(evaluateAutoExit({contract:{contract_id:1,profit:2,is_valid_to_sell:1},sessionPL:0,targetProfit:10,stopLoss:5}).action,'hold');
});

test('sells only when configured session target is reached and Deriv says sellable', () => {
  const result=evaluateAutoExit({contract:{contract_id:42,profit:6,is_valid_to_sell:1},sessionPL:5,targetProfit:10,stopLoss:5});
  assert.equal(result.action,'sell');
  assert.deepEqual(result.request,{sell:42,price:0});
  assert.equal(result.reason,'target');
});

test('does not attempt an early sell when the contract is not sellable', () => {
  const result=evaluateAutoExit({contract:{contract_id:42,profit:6,is_valid_to_sell:0},sessionPL:5,targetProfit:10,stopLoss:5});
  assert.equal(result.action,'settle');
  assert.equal(result.reason,'target-reached-contract-not-sellable');
});

test('uses the configured session stop loss rather than a hard-coded threshold', () => {
  const result=evaluateAutoExit({contract:{contract_id:42,profit:-4,is_valid_to_sell:true},sessionPL:-7,targetProfit:10,stopLoss:10});
  assert.equal(result.action,'sell');
  assert.equal(result.reason,'stop-loss');
});

test('ignores already settled contracts', () => {
  assert.equal(evaluateAutoExit({contract:{contract_id:42,profit:5,is_sold:1,is_valid_to_sell:1},sessionPL:0,targetProfit:1,stopLoss:5}).action,'settled');
});
