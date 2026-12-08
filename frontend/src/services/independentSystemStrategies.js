/**
 * Four intentionally separate decision engines.
 *
 * They share only input shapes and the contract-profile registry. No engine
 * imports another engine's evaluator, score, state, or learning history.
 * setupScore is a relative ranking index, never a win probability.
 */
import { resolveDerivContractProfile } from './contractProfileRegistry.js';
import { TRADING_SYSTEMS, assertTradingSystem } from './systemIntelligenceBoundary.js';

const finite = values => (values || []).map(Number).filter(Number.isFinite);
const lastDigit = (value, pipSize) => {
  const p = Number(pipSize);
  const formatted = Number.isInteger(p) && p >= 0 && p <= 10 ? Number(value).toFixed(p) : String(value);
  const decimals = formatted.includes('.') ? formatted.split('.').at(-1) : '';
  return Number((decimals || formatted).slice(-1));
};
const avg = values => values.length ? values.reduce((a,b)=>a+b,0)/values.length : 0;
const sd = values => {
  if (values.length < 2) return 0;
  const m=avg(values);
  return Math.sqrt(values.reduce((s,v)=>s+(v-m)**2,0)/(values.length-1));
};
const clampScore = value => Math.max(0,Math.min(100,Math.round(value)));
const learningAdjustment = (history, systemId) => {
  if (!history || Number(history.trades) < 20) return 0;
  const recentRate = Number(history.recentTrades) >= 20
    ? Number(history.recentWinRate) : Number(history.winRate);
  const lower = Number(history.lowerBound);
  if (!Number.isFinite(recentRate)) return 0;
  if (systemId===TRADING_SYSTEMS.ANALYSIS_TOOL)
    return lower>0.55?8:recentRate<0.5?-8:0;
  if (systemId===TRADING_SYSTEMS.AUTOMATED_BOT)
    return recentRate>=0.65?8:recentRate<0.5?-10:0;
  if (systemId===TRADING_SYSTEMS.AUTOD_AI)
    return lower>0.5?7:recentRate<0.5?-8:0;
  return recentRate>=0.6?6:recentRate<0.5?-8:0;
};
const profileReady = profile => {
  const contract = resolveDerivContractProfile(profile);
  return contract.supported ? { valid:true, contract } : { valid:false, contract };
};
const expiryEpochForProfile = profile => {
  if(Number.isFinite(Number(profile.expiryEpoch))&&Number(profile.expiryEpoch)>Date.now()/1000)return Number(profile.expiryEpoch);
  const seconds={Seconds:1,Minutes:60,Hours:3600,Days:86400}[profile.timeframeUnit];
  return profile.tradeType==='Vanillas'&&seconds&&Number(profile.duration)>0
    ? Math.floor(Date.now()/1000)+Number(profile.duration)*seconds : undefined;
};
const signal = (systemId, market, profile, score, rationale, features) => {
  const contract = resolveDerivContractProfile(profile);
  const adjustment=learningAdjustment(profile.learning,systemId);
  return {
  systemId, contractType:contract.contractType, symbol:market.symbol, marketName:market.name || market.symbol,
  tradeType:profile.tradeType, subTradeType:profile.subTradeType || '',
  option:profile.option, predictedDigit:profile.predictedDigit,
  barrier:profile.barrier, barrier2:profile.barrier2,
  duration:Number(profile.duration), timeframeUnit:profile.timeframeUnit || 'Ticks',
  expiryEpoch:expiryEpochForProfile(profile),
  entryPoint:Number(market.prices.at(-1)), createdAt:Date.now(),
  setupScore:clampScore(score+adjustment), learningAdjustment:adjustment,
  learningTrades:Number(profile.learning?.trades)||0,
  scoreMeaning:'relative setup ranking; not win probability',
  rationale, features
  };
};

function digitSeries(prices,pipSize) {
  return prices.map(value=>lastDigit(value,pipSize)).filter(digit=>Number.isInteger(digit)&&digit>=0&&digit<=9);
}
function digitPredicate(profile,target) {
  return digit=>profile.subTradeType==='Over/Under'
    ? (profile.option==='Over'?digit>target:digit<target)
    : profile.subTradeType==='Matches/Differs'
      ? (profile.option==='Matches'?digit===target:digit!==target)
      : profile.option==='Even'?digit%2===0:digit%2===1;
}
function rateOf(values,predicate) {
  return values.length?values.filter(predicate).length/values.length:0;
}
function binarySerialCorrelation(values) {
  if(values.length<3)return 0;
  const mean=avg(values),variance=values.reduce((sum,value)=>sum+(value-mean)**2,0);
  if(variance<=Number.EPSILON)return 0;
  let covariance=0;
  for(let i=1;i<values.length;i++)covariance+=(values[i]-mean)*(values[i-1]-mean);
  return Math.max(-0.8,Math.min(0.8,covariance/variance));
}

