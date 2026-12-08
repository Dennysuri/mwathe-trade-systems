import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateAnalysisTool, evaluateAutomatedBot, evaluateAutoDAI, evaluateDennyBots
} from '../src/services/independentSystemStrategies.js';
import { resolveDerivContractProfile } from '../src/services/contractProfileRegistry.js';

const prices = Array.from({length:180},(_,i)=>{
  const cycle=Math.sin(i/4)*0.7+Math.sin(i/13)*0.3;
  return Number((100+i*0.025+cycle).toFixed(3));
});
const market=(symbol='R_10')=>({symbol,name:symbol,prices,lastLiveAt:Date.now(),pipSize:3});
const profile={tradeType:'Ups & Downs',subTradeType:'Rise/Fall',option:'Rise',duration:5,timeframeUnit:'Ticks'};

test('each system emits its own identity and independently evaluated result',()=>{
  const a=evaluateAnalysisTool([market()],[profile]);
  const b=evaluateAutomatedBot(market(),profile);
  const c=evaluateAutoDAI([market()],[profile],{minObservations:80});
  const d=evaluateDennyBots(market(),profile);
  assert.ok(a.length>0);
  assert.ok(b);
  assert.ok(c.length>=0);
  assert.ok(d);
  assert.equal(a[0].systemId,'analysis-tool');
  assert.equal(b.systemId,'automated-bot');
  if(c.length)assert.equal(c[0].systemId,'autod-ai');
  assert.equal(d.systemId,'denny-bots');
  for(const row of [...a,b,...c,d]){
    assert.ok(row.setupScore>=0&&row.setupScore<=100);
    assert.match(row.scoreMeaning,/not win probability/);
  }
});

test('each system uses a distinct digit evidence model',()=>{
  const training=Array.from({length:3000},(_,i)=>[4,8,1,2,1,2,1,2,1,2][i%10]);
  const holdout=Array.from({length:1960},(_,i)=>[4,8,1,2,1,2,1,2,1,2][i%10]);
  const recent=Array.from({length:40},(_,i)=>i%2===0?4:8);
  const digitPrices=[...training,...holdout,...recent,4].map(digit=>100+digit/100);
  const digitMarket={...market(),prices:digitPrices,pipSize:2};
  const digitProfile={tradeType:'Digits',subTradeType:'Over/Under',option:'Over',predictedDigit:4,barrier:'4',duration:1,timeframeUnit:'Ticks'};
  const analysis=evaluateAnalysisTool([digitMarket],[digitProfile])[0];
  const automated=evaluateAutomatedBot(digitMarket,digitProfile);
  const autod=evaluateAutoDAI([digitMarket],[digitProfile],{minObservations:80})[0];
  const denny=evaluateDennyBots(digitMarket,digitProfile);
  assert.ok(analysis?.features?.effectiveObservations);
  assert.ok(automated?.features?.trainingSamples);
  assert.ok(autod?.features?.totalVariation!==undefined);
  assert.ok(denny?.features?.runLength);
});

test('system-specific settled history adjusts ranking without being called a probability',()=>{
  const baseline=evaluateAutomatedBot(market(),profile);
  const trained=evaluateAutomatedBot(market(),{...profile,learning:{
    trades:60,wins:48,losses:12,winRate:0.8,lowerBound:0.68,
    recentTrades:30,recentWinRate:0.8
  }});
  assert.ok(trained.setupScore>baseline.setupScore);
  assert.equal(trained.learningTrades,60);
  assert.equal(trained.scoreMeaning,'relative setup ranking; not win probability');
});

test('Denny Bots evaluates only its supplied market and rejects incomplete contract terms',()=>{
  const wrong=resolveDerivContractProfile({...profile,option:'Both'});
  assert.equal(wrong.supported,false);
  assert.equal(evaluateDennyBots(market(),{...profile,option:'Both'}),null);
  const valid=evaluateDennyBots(market('R_75'),profile);
  assert.equal(valid.symbol,'R_75');
});

test('Vanillas use observed live tick cadence and a real expiry horizon',()=>{
  const now=Date.now();
  const tickTimes=Array.from({length:180},(_,i)=>now-(180-i)*1000);
  const vanilla={tradeType:'Vanillas',subTradeType:'Call/Put',option:'Call',duration:10,timeframeUnit:'Seconds'};
  const marketWithCadence={...market(),tickTimes};
  const analysis=evaluateAnalysisTool([marketWithCadence],[vanilla]);
  const automated=evaluateAutomatedBot(marketWithCadence,vanilla);
  const denny=evaluateDennyBots(marketWithCadence,vanilla);
  const autod=evaluateAutoDAI([marketWithCadence],[{...vanilla,timingBySymbol:{
    R_10:{duration:10,timeframeUnit:'Seconds',expiryEpoch:Math.floor(Date.now()/1000)+10}
  }}],{minObservations:80});
  assert.ok(analysis.length>0);
  assert.ok(automated);
  assert.ok(denny);
  assert.ok(autod.length>0);
  assert.ok(automated.expiryEpoch>Date.now()/1000);
  assert.ok(automated.features.horizonTicks>=1);
  assert.ok(automated.features.observations>=50);
  assert.equal(evaluateDennyBots({...marketWithCadence,tickTimes:[]},vanilla),null);
});

