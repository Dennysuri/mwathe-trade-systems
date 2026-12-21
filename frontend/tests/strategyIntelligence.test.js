import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateStrategyEnsemble, evaluateExpectedValue, evaluateDigitHoldoutGate, validateEntryWindow } from '../src/services/strategyIntelligence.js';
import { boundedNextStake } from '../src/services/tradingCore.js';
import { contractProfile, getContractPerformance, getForwardContractCalibration } from '../src/services/contractOutcomeIntelligence.js';
import { getContractDifficulty } from '../src/services/adaptiveTradingIntelligence.js';
import { assessCandidateConfidence } from '../src/services/candidateDecisionIntelligence.js';
import { getMarketBehaviorProfile, recordMarketTick, resetMarketBehaviorProfiles, seedMarketHistory } from '../src/services/marketBehaviorIntelligence.js';

test('digit ensemble waits for sufficient observations', async () => {
  const result = await evaluateStrategyEnsemble(Array.from({length:120},(_,i)=>100.01+i/100), {tradeType:'Digits',subTradeType:'Matches/Differs',option:'Both',predictedDigit:3});
  assert.equal(result.ready,false);
  assert.equal(result.tradable,false);
});

test('digit ensemble runs independent research families in parallel and never calls them calibrated', async () => {
  const prices = Array.from({length:300},(_,i)=>100+(i%10)/100);
  const result = await evaluateStrategyEnsemble(prices,{tradeType:'Digits',subTradeType:'Even/Odd',option:'Both',predictedDigit:5});
  assert.equal(result.ready,true);
  assert.equal(result.tradable,false);
  assert.ok(result.strategies.length>=3);
  assert.ok(result.strategies.every(s=>s.calibrated===false));
});

test('price ensemble includes EMA alignment and confirmed chart-structure diagnostics', async () => {
  const prices = Array.from({ length: 300 }, (_, i) => 100 + i * 0.01 + Math.sin(i / 5) * 0.02);
  const report = await evaluateStrategyEnsemble(prices, {
    tradeType: 'Ups & Downs', subTradeType: 'Rise/Fall', option: 'Both'
  });
  const families = report.strategies.map(item => item.family);
  assert.ok(families.includes('ema-trend'));
  assert.ok(families.includes('breakout-confirmation'));
  assert.ok(families.includes('chart-pattern'));
  const ema = report.strategies.find(item => item.family === 'ema-trend');
  assert.ok(['up', 'down', 'mixed'].includes(ema.metrics.direction));
  assert.equal(report.tradable, false);
});

test('breakout confirmation compares the final two observations with a prior range that excludes both', async () => {
  const prices = Array.from({ length: 100 }, (_, i) => i < 98 ? 100 + Math.sin(i / 3) * 0.02 : 102 + (i - 98) * 0.02);
  const report = await evaluateStrategyEnsemble(prices, {
    tradeType: 'Ups & Downs', subTradeType: 'Rise/Fall', option: 'Both'
  });
  const breakout = report.strategies.find(item => item.family === 'breakout-confirmation');
  assert.equal(breakout.metrics.direction, 'up');
  assert.equal(breakout.metrics.confirmationCloses, 2);
});

test('digit ensemble includes price-structure context without replacing digit-specific outcome evidence', async () => {
  const prices = Array.from({ length: 300 }, (_, i) => 100 + (i % 10) / 100);
  const report = await evaluateStrategyEnsemble(prices, {
    tradeType: 'Digits', subTradeType: 'Even/Odd', option: 'Both', predictedDigit: 5
  });
  const families = report.strategies.map(item => item.family);
  assert.ok(families.includes('digit-distribution'));
  assert.ok(families.includes('ema-trend'));
  assert.ok(families.includes('chart-pattern'));
  assert.equal(report.candidate, null, 'Price context must not create a digit edge');
});

test('expected value uses payout-adjusted break-even and uncertainty', () => {
  const result=evaluateExpectedValue({winProbability:0.8,netProfitOnWin:0.2,lossOnLoss:1,uncertainty:0.1});
  assert.equal(result.positive,false);
  assert.ok(result.lowerBound < 0.8);
});

test('entry window rejects stale signals and accepts fresh tick contracts', () => {
  const stale=validateEntryWindow({createdAt:1000,option:'Over',timeframeUnit:'Ticks'}, {now:5000,maxSignalAgeMs:1000});
  assert.equal(stale.valid,false);
  const fresh=validateEntryWindow({createdAt:4900,option:'Over',timeframeUnit:'Ticks'}, {now:5000});
  assert.equal(fresh.valid,true);
});