/** Analysis Tool: cross-market distribution shift with serial-dependence discount. */
function evaluateAnalysisDigitEvent(prices,profile,pipSize) {
  const digits=digitSeries(prices,pipSize);
  if(digits.length<60)return null;
  const target=Number(profile.predictedDigit),predicate=digitPredicate(profile,target);
  const recent=digits.slice(-40),prior=digits.slice(-120,-40);
  const recentRate=rateOf(recent,predicate),priorRate=prior.length?rateOf(prior,predicate):recentRate;
  const indicators=recent.map(digit=>predicate(digit)?1:0);
  const rho=binarySerialCorrelation(indicators);
  const effectiveObservations=Math.max(1,Math.min(recent.length,Math.floor(recent.length*(1-rho)/(1+rho))));
  const edge=recentRate-priorRate;
  if(effectiveObservations<20||Math.abs(edge)<0.05)return null;
  return {observations:digits.length,recentRate,priorRate,edge,drift:Math.abs(edge),
    effectiveObservations,serialCorrelation:rho,latestDigit:digits.at(-1)};
}

/** Automated Bot: conditional next-digit model. Over requires a positive,
 * quote-relevant direction of evidence; a negative edge must never be ranked
 * as an Over opportunity merely because its absolute magnitude is large.
 */
function evaluateAutomatedDigitEvent(prices,profile,pipSize) {
  const isOver = profile.subTradeType === 'Over/Under' && profile.option === 'Over';
  const precision = Number(pipSize);
  if (isOver && (!Number.isInteger(precision) || precision < 0 || precision > 10)) return null;
  const digits=digitSeries(prices,pipSize);
  if(digits.length<(isOver?5000:60))return null;
  const target=Number(profile.predictedDigit),predicate=digitPredicate(profile,target);
  const current=digits.at(-1),transitions=[];
  if (isOver) {
    if (!Number.isInteger(target) || target < 0 || target > 8) return null;
    const horizon=Number(profile.duration);
    if(profile.timeframeUnit!=='Ticks'||!Number.isInteger(horizon)||horizon<1||horizon>10)return null;
    const minimumEffectiveHoldout=Math.max(30,Math.ceil(150/horizon));

    // Chronological split: fit only on the earlier 60%; the later 40% is a
    // genuine holdout and is never used to estimate the current conditional rate.
    const splitAt=Math.floor(digits.length*0.6);
    const training=digits.slice(0,splitAt);
    const holdout=digits.slice(splitAt);
    let nextTrainingIndex=0;
    for(let i=0;i+horizon<training.length;i++) {
      if(i>=nextTrainingIndex&&training[i]===current) {
        transitions.push(training[i+horizon]);
        nextTrainingIndex=i+horizon;
      }
    }
    if(transitions.length<Math.max(20,Math.ceil(80/horizon)))return null;

    const successes=transitions.filter(predicate).length;
    const conditionalRate=(successes+1)/(transitions.length+2);
    const baselineRate=rateOf(training,predicate);
    const trainingOutcomes=transitions.map(digit=>predicate(digit)?1:0);
    const trainingCorrelation=binarySerialCorrelation(trainingOutcomes);
    const effectiveObservations=Math.max(1,Math.min(transitions.length,
      Math.floor(transitions.length*(1-trainingCorrelation)/(1+trainingCorrelation))));
    if(effectiveObservations<Math.max(20,Math.ceil(60/horizon)))return null;
    const effectiveSuccesses=Math.round((successes/transitions.length)*effectiveObservations);
    const conditionalLowerBound=wilsonLowerBound(effectiveSuccesses,effectiveObservations);
    const edge=conditionalRate-baselineRate;
    const confidenceLift=conditionalLowerBound-baselineRate;
    if(edge<0.02||confidenceLift<0.01)return null;

    // Replay the same fixed training rule against later unseen ticks for this
    // exact current digit and barrier. Discount serially dependent holdout results.
    const holdoutOutcomes=[];
    let nextHoldoutIndex=0;
    for(let i=0;i+horizon<holdout.length;i++) {
      if(i>=nextHoldoutIndex&&holdout[i]===current) {
        holdoutOutcomes.push(predicate(holdout[i+horizon])?1:0);
        nextHoldoutIndex=i+horizon;
      }
    }
    if(holdoutOutcomes.length<minimumEffectiveHoldout)return null;
    const holdoutRate=avg(holdoutOutcomes);
    const holdoutCorrelation=binarySerialCorrelation(holdoutOutcomes);
    const effectiveHoldout=Math.max(1,Math.min(holdoutOutcomes.length,
      Math.floor(holdoutOutcomes.length*(1-holdoutCorrelation)/(1+holdoutCorrelation))));
    if(effectiveHoldout<minimumEffectiveHoldout)return null;
    const effectiveHoldoutWins=Math.round(holdoutRate*effectiveHoldout);
    const outOfSampleLowerBound=wilsonLowerBound(effectiveHoldoutWins,effectiveHoldout);
    if(holdoutRate<0.93||outOfSampleLowerBound<0.90)return null;

    return {
      observations:digits.length,durationTicks:horizon,minimumEffectiveHoldout,trainingSamples:transitions.length,effectiveObservations,
      currentDigit:current,targetDigit:target,successes,conditionalRate,
      conditionalLowerBound,baselineRate,edge,confidenceLift,trainingCorrelation,
      outOfSampleTrades:holdoutOutcomes.length,outOfSampleWins:holdoutOutcomes.reduce((sum,value)=>sum+value,0),
      outOfSampleWinRate:holdoutRate,outOfSampleEffectiveTrades:effectiveHoldout,
      outOfSampleLowerBound,outOfSampleSerialCorrelation:holdoutCorrelation,drift:edge
    };
  }

  if(digits.length<60)return null;
  const sample=digits.slice(-240);
  for(let i=0;i<sample.length-1;i++)if(sample[i]===current)transitions.push(sample[i+1]);
  if(transitions.length<8)return null;
  const successes=transitions.filter(predicate).length;
  const conditionalRate=(successes+1)/(transitions.length+2);
  const baselineRate=rateOf(digits.slice(-120),predicate);
  const edge=conditionalRate-baselineRate;
  if(Math.abs(edge)<0.05)return null;
  return {observations:digits.length,transitionSamples:transitions.length,currentDigit:current,
    conditionalRate,baselineRate,edge,drift:Math.abs(edge),persistence:1-Math.abs(edge)};
}