test('Denny Bots rejects seeded history without a fresh live tick timestamp',()=>{
  assert.equal(evaluateDennyBots({...market(),lastLiveAt:Date.now()-10000},profile),null);
  assert.equal(evaluateDennyBots({...market(),lastLiveAt:0},profile),null);
});

test('digit contracts retain complementary event definitions rather than duplicating a win claim',()=>{
  const over=resolveDerivContractProfile({tradeType:'Digits',subTradeType:'Over/Under',option:'Over',barrier:'5'});
  const under=resolveDerivContractProfile({tradeType:'Digits',subTradeType:'Over/Under',option:'Under',barrier:'5'});
  const match=resolveDerivContractProfile({tradeType:'Digits',subTradeType:'Matches/Differs',option:'Matches',barrier:'5'});
  const differ=resolveDerivContractProfile({tradeType:'Digits',subTradeType:'Matches/Differs',option:'Differs',barrier:'5'});
  assert.equal(over.contractType,'DIGITOVER');
  assert.equal(under.contractType,'DIGITUNDER');
  assert.equal(match.contractType,'DIGITMATCH');
  assert.equal(differ.contractType,'DIGITDIFF');
  assert.notEqual(match.contractType,differ.contractType);
});

test('contract registry requires exact contract-specific parameters',()=>{
  assert.equal(resolveDerivContractProfile({tradeType:'Touch & No Touch',subTradeType:'Touch/No Touch',option:'Touch'}).reason,'MISSING_REQUIRED_CONTRACT_TERMS');
  assert.equal(resolveDerivContractProfile({tradeType:'Multipliers',subTradeType:'Multipliers',option:'Up'}).contractType,'MULTUP');
  assert.equal(resolveDerivContractProfile({tradeType:'Accumulators',subTradeType:'',option:'Accumulate'}).contractType,'ACCU');
  assert.equal(resolveDerivContractProfile({tradeType:'Digits',subTradeType:'Matches/Differs',option:'Differs',predictedDigit:7}).contractType,'DIGITDIFF');
});

test('Touch and No Touch use first-passage survival over the same signed barrier',()=>{
  const touch={tradeType:'Touch & No Touch',subTradeType:'Touch/No Touch',option:'Touch',barrier:'+0.5',duration:10,timeframeUnit:'Ticks'};
  const noTouch={...touch,option:'No Touch'};
  assert.equal(resolveDerivContractProfile(touch).contractType,'ONETOUCH');
  const hit=evaluateDennyBots(market(),touch);
  const avoid=evaluateDennyBots(market(),noTouch);
  assert.ok(hit);
  assert.ok(avoid);
  assert.equal(hit.barrier,avoid.barrier);
  assert.ok(hit.features.observations>=50);
  assert.ok(Math.abs(hit.features.successRate+avoid.features.successRate-1)<1e-9);
  assert.match(hit.rationale,/first-passage/);
  assert.equal(evaluateDennyBots(market(),{...touch,timeframeUnit:'Seconds'}),null);
  const liveCadence={...market(),tickTimes:Array.from({length:180},(_,i)=>Date.now()-(180-i)*1000)};
  assert.ok(evaluateDennyBots(liveCadence,{...touch,timeframeUnit:'Seconds'}));
  assert.ok(evaluateAutomatedBot(liveCadence,{...touch,timeframeUnit:'Seconds'}));
  assert.ok(evaluateAnalysisTool([liveCadence],[{...touch,timeframeUnit:'Seconds'}]).length>0);
});

test('Analysis Tool and Automated Bot use the first-passage model for tick-based Touch contracts',()=>{
  const touch={tradeType:'Touch & No Touch',subTradeType:'Touch/No Touch',option:'Touch',duration:10,timeframeUnit:'Ticks'};
  const analysis=evaluateAnalysisTool([market()],[touch]);
  const automated=evaluateAutomatedBot(market(),touch);
  assert.ok(analysis.length>0);
  assert.ok(automated);
  assert.match(analysis[0].barrier,/^[+-]/);
  assert.match(automated.barrier,/^[+-]/);
});

test('AutoD evaluates stable Accumulator regimes even when no volatility shock is present',()=>{
  const calm=Array.from({length:180},(_,i)=>100+Math.sin(i/5)*0.002+Math.sin(i/17)*0.001);
  const candidate=evaluateAutoDAI([{symbol:'R_10',name:'R_10',prices:calm,lastLiveAt:Date.now()}],[
    {tradeType:'Accumulators',subTradeType:'',option:'Accumulate',duration:10,timeframeUnit:'Ticks'}
  ],{minObservations:80});
  assert.ok(candidate.length>0);
  assert.equal(candidate[0].contractType,'ACCU');
});