test('one-tick entry is rejected if any newer market tick arrived after the signal', () => {
  const signal={createdAt:1000,sourceTickAt:1000,option:'Over',timeframeUnit:'Ticks'};
  const stale=validateEntryWindow(signal,{now:1100,latestTickAt:1101});
  const fresh=validateEntryWindow(signal,{now:1100,latestTickAt:1000});
  assert.equal(stale.valid,false);
  assert.match(stale.reason,/new tick/i);
  assert.equal(fresh.valid,true);
});

test('one-tick entry rejects a missing source tick timestamp', () => {
  const result=validateEntryWindow({createdAt:1000,sourceTickAt:1000,option:'Over',timeframeUnit:'Ticks'},
    {now:1100,latestTickAt:null});
  assert.equal(result.valid,false);
});

test('Thamira ranks a candidate without presenting its score as probability or authorizing a trade', async () => {
  const prices = Array.from({length:300},(_,i)=>100 + Math.sin(i/4)*0.03 + i*0.0008);
  const result = await evaluateStrategyEnsemble(prices,{tradeType:'Ups & Downs',subTradeType:'Rise/Fall',option:'Both'});
  assert.equal(result.tradable,false);
  assert.ok(['CANDIDATE','MONITOR'].includes(result.decision));
  if (result.candidate) {
    assert.ok(result.candidate.score >= 50);
    assert.ok(result.candidate.score <= 94);
    assert.match(result.candidate.note,/not a calibrated probability/i);
  }
});

test('uniform digit observations do not become an executable candidate without a conservative edge', async () => {
  const prices = Array.from({length:300},(_,i)=>100+(i%10)/100);
  const result = await evaluateStrategyEnsemble(prices,{tradeType:'Digits',subTradeType:'Even/Odd',option:'Both',predictedDigit:5});
  assert.equal(result.ready,true);
  assert.ok(result.watchCandidate);
  assert.equal(result.candidate,null);
  assert.equal(result.decision,'MONITOR');
});

test('a strong exact-profile digit distribution can rank above its theoretical baseline', async () => {
  const prices = Array.from({length:300},()=>100.09);
  const result = await evaluateStrategyEnsemble(prices,{tradeType:'Digits',subTradeType:'Over/Under',option:'Over',predictedDigit:1,symbol:'R_100'});
  assert.equal(result.ready,true);
  assert.equal(result.candidate?.option,'Over');
  assert.ok(result.candidate.evidence.conservativeEdge > 0);
  assert.equal(result.tradable,false, 'A market-data edge is not broker quote or account authorization');
});

test('a strong training window is rejected when the later chronological holdout reverses', async () => {
  const prices = Array.from({length:300}, (_, index) => index < 225 ? 100.9 : 100.0);
  const result = await evaluateStrategyEnsemble(prices, {
    tradeType:'Digits', subTradeType:'Over/Under', option:'Over',
    predictedDigit:1, pipSize:1, symbol:'R_10'
  });
  assert.equal(result.ready, true);
  assert.equal(result.watchCandidate?.option, 'Over');
  assert.ok(result.watchCandidate.evidence.conservativeEdge > 0);
  assert.ok(result.watchCandidate.evidence.holdoutConservativeEdge < 0);
  assert.equal(result.candidate, null);
  assert.equal(result.decision, 'MONITOR');
});

test('digit holdout must clear the actual quote break-even rate and safety margin', () => {
  const strong = evaluateDigitHoldoutGate(
    {holdoutSamples:100, holdoutLowerBound:0.75},
    {ask_price:1, payout:1.5}
  );
  const weak = evaluateDigitHoldoutGate(
    {holdoutSamples:100, holdoutLowerBound:0.65},
    {ask_price:1, payout:1.5}
  );
  const shallow = evaluateDigitHoldoutGate(
    {holdoutSamples:20, holdoutLowerBound:0.95},
    {ask_price:1, payout:1.5}
  );
  assert.equal(strong.allowed, true);
  assert.equal(weak.allowed, false);
  assert.equal(shallow.allowed, false);
});