/** AutoD AI: digit-distribution anomaly and entropy-shift model. */
function evaluateAutoDDigitEvent(prices,profile,pipSize) {
  const digits=digitSeries(prices,pipSize);
  if(digits.length<80)return null;
  const recent=digits.slice(-30),prior=digits.slice(-110,-30);
  if(prior.length<30)return null;
  const distribution=values=>Array.from({length:10},(_,digit)=>rateOf(values,value=>value===digit));
  const recentDistribution=distribution(recent),priorDistribution=distribution(prior);
  const totalVariation=recentDistribution.reduce((sum,value,index)=>sum+Math.abs(value-priorDistribution[index]),0)/2;
  const entropy=values=>-distribution(values).reduce((sum,p)=>p>0?sum+p*Math.log2(p):sum,0);
  const target=Number(profile.predictedDigit),predicate=digitPredicate(profile,target);
  const recentRate=rateOf(recent,predicate),priorRate=rateOf(prior,predicate);
  const entropyShift=entropy(recent)-entropy(prior);
  const edge=recentRate-priorRate;
  if(totalVariation<0.08&&Math.abs(edge)<0.08)return null;
  return {observations:digits.length,recentRate,priorRate,edge,drift:totalVariation,
    totalVariation,entropyShift,latestDigit:digits.at(-1)};
}

/** Denny Bots: selected-market local pattern persistence and run-state model. */
function evaluateDennyDigitEvent(prices,profile,pipSize) {
  const digits=digitSeries(prices,pipSize);
  if(digits.length<60)return null;
  const target=Number(profile.predictedDigit),predicate=digitPredicate(profile,target);
  const recent=digits.slice(-40),prior=digits.slice(-80,-40);
  const recentRate=rateOf(recent,predicate),priorRate=prior.length?rateOf(prior,predicate):recentRate;
  let runLength=1;
  for(let i=digits.length-2;i>=0&&digits[i]===digits.at(-1);i--)runLength++;
  const edge=recentRate-priorRate;
  if(Math.abs(edge)<0.05)return null;
  return {observations:digits.length,recentRate,priorRate,edge,drift:Math.abs(edge),
    runLength,latestDigit:digits.at(-1),targetEventNow:predicate(digits.at(-1))};
}
function directionalFeatures(prices) {
  const returns=prices.slice(1).map((v,i)=>v-prices[i]);
  const fast=returns.slice(-12), medium=returns.slice(-36), slow=returns.slice(-100);
  const fastMean=avg(fast), mediumMean=avg(medium), slowMean=avg(slow);
  const vol=sd(slow), efficiency=Math.abs(prices.at(-1)-prices[Math.max(0,prices.length-25)])/
    Math.max(returns.slice(-24).reduce((s,v)=>s+Math.abs(v),0),Number.EPSILON);
  return {returns,fastMean,mediumMean,slowMean,vol,efficiency,fastVol:sd(fast),mediumVol:sd(medium)};
}
function optionDirection(option) {
  return ['Rise','Higher','Up','Call','Only Ups'].includes(option) ? 1
    : ['Fall','Lower','Down','Put','Only Downs'].includes(option) ? -1 : 0;
}
function accumulatorStats(prices) {
  const returns=prices.slice(1).map((v,i)=>v-prices[i]);
  const recent=returns.slice(-50),baseline=returns.slice(-100,-50);
  const volatility=sd(recent),baselineVolatility=sd(baseline);
  const meanAbs=avg(recent.map(Math.abs));
  const breachCount=recent.filter(v=>Math.abs(v)>Math.max(volatility*2,Number.EPSILON)).length;
  return {volatility,baselineVolatility,meanAbs,breachCount,stability:1-Math.min(1,Math.abs(volatility-baselineVolatility)/Math.max(baselineVolatility,Number.EPSILON))};
}