test('Higher and Lower derive signed contract barriers before becoming executable',()=>{
  const higher={tradeType:'Ups & Downs',subTradeType:'Higher/Lower',option:'Higher',duration:5,timeframeUnit:'Ticks'};
  const lower={...higher,option:'Lower'};
  const analysisHigher=evaluateAnalysisTool([market()],[higher])[0];
  const automatedLower=evaluateAutomatedBot(market(),lower);
  const dennyHigher=evaluateDennyBots(market(),higher);
  assert.ok(analysisHigher?.barrier?.startsWith('+'));
  assert.ok(automatedLower?.barrier?.startsWith('-'));
  assert.ok(dennyHigher?.barrier?.startsWith('+'));
});

test('Multipliers and Turbos use dedicated contract-family models while Vanillas fail closed without expiry evidence',()=>{
  const multiplier=evaluateDennyBots(market(),{tradeType:'Multipliers',subTradeType:'Multipliers',option:'Up',duration:1,timeframeUnit:'Ticks'});
  const turbo=evaluateDennyBots(market(),{tradeType:'Turbos',subTradeType:'Turbos',option:'Up',duration:5,timeframeUnit:'Ticks'});
  const vanilla=evaluateDennyBots(market(),{tradeType:'Vanillas',subTradeType:'Call/Put',option:'Call',duration:5,timeframeUnit:'Seconds'});
  assert.ok(multiplier);
  assert.ok(turbo);
  assert.match(multiplier.rationale,/multiplier model/i);
  assert.match(turbo.rationale,/turbo model/i);
  assert.equal(vanilla,null);
});

test('engines do not emit a trade for a profile that is not mapped to a Deriv contract',()=>{
  const unsupported={...profile,tradeType:'Imaginary',subTradeType:'Unknown',option:'Buy'};
  assert.deepEqual(evaluateAnalysisTool([market()],[unsupported]),[]);
  assert.equal(evaluateAutomatedBot(market(),unsupported),null);
  assert.equal(evaluateDennyBots(market(),unsupported),null);
});

test('Automated Bot Over requires Deriv pip precision and a positive conditional edge',()=>{
  const makePrices = (digits) => digits.map(digit=>100+digit/100);
  const profile={tradeType:'Digits',subTradeType:'Over/Under',option:'Over',predictedDigit:5,barrier:'5',duration:1,timeframeUnit:'Ticks'};
  const favorableDigits=Array.from({length:5000},(_,i)=>i%2===0?4:8);
  favorableDigits.push(4);
  const favorable=evaluateAutomatedBot({...market(),prices:makePrices(favorableDigits),pipSize:2},profile);
  assert.ok(favorable);
  assert.ok(favorable.features.edge>0.08);
  assert.ok(favorable.features.conditionalLowerBound>favorable.features.baselineRate);
  assert.ok(favorable.setupScore>70);
  const adverseDigits=Array.from({length:5000},(_,i)=>i%2===0?4:1);
  adverseDigits.push(4);
  assert.equal(evaluateAutomatedBot({...market(),prices:makePrices(adverseDigits),pipSize:2},profile),null);
  assert.equal(evaluateAutomatedBot({...market(),prices:makePrices(favorableDigits),pipSize:undefined},profile),null);
});

test('Automated Bot Over evaluates the selected tick horizon rather than always predicting the next tick',()=>{
  const digits=Array.from({length:5000},(_,i)=>i%2===0?4:8);
  digits.push(4);
  const prices=digits.map(digit=>100+digit/100);
  const profile={tradeType:'Digits',subTradeType:'Over/Under',option:'Over',predictedDigit:5,barrier:'5',duration:1,timeframeUnit:'Ticks'};
  const oneTick=evaluateAutomatedBot({...market(),prices,pipSize:2},profile);
  const twoTicks=evaluateAutomatedBot({...market(),prices,pipSize:2},{...profile,duration:2});
  assert.ok(oneTick?.features?.outOfSampleLowerBound>=0.90);
  assert.equal(twoTicks,null);
});

test('Automated Bot Over rejects a historical edge that reverses in the unseen holdout',()=>{
  const training=Array.from({length:3000},(_,i)=>i%2===0?4:8);
  const holdout=Array.from({length:2000},(_,i)=>i%2===0?4:1);
  holdout.push(4);
  const prices=[...training,...holdout].map(digit=>100+digit/100);
  const profile={tradeType:'Digits',subTradeType:'Over/Under',option:'Over',predictedDigit:5,barrier:'5',duration:1,timeframeUnit:'Ticks'};
  assert.equal(evaluateAutomatedBot({...market(),prices,pipSize:2},profile),null);
});

test('Automated Bot Over rejects an impossible Over 9 barrier',()=>{
  const prices=Array.from({length:5000},(_,i)=>100+(i%10)/100);
  const profile={tradeType:'Digits',subTradeType:'Over/Under',option:'Over',predictedDigit:9,barrier:'9',duration:1,timeframeUnit:'Ticks'};
  assert.equal(evaluateAutomatedBot({...market(),prices,pipSize:2},profile),null);
});