test('digit extraction respects Deriv pip precision including trailing zeroes', async () => {
  const prices=Array.from({length:300},()=>100.1);
  const result=await evaluateStrategyEnsemble(prices,{tradeType:'Digits',subTradeType:'Over/Under',option:'Under',predictedDigit:1,symbol:'R_10',pipSize:2});
  assert.equal(result.candidate?.option,'Under');
  assert.equal(result.candidate?.evidence.observedRate,1);
});

test('digit contract difficulty follows the exact barrier baseline', () => {
  const over0=getContractDifficulty({tradeType:'Digits',subTradeType:'Over/Under',option:'Over',predictedDigit:0});
  const over8=getContractDifficulty({tradeType:'Digits',subTradeType:'Over/Under',option:'Over',predictedDigit:8});
  assert.equal(over0.theoreticalWinChance,0.9);
  assert.equal(over8.theoreticalWinChance,0.1);
  assert.ok(over8.difficulty > over0.difficulty);
});

test('forward calibration identity is isolated by volatility market', () => {
  const first=getForwardContractCalibration({symbol:'R_10',tradeType:'Digits',subTradeType:'Over/Under',option:'Over',predictedDigit:4,duration:1,timeframeUnit:'Ticks'});
  const second=getForwardContractCalibration({symbol:'R_100',tradeType:'Digits',subTradeType:'Over/Under',option:'Over',predictedDigit:4,duration:1,timeframeUnit:'Ticks'});
  assert.notEqual(first.key,second.key);
});

test('forward calibration never lowers the 90% target for a harder Digit barrier', () => {
  const hardOver = getForwardContractCalibration({symbol:'R_100',tradeType:'Digits',subTradeType:'Over/Under',option:'Over',predictedDigit:8,duration:1,timeframeUnit:'Ticks'});
  const easyOver = getForwardContractCalibration({symbol:'R_100',tradeType:'Digits',subTradeType:'Over/Under',option:'Over',predictedDigit:1,duration:1,timeframeUnit:'Ticks'});
  const matches = getForwardContractCalibration({symbol:'R_100',tradeType:'Digits',subTradeType:'Matches/Differs',option:'Matches',predictedDigit:5,duration:1,timeframeUnit:'Ticks'});
  assert.equal(hardOver.theoreticalBaseline, 0.1);
  assert.equal(hardOver.targetWinRate, 0.9);
  assert.equal(easyOver.targetWinRate, 0.9);
  assert.equal(matches.targetWinRate, 0.9);
});

test('bounded recovery permits a third attempt while enforcing the 3x cap and a five-loss ceiling', () => {
  assert.equal(boundedNextStake(1, 2.25, 1.5, 3), 3);
  assert.equal(boundedNextStake(1, 3, 1.5, 4), 3);
  assert.equal(boundedNextStake(1, 3, 1.5, 5), 1);
});

test('contract intelligence separates barrier and predicted-digit configurations', () => {
  const over4 = {symbol:'R_100',tradeType:'Digits',subTradeType:'Over/Under',option:'Over',predictedDigit:4,barrier:'4',duration:1,timeframeUnit:'Ticks'};
  const over5 = {...over4,predictedDigit:5,barrier:'5'};
  assert.notEqual(contractProfile(over4), contractProfile(over5));
  const performance = getContractPerformance(over4);
  assert.equal(performance.trades, 0);
  assert.equal(performance.sampleSufficient, false);
});

test('research candidates use the correct option vocabulary for each contract family', async () => {
  const prices = Array.from({length:300},(_,i)=>100+i*0.00001+i*i*0.000001);
  const cases = [
    [{tradeType:'Ups & Downs',subTradeType:'Rise/Fall',option:'Both'}, 'Rise'],
    [{tradeType:'Ups & Downs',subTradeType:'Higher/Lower',option:'Both'}, 'Higher'],
    [{tradeType:'Touch & No Touch',subTradeType:'Touch/No Touch',option:'Both'}, 'Touch'],
    [{tradeType:'Multipliers',subTradeType:'Multipliers',option:'Both'}, 'Up'],
    [{tradeType:'Turbos',subTradeType:'Turbos',option:'Both'}, 'Up'],
    [{tradeType:'Vanillas',subTradeType:'Call/Put',option:'Both'}, 'Call'],
    [{tradeType:'Accumulators',subTradeType:'',option:'Both'}, 'Accumulate']
  ];
  for (const [config, expected] of cases) {
    const result = await evaluateStrategyEnsemble(prices, config);
    assert.equal(result.watchCandidate?.option, expected, config.tradeType);
  }
});