function multiplierStats(prices,option) {
  const direction=optionDirection(option);
  if(!direction)return null;
  const returns=prices.slice(1).slice(-80),signed=returns.map(value=>value*direction);
  const favorable=signed.filter(value=>value>0).reduce((sum,value)=>sum+value,0);
  const adverse=signed.filter(value=>value<0).reduce((sum,value)=>sum-value,0);
  const alignedShare=signed.filter(value=>value>0).length/Math.max(1,signed.length);
  let worstAdverse=0,run=0;
  for(const value of signed){run=Math.min(0,run+value);worstAdverse=Math.min(worstAdverse,run);}
  const fastVol=sd(returns.slice(-15)),slowVol=sd(returns);
  return {alignedShare,favorable,adverse,rewardRisk:favorable/Math.max(adverse,Number.EPSILON),
    worstAdverseExcursion:Math.abs(worstAdverse),volatilityRatio:fastVol/Math.max(slowVol,Number.EPSILON),
    direction:direction>0?'up':'down'};
}

function turboImpulseStats(prices,option) {
  const direction=optionDirection(option);
  if(!direction)return null;
  const returns=prices.slice(1).map((value,index)=>value-prices[index]);
  const fast=returns.slice(-5),medium=returns.slice(-15),slow=returns.slice(-40);
  const fastMean=avg(fast),mediumMean=avg(medium),slowMean=avg(slow);
  const fastAligned=fast.filter(value=>Math.sign(value)===direction).length/Math.max(1,fast.length);
  const mediumAligned=medium.filter(value=>Math.sign(value)===direction).length/Math.max(1,medium.length);
  const acceleration=(fastMean-mediumMean)*direction;
  const volatilityRatio=sd(fast)/Math.max(sd(slow),Number.EPSILON);
  return {fastAligned,mediumAligned,acceleration,volatilityRatio,fastMean,mediumMean,slowMean};
}

/** Expiry-aware vanilla model: requires recent live tick cadence and enough historical terminal windows. */
function vanillaExpiryStats(prices,profile,tickTimes=[]) {
  const expiryEpoch=expiryEpochForProfile(profile);
  const times=finite(tickTimes).slice(-100);
  if(!expiryEpoch||times.length<20)return null;
  const tickIntervalMs=medianTickIntervalMs(times);
  if(!tickIntervalMs)return null;
  const remainingMs=expiryEpoch*1000-Date.now();
  if(remainingMs<=0)return null;
  const horizonTicks=Math.ceil(remainingMs/tickIntervalMs);
  if(!Number.isInteger(horizonTicks)||horizonTicks<1||horizonTicks>400)return null;
  const direction=optionDirection(profile.option);
  if(!direction)return null;
  const startAt=Math.max(0,prices.length-500),outcomes=[];
  for(let i=startAt;i+horizonTicks<prices.length;i++){
    const movement=(prices[i+horizonTicks]-prices[i])*direction;
    outcomes.push(movement>0);
  }
  if(outcomes.length<50)return null;
  const wins=outcomes.filter(Boolean).length;
  const returns=prices.slice(1).map((value,index)=>value-prices[index]);
  const recentAligned=returns.slice(-30).filter(value=>Math.sign(value)===direction).length/Math.min(30,returns.length);
  return {
    expiryEpoch,horizonTicks,tickIntervalMs,observations:outcomes.length,
    terminalWinRate:wins/outcomes.length,wilsonLower:wilsonLowerBound(wins,outcomes.length),
    recentAligned,averageDirectionalMove:avg(prices.slice(horizonTicks).map((value,index)=>(value-prices[index])*direction))
  };
}

function deriveTouchBarrier(prices) {
  const recent=prices.slice(-21),moves=recent.slice(1).map((v,i)=>v-recent[i]);
  const distance=avg(moves.map(Math.abs))*3;
  if(!Number.isFinite(distance)||distance<=0)return null;
  const direction=recent.at(-1)>=recent[0]?1:-1;
  return `${direction>0?'+':'-'}${distance.toFixed(8)}`;
}

function deriveDirectionalBarrier(prices,option) {
  const recent=prices.slice(-21),moves=recent.slice(1).map((v,i)=>v-recent[i]);
  const distance=avg(moves.map(Math.abs))*2;
  if(!Number.isFinite(distance)||distance<=0)return null;
  const direction=option==='Higher'?1:-1;
  return `${direction>0?'+':'-'}${distance.toFixed(8)}`;
}

