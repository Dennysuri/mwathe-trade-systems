import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProposal } from '../src/services/tradingCore.js';

const base = { symbol: 'R_100', predictedDigit: 4, duration: 5, timeframeUnit: 'Ticks', growthRate: 0.01, multiplier: 100 };

test('proposal builder routes every supported subtype and option to its Deriv contract', () => {
  const cases = [
    [{tradeType:'Digits',subTradeType:'Over/Under',option:'Over'}, 'DIGITOVER'],
    [{tradeType:'Digits',subTradeType:'Over/Under',option:'Under'}, 'DIGITUNDER'],
    [{tradeType:'Digits',subTradeType:'Matches/Differs',option:'Matches'}, 'DIGITMATCH'],
    [{tradeType:'Digits',subTradeType:'Matches/Differs',option:'Differs'}, 'DIGITDIFF'],
    [{tradeType:'Digits',subTradeType:'Even/Odd',option:'Even'}, 'DIGITEVEN'],
    [{tradeType:'Digits',subTradeType:'Even/Odd',option:'Odd'}, 'DIGITODD'],
    [{tradeType:'Ups & Downs',subTradeType:'Rise/Fall',option:'Rise'}, 'CALL'],
    [{tradeType:'Ups & Downs',subTradeType:'Rise/Fall',option:'Fall'}, 'PUT'],
    [{tradeType:'Ups & Downs',subTradeType:'Higher/Lower',option:'Higher',barrier:'+0.1'}, 'HIGHER'],
    [{tradeType:'Ups & Downs',subTradeType:'Higher/Lower',option:'Lower',barrier:'-0.1'}, 'LOWER'],
    [{tradeType:'Touch & No Touch',subTradeType:'Touch/No Touch',option:'Touch',barrier:'+0.1'}, 'ONETOUCH'],
    [{tradeType:'Touch & No Touch',subTradeType:'Touch/No Touch',option:'No Touch',barrier:'-0.1'}, 'NOTOUCH'],
    [{tradeType:'Multipliers',subTradeType:'Multipliers',option:'Up'}, 'MULTUP'],
    [{tradeType:'Multipliers',subTradeType:'Multipliers',option:'Down'}, 'MULTDOWN'],
    [{tradeType:'Accumulators',subTradeType:'',option:'Up'}, 'ACCU'],
    [{tradeType:'Vanillas',subTradeType:'Call/Put',option:'Call',expiryEpoch:Math.floor(Date.now()/1000)+3600}, 'VANILLALONGCALL'],
    [{tradeType:'Vanillas',subTradeType:'Call/Put',option:'Put',expiryEpoch:Math.floor(Date.now()/1000)+3600}, 'VANILLALONGPUT'],
    [{tradeType:'Turbos',subTradeType:'Turbos',option:'Up'}, 'TURBOSLONG'],
    [{tradeType:'Turbos',subTradeType:'Turbos',option:'Down'}, 'TURBOSSHORT']
  ];
  for (const [signal, contractType] of cases) {
    const proposal = buildProposal({...base,...signal}, 1, 'USD');
    assert.equal(proposal.contract_type, contractType, signal.tradeType + '/' + signal.subTradeType + '/' + signal.option);
  }
});

test('contract-specific duration fields are respected', () => {
  const accumulator = buildProposal({...base,tradeType:'Accumulators',subTradeType:'',option:'Up',duration:85},1,'USD');
  assert.equal(accumulator.duration,85); assert.equal(accumulator.duration_unit,'t');
  const vanilla = buildProposal({...base,tradeType:'Vanillas',subTradeType:'Call/Put',option:'Call',timeframeUnit:'Hours',duration:23,expiryEpoch:Math.floor(Date.now()/1000)+23*3600},1,'USD');
  assert.ok(vanilla.date_expiry > Math.floor(Date.now()/1000));
  const multiplier = buildProposal({...base,tradeType:'Multipliers',subTradeType:'Multipliers',option:'Up',takeProfit:2,contractStopLoss:1},1,'USD');
  assert.equal(multiplier.duration,undefined);
  assert.deepEqual(multiplier.limit_order,{take_profit:2,stop_loss:1});
});

test('Rise/Fall proposal preserves a selected 30-second duration exactly', () => {
  const proposal = buildProposal({
    ...base, tradeType: 'Ups & Downs', subTradeType: 'Rise/Fall',
    option: 'Fall', duration: 30, timeframeUnit: 'Seconds'
  }, 1, 'USD');
  assert.equal(proposal.contract_type, 'PUT');
  assert.equal(proposal.duration, 30);
  assert.equal(proposal.duration_unit, 's');
});