test('Thamira requires agreement across multiple horizons and an out-of-sample holdout', () => {
  const ticks = Array.from({length:300}, () => 100.09);
  const candidate = { option:'Over', score:90, evidence:{
    conservativeEdge:0.18, sampleSize:300, stabilityDrift:0, baseline:0.8
  }};
  const report = { ready:true, candidate, historicalPerformance:{trades:0,wins:0,losses:0,winRate:null,netProfit:0} };
  const marketProfile = { fresh:true, medianTickIntervalMs:1000, ticksPerMinute:60, volatility:0.0001 };
  const signal = { tradeType:'Digits', subTradeType:'Over/Under', option:'Over', predictedDigit:1 };
  const result = assessCandidateConfidence({candidate,report,marketProfile,signal,ticks,pipSize:2});
  assert.equal(result.qualified,true);
  assert.equal(result.evidence.horizonAgreement,1);
  assert.ok(result.evidence.holdoutEdge > 0);
  assert.ok(result.components.multiHorizonAgreement > 0);
  assert.ok(result.confidenceIndex <= 100);
});

test('Thamira raises the conservative-edge requirement for harder digit contracts', () => {
  const ticks = Array.from({length:300}, () => 100.09);
  const candidate = { option:'Over', score:90, evidence:{
    conservativeEdge:0.02, sampleSize:300, stabilityDrift:0, baseline:0.1
  }};
  const report = { ready:true, candidate, historicalPerformance:{trades:0,winRate:null,netProfit:0} };
  const marketProfile = { fresh:true, medianTickIntervalMs:1000, ticksPerMinute:60, volatility:0.0001 };
  const signal = { tradeType:'Digits', subTradeType:'Over/Under', option:'Over', predictedDigit:8 };
  const result = assessCandidateConfidence({candidate,report,marketProfile,signal,ticks,pipSize:2});
  assert.ok(result.evidence.requiredEdge > 0.03);
  assert.equal(result.qualified,false);
});

test('Thamira discounts effective evidence when digit outcomes are serially dependent', () => {
  const ticks = Array.from({length:300}, (_, index) => index < 150 ? 100.09 : 100.01);
  const candidate = { option:'Over', score:90, evidence:{
    conservativeEdge:0.18, sampleSize:300, stabilityDrift:0, baseline:0.8
  }};
  const report = { ready:true, candidate, historicalPerformance:{trades:0,winRate:null,netProfit:0} };
  const marketProfile = { fresh:true, medianTickIntervalMs:1000, ticksPerMinute:60, volatility:0.0001 };
  const signal = { tradeType:'Digits', subTradeType:'Over/Under', option:'Over', predictedDigit:1 };
  const result = assessCandidateConfidence({candidate,report,marketProfile,signal,ticks,pipSize:2});
  assert.ok(result.evidence.lagOneCorrelation > 0);
  assert.ok(result.evidence.effectiveSampleSize < 300);
});


test('market behaviour intelligence measures tick cadence and volatility regime without rewarding raw speed', () => {
  resetMarketBehaviorProfiles();
  const history = Array.from({length:150}, (_, index) => 100 + index * 0.01);
  seedMarketHistory('R_10', history, 2);
  for (let index = 1; index <= 5; index++) {
    recordMarketTick('R_10', 101.5 + index * 0.01, index * 1000, 2);
  }
  const profile = getMarketBehaviorProfile('R_10', 5000);
  assert.equal(profile.fresh, true);
  assert.equal(profile.medianTickIntervalMs, 1000);
  assert.equal(profile.ticksPerMinute, 60);
  assert.equal(profile.cadenceStability, 1);
  assert.ok(profile.marketRegimeScore >= 0 && profile.marketRegimeScore <= 1);
  assert.ok(Number.isFinite(profile.volatility));
});

test('resetting market profiles removes stale live timestamps from a previous AutoD run', () => {
  resetMarketBehaviorProfiles();
  seedMarketHistory('R_10', Array.from({length:200}, (_, index) => 100 + index * 0.01), 2);
  recordMarketTick('R_10', 102.01, 1000, 2);
  assert.equal(getMarketBehaviorProfile('R_10', 1000).fresh, true);
  resetMarketBehaviorProfiles();
  const cleared = getMarketBehaviorProfile('R_10', 1000);
  assert.equal(cleared.fresh, false);
  assert.equal(cleared.liveTicks, 0);
});