function wilsonLowerBound(successes,total,z=1.96) {
  if(!total)return null;
  const p=successes/total,z2=z*z,den=1+z2/total;
  return Math.max(0,(p+z2/(2*total)-z*Math.sqrt(p*(1-p)/total+z2/(4*total*total)))/den);
}

function medianTickIntervalMs(tickTimes=[]) {
  const times=finite(tickTimes).slice(-100);
  const intervals=times.slice(1).map((value,index)=>value-times[index]).filter(value=>value>0&&value<=60000);
  if(intervals.length<15)return null;
  const sorted=[...intervals].sort((a,b)=>a-b);
  return sorted[Math.floor(sorted.length/2)];
}

function estimateHorizonTicks(profile,tickTimes=[]) {
  const duration=Number(profile.duration);
  if(!Number.isFinite(duration)||duration<1)return null;
  if(profile.timeframeUnit==='Ticks')return Number.isInteger(duration)?duration:null;
  const seconds={Seconds:1,Minutes:60,Hours:3600,Days:86400}[profile.timeframeUnit];
  const interval=medianTickIntervalMs(tickTimes);
  if(!seconds||!interval)return null;
  return Math.ceil(duration*seconds*1000/interval);
}

/** First-passage barrier model. Tick durations only: seconds/minutes need timestamped tick-rate evidence. */
function touchPathStats(prices,profile,tickTimes=[]) {
  const horizon=estimateHorizonTicks(profile,tickTimes),barrier=Number(profile.barrier);
  if(!Number.isInteger(horizon)||horizon<1||horizon>400
    ||!Number.isFinite(barrier)||barrier===0)return null;
  const direction=barrier>0?1:-1,distance=Math.abs(barrier),hits=[];
  const startAt=Math.max(0,prices.length-500);
  for(let i=startAt;i+horizon<prices.length;i++){
    const start=prices[i],path=prices.slice(i+1,i+horizon+1);
    if(path.length!==horizon)continue;
    const touched=direction>0?Math.max(...path)-start>=distance:start-Math.min(...path)>=distance;
    hits.push(touched);
  }
  if(hits.length<50)return null;
  const hitCount=hits.filter(Boolean).length;
  const successCount=profile.option==='Touch'?hitCount:hits.length-hitCount;
  const rate=successCount/hits.length;
  return {
    horizonTicks:horizon,barrierDistance:distance,barrierDirection:direction>0?'up':'down',
    observations:hits.length,hitRate:hitCount/hits.length,successRate:rate,
    wilsonLower: wilsonLowerBound(successCount,hits.length),
    successCount
  };
}

/** Analysis Tool: breadth-first cross-market opportunity comparison. */
export function evaluateAnalysisTool(markets, profiles, { minObservations=80 } = {}) {
  const output=[];
  for (const market of markets || []) {
    const prices=finite(market.prices);
    if (!market.symbol || prices.length<minObservations || !market.lastLiveAt || Date.now()-market.lastLiveAt>5000) continue;
    for (const inputProfile of profiles || []) {
      const profile={
        ...inputProfile,
        learning:inputProfile.learningBySymbol?.[market.symbol]||inputProfile.learning||null,
        ...(inputProfile.tradeType==='Touch & No Touch'&&!inputProfile.barrier?{barrier:deriveTouchBarrier(prices)}:{}),
        ...(inputProfile.subTradeType==='Higher/Lower'&&!inputProfile.barrier?{barrier:deriveDirectionalBarrier(prices,inputProfile.option)}:{})
      };
      const gate=profileReady(profile); if(!gate.valid) continue;
      let evidence;
      if(profile.tradeType==='Digits') evidence=evaluateAnalysisDigitEvent(prices,profile,market.pipSize);
      else if(profile.tradeType==='Accumulators') evidence=accumulatorStats(prices);
      else if(profile.tradeType==='Touch & No Touch') evidence=touchPathStats(prices,profile,market.tickTimes);
      else if(profile.tradeType==='Multipliers') evidence=multiplierStats(prices,profile.option);
      else if(profile.tradeType==='Turbos') evidence=turboImpulseStats(prices,profile.option);
      else if(profile.tradeType==='Vanillas') evidence=vanillaExpiryStats(prices,profile,market.tickTimes);
      else {
        const f=directionalFeatures(prices),dir=optionDirection(profile.option);
        if(!dir) continue;
        const aligned=Math.sign(f.fastMean)*dir, trend=Math.sign(f.mediumMean)*dir;
        evidence={...f,aligned,trend,rangeExpansion:f.fastVol/Math.max(f.mediumVol,Number.EPSILON)};
      }
      if(!evidence) continue;
      const raw=profile.tradeType==='Digits'
        ? 35+Math.min(25,evidence.drift*300)+Math.min(15,evidence.edge*200)+Math.min(10,evidence.effectiveObservations/4)
        : profile.tradeType==='Accumulators'
          ? 35+evidence.stability*30+Math.max(0,20-evidence.breachCount*4)+Math.max(0,10-evidence.meanAbs*1000)
          : profile.tradeType==='Touch & No Touch'
            ? 25+Math.min(55,evidence.wilsonLower*70)+Math.min(15,evidence.observations/20)
          : profile.tradeType==='Multipliers'
            ? 25+evidence.alignedShare*35+Math.min(20,evidence.rewardRisk*5)+Math.max(0,20-Math.abs(evidence.volatilityRatio-1)*20)
          : profile.tradeType==='Turbos'
            ? 25+evidence.fastAligned*25+evidence.mediumAligned*20+Math.max(0,evidence.acceleration*100)+Math.max(0,10-Math.abs(evidence.volatilityRatio-1)*10)
          : profile.tradeType==='Vanillas'
            ? 25+Math.min(55,evidence.wilsonLower*65)+Math.min(15,evidence.observations/20)
            : 25+Math.max(0,evidence.aligned)*25+Math.max(0,evidence.trend)*20+
              Math.min(20,evidence.efficiency*25)+Math.min(10,Math.abs(evidence.rangeExpansion-1)*10);
      output.push(signal(TRADING_SYSTEMS.ANALYSIS_TOOL,market,profile,raw,
        'Analysis Tool cross-market comparison using a contract-specific first-passage model where applicable.',evidence));
    }
  }
  return output.sort((a,b)=>b.setupScore-a.setupScore);
}

/** Automated Bot: trend continuation with efficiency and volatility-regime gating. */
export function evaluateAutomatedBot(market, profile) {
  const prices=finite(market?.prices);
  if(!market?.symbol||prices.length<120) return null;
  profile=profile.tradeType==='Touch & No Touch'&&!profile.barrier
    ? {...profile,barrier:deriveTouchBarrier(prices)}
    : profile.subTradeType==='Higher/Lower'&&!profile.barrier
      ? {...profile,barrier:deriveDirectionalBarrier(prices,profile.option)} : profile;
  const gate=profileReady(profile); if(!gate.valid) return null;
  if(profile.tradeType==='Multipliers'){
    const e=multiplierStats(prices,profile.option);if(!e)return null;
    const score=25+e.alignedShare*35+Math.min(20,e.rewardRisk*5)+Math.max(0,20-Math.abs(e.volatilityRatio-1)*20);
    return signal(TRADING_SYSTEMS.AUTOMATED_BOT,market,profile,score,'Multiplier-specific directional persistence, adverse-excursion and volatility-risk model.',e);
  }
  if(profile.tradeType==='Turbos'){
    const e=turboImpulseStats(prices,profile.option);if(!e)return null;
    const score=20+e.fastAligned*30+e.mediumAligned*25+Math.max(0,e.acceleration*100)+Math.max(0,10-Math.abs(e.volatilityRatio-1)*10);
    return signal(TRADING_SYSTEMS.AUTOMATED_BOT,market,profile,score,'Turbo-specific short-horizon impulse and medium-horizon confirmation model.',e);
  }
  if(profile.tradeType==='Vanillas'){
    const e=vanillaExpiryStats(prices,profile,market.tickTimes);if(!e)return null;
    const score=25+Math.min(55,e.wilsonLower*70)+Math.min(15,e.observations/20)+e.recentAligned*5;
    return signal(TRADING_SYSTEMS.AUTOMATED_BOT,market,profile,score,'Vanilla expiry model estimates terminal direction using observed tick cadence and rolling expiry windows.',e);
  }
  if(profile.tradeType==='Touch & No Touch'){
    const e=touchPathStats(prices,profile,market.tickTimes);if(!e)return null;
    const score=25+Math.min(55,e.wilsonLower*70)+Math.min(15,e.observations/20);
    return signal(TRADING_SYSTEMS.AUTOMATED_BOT,market,profile,score,
      'Automated Bot first-passage model evaluates whether the signed barrier is reached within the selected tick horizon.',e);
  }
  if(profile.tradeType==='Accumulators'){
    const e=accumulatorStats(prices);
    const score=30+e.stability*35+Math.max(0,20-e.breachCount*4)+Math.max(0,15-e.meanAbs*1000);
    return signal(TRADING_SYSTEMS.AUTOMATED_BOT,market,profile,score,'Volatility-containment and range-survival accumulator model.',e);
  }
  if(profile.tradeType==='Digits'){
    const e=evaluateAutomatedDigitEvent(prices,profile,market.pipSize); if(!e)return null;
    const isOver = profile.subTradeType==='Over/Under' && profile.option==='Over';
    const score = isOver
      ? 30 + Math.min(40, Math.max(0,e.edge)*100)
        + Math.min(20, Math.max(0,e.confidenceLift)*100)
        + Math.min(10, e.transitionSamples/10)
      : 30+Math.min(35,(1-e.drift)*35)+Math.min(20,e.observations/10);
    return signal(TRADING_SYSTEMS.AUTOMATED_BOT,market,profile,score,
      isOver
        ? 'Over-only conditional digit model; requires positive lift and a conservative evidence bound.'
        : 'Automated Bot digit-distribution persistence model.',e);
  }
  const f=directionalFeatures(prices),dir=optionDirection(profile.option);
  if(!dir)return null;
  const aligned=Math.sign(f.fastMean)*dir, medium=Math.sign(f.mediumMean)*dir;
  const volatilityStable=f.fastVol/Math.max(f.mediumVol,Number.EPSILON);
  const score=25+Math.max(0,aligned)*25+Math.max(0,medium)*25+
    Math.min(20,f.efficiency*20)+Math.max(0,10-Math.abs(volatilityStable-1)*20);
  return signal(TRADING_SYSTEMS.AUTOMATED_BOT,market,profile,score,
    'Trend-continuation engine requiring aligned short/medium horizons and stable volatility.',f);
}

/** AutoD AI: opportunity-first shock/regime-change discovery across all markets. */
export function evaluateAutoDAI(markets, profiles, { minObservations=100 } = {}) {
  const candidates=[];
  for(const market of markets||[]){
    const prices=finite(market.prices);
    if(!market.symbol||prices.length<minObservations||!market.lastLiveAt||Date.now()-market.lastLiveAt>5000)continue;
    const f=directionalFeatures(prices);
    const shock=f.fastVol/Math.max(f.mediumVol,Number.EPSILON);
    const shift=Math.abs(f.fastMean-f.slowMean)/Math.max(f.vol,Number.EPSILON);
    const eventScore=Math.min(40,Math.abs(shock-1)*22)+Math.min(30,shift*12)+Math.min(20,f.efficiency*20);
    if(eventScore<12 && !(profiles||[]).some(profile=>['Accumulators','Vanillas','Digits'].includes(profile.tradeType)))continue;
    for(const profile of profiles||[]){
      const effectiveProfile={
        ...profile,
        learning:profile.learningBySymbol?.[market.symbol]||profile.learning||null,
        ...(profile.timingBySymbol?.[market.symbol]||{}),
        ...(profile.tradeType==='Touch & No Touch'&&!profile.barrier?{barrier:deriveTouchBarrier(prices)}:{}) ,
        ...(profile.subTradeType==='Higher/Lower'&&!profile.barrier?{barrier:deriveDirectionalBarrier(prices,profile.option)}:{})
      };
      if(eventScore<12&&!['Accumulators','Vanillas','Digits'].includes(effectiveProfile.tradeType))continue;
      const gate=profileReady(effectiveProfile);if(!gate.valid)continue;
      let evidence,score;
      if(effectiveProfile.tradeType==='Multipliers'){
        evidence=multiplierStats(prices,effectiveProfile.option);if(!evidence)continue;
        score=eventScore+evidence.alignedShare*25+Math.min(20,evidence.rewardRisk*4);
      }else if(effectiveProfile.tradeType==='Turbos'){
        evidence=turboImpulseStats(prices,effectiveProfile.option);if(!evidence)continue;
        score=eventScore+evidence.fastAligned*25+evidence.mediumAligned*15+Math.max(0,evidence.acceleration*80);
      }else if(effectiveProfile.tradeType==='Vanillas'){
        evidence=vanillaExpiryStats(prices,effectiveProfile,market.tickTimes);if(!evidence)continue;
        score=eventScore+Math.min(45,evidence.wilsonLower*55)+Math.min(15,evidence.observations/20);
      }else if(effectiveProfile.tradeType==='Touch & No Touch'){
        evidence=touchPathStats(prices,effectiveProfile,market.tickTimes);if(!evidence)continue;
        score=eventScore+Math.min(45,evidence.wilsonLower*55)+Math.min(15,evidence.observations/20);
      }else if(profile.tradeType==='Accumulators'){
        evidence=accumulatorStats(prices);
        score=25+evidence.stability*30+Math.max(0,20-evidence.breachCount*5)+Math.max(0,15-evidence.meanAbs*1000);
      }else if(profile.tradeType==='Digits'){
        evidence=evaluateAutoDDigitEvent(prices,profile,market.pipSize);if(!evidence)continue;
        score=eventScore+Math.min(20,evidence.drift*150);
      }else{
        const dir=optionDirection(profile.option);if(!dir)continue;
        const regimeDirection=Math.sign(f.fastMean-f.slowMean);
        evidence={...f,shock,shift,regimeDirection,aligned:regimeDirection*dir};
        score=eventScore+Math.max(0,evidence.aligned)*15;
      }
      candidates.push(signal(TRADING_SYSTEMS.AUTOD_AI,market,effectiveProfile,score,
        'Opportunity-first regime-shift detector; market identity is attached only after the event is detected.',evidence));
    }
  }
  return candidates.sort((a,b)=>b.setupScore-a.setupScore);
}

/** Denny Bots: selected-market contract-fit and entry-shape evaluation. */
export function evaluateDennyBots(market, profile) {
  const prices=finite(market?.prices);
  if(!market?.symbol||prices.length<60||!market.lastLiveAt||Date.now()-market.lastLiveAt>5000)return null;
  profile=profile.tradeType==='Touch & No Touch'&&!profile.barrier
    ? {...profile,barrier:deriveTouchBarrier(prices)}
    : profile.subTradeType==='Higher/Lower'&&!profile.barrier
      ? {...profile,barrier:deriveDirectionalBarrier(prices,profile.option)} : profile;
  const gate=profileReady(profile);if(!gate.valid)return null;
  if(profile.tradeType==='Multipliers'){
    const e=multiplierStats(prices,profile.option);if(!e)return null;
    const score=25+e.alignedShare*35+Math.min(20,e.rewardRisk*5)+Math.max(0,20-Math.abs(e.volatilityRatio-1)*20);
    return signal(TRADING_SYSTEMS.DENNY_BOTS,market,profile,score,'Denny Bots multiplier model weighs selected-market direction, adverse excursion and volatility risk.',e);
  }
  if(profile.tradeType==='Turbos'){
    const e=turboImpulseStats(prices,profile.option);if(!e)return null;
    const score=20+e.fastAligned*30+e.mediumAligned*25+Math.max(0,e.acceleration*100)+Math.max(0,10-Math.abs(e.volatilityRatio-1)*10);
    return signal(TRADING_SYSTEMS.DENNY_BOTS,market,profile,score,'Denny Bots turbo model evaluates impulse strength and reversal risk on the selected market.',e);
  }
  if(profile.tradeType==='Vanillas'){
    const e=vanillaExpiryStats(prices,profile,market.tickTimes);if(!e)return null;
    const score=30+Math.min(50,e.wilsonLower*60)+Math.min(15,e.observations/20)+e.recentAligned*5;
    return signal(TRADING_SYSTEMS.DENNY_BOTS,market,profile,score,'Denny Bots vanilla expiry model uses selected-market tick cadence and terminal-direction windows.',e);
  }
  if(profile.tradeType==='Touch & No Touch'){
    const e=touchPathStats(prices,profile,market.tickTimes);if(!e)return null;
    const score=30+Math.min(50,e.wilsonLower*60)+Math.min(15,e.observations/20);
    return signal(TRADING_SYSTEMS.DENNY_BOTS,market,profile,score,
      'Denny Bots selected-market first-passage model evaluates the signed barrier over the chosen tick horizon.',e);
  }
  if(profile.tradeType==='Accumulators'){
    const e=accumulatorStats(prices);
    const score=35+e.stability*30+Math.max(0,20-e.breachCount*4)+Math.max(0,15-e.meanAbs*1000);
    return signal(TRADING_SYSTEMS.DENNY_BOTS,market,profile,score,'Selected-market accumulator range-survival and volatility-stability model.',e);
  }
  if(profile.tradeType==='Digits'){
    const e=evaluateDennyDigitEvent(prices,profile,market.pipSize);if(!e)return null;
    const consistency=1-Math.min(1,e.drift);
    const score=35+consistency*30+Math.min(20,e.observations/15);
    return signal(TRADING_SYSTEMS.DENNY_BOTS,market,profile,score,
      'Denny Bots selected-market contract-fit and digit-pattern consistency model.',e);
  }
  const recent=prices.slice(-30),prior=prices.slice(-60,-30);
  const recentRange=Math.max(...recent)-Math.min(...recent);
  const priorRange=prior.length?Math.max(...prior)-Math.min(...prior):recentRange;
  const slope=recent.at(-1)-recent[0],dir=optionDirection(profile.option);
  if(!dir)return null;
  const alignment=Math.sign(slope)*dir;
  const stability=1-Math.min(1,Math.abs(recentRange-priorRange)/Math.max(priorRange,Number.EPSILON));
  const distance=profile.barrier?Math.abs(Number(profile.barrier)-prices.at(-1)):null;
  const evidence={slope,recentRange,priorRange,alignment,stability,barrierDistance:Number.isFinite(distance)?distance:null};
  const score=30+Math.max(0,alignment)*30+stability*25+(Number.isFinite(distance)?Math.min(15,distance/Math.max(recentRange,Number.EPSILON)*5):10);
  return signal(TRADING_SYSTEMS.DENNY_BOTS,market,profile,score,
    'Selected-market contract-fit model using local range stability and barrier geometry.',evidence);
}

export function evaluateIndependentSystem(systemId, input) {
  assertTradingSystem(systemId);
  if(systemId===TRADING_SYSTEMS.ANALYSIS_TOOL)return evaluateAnalysisTool(input.markets,input.profiles,input.options);
  if(systemId===TRADING_SYSTEMS.AUTOMATED_BOT)return evaluateAutomatedBot(input.market,input.profile);
  if(systemId===TRADING_SYSTEMS.AUTOD_AI)return evaluateAutoDAI(input.markets,input.profiles,input.options);
  return evaluateDennyBots(input.market,input.profile);
}
