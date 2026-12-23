// Shared, deterministic Deriv contract and risk helpers. No order is sent from this module.
export const VOLATILITY_MARKETS = [
  ['Volatility 10 (1s) Index','1HZ10V'],['Volatility 10 Index','R_10'],['Volatility 15 (1s) Index','1HZ15V'],
  ['Volatility 25 (1s) Index','1HZ25V'],['Volatility 25 Index','R_25'],['Volatility 30 (1s) Index','1HZ30V'],
  ['Volatility 50 (1s) Index','1HZ50V'],['Volatility 50 Index','R_50'],['Volatility 75 (1s) Index','1HZ75V'],
  ['Volatility 75 Index','R_75'],['Volatility 90 (1s) Index','1HZ90V'],['Volatility 100 (1s) Index','1HZ100V'],
  ['Volatility 100 Index','R_100']
];
export const MARKET_SYMBOLS = [...new Set(VOLATILITY_MARKETS.map(([,symbol])=>symbol))];
export const SYMBOL_BY_MARKET = Object.fromEntries(VOLATILITY_MARKETS);

export function getContractIntent(signal) {
  if (!signal || !signal.tradeType || !signal.option || signal.option === 'Both') return null;
  const {tradeType,subTradeType,option}=signal;
  if (tradeType==='Digits') {
    if (subTradeType==='Over/Under') return {contract_type:option==='Over'?'DIGITOVER':'DIGITUNDER',barrier:String(signal.predictedDigit ?? signal.barrier ?? '')};
    if (subTradeType==='Matches/Differs') return option==='Matches' ? {contract_type:'DIGITMATCH',barrier:String(signal.predictedDigit ?? signal.barrier ?? '')} : {contract_type:'DIGITDIFF'};
    if (subTradeType==='Even/Odd') return {contract_type:option==='Even'?'DIGITEVEN':'DIGITODD'};
  }
  if (tradeType==='Ups & Downs') {
    if (subTradeType==='Rise/Fall') return {contract_type:option==='Rise'?'CALL':'PUT'};
    if (subTradeType==='Higher/Lower') return {contract_type:option==='Higher'?'HIGHER':'LOWER',barrier:String(signal.barrier ?? '')};
  }
  if (tradeType==='Touch & No Touch') return {contract_type:option==='Touch'?'ONETOUCH':'NOTOUCH',barrier:String(signal.barrier ?? '')};
  if (tradeType==='Multipliers') return {contract_type:option==='Up'?'MULTUP':'MULTDOWN',multiplier:Number(signal.multiplier || 100)};
  if (tradeType==='Accumulators') return {contract_type:'ACCU',growth_rate:Number(signal.growthRate || 0.01)};
  if (tradeType==='Vanillas' && subTradeType==='Call/Put') return {contract_type:option==='Call'?'VANILLALONGCALL':'VANILLALONGPUT'};
  if (tradeType==='Turbos' && subTradeType==='Turbos') return {contract_type:option==='Up'?'TURBOSLONG':'TURBOSSHORT',barrier:String(signal.barrier ?? '')};
  return null;
}

export function buildProposal(signal, stake, currency='USD') {
  const intent=getContractIntent(signal);
  if (!intent || !signal.symbol || !Number.isFinite(Number(stake)) || Number(stake)<=0) throw new Error('Signal is incomplete or its contract mapping is unsupported.');
  const request={proposal:1,amount:Number(stake),basis:'stake',currency,underlying_symbol:signal.symbol,...intent};
  // Deriv Touch/No Touch barrier offsets accept at most two decimal places.
  // Normalize here so standalone and Analysis Tool connected signals use the same valid format.
  if (intent.contract_type === 'ONETOUCH' || intent.contract_type === 'NOTOUCH') {
    const rawBarrier = String(intent.barrier ?? '').trim();
    const numericOffset = Number(rawBarrier);
    if (!rawBarrier || !Number.isFinite(numericOffset) || numericOffset === 0) {
      throw new Error('Touch/No Touch requires a non-zero numeric barrier offset. No trade was sent.');
    }
    const sign = rawBarrier.startsWith('-') ? '-' : '+';
    request.barrier = sign + Math.max(0.01, Math.abs(numericOffset)).toFixed(2);
  }
  if (intent.barrier==='') throw new Error('This contract requires an explicit barrier; no trade was sent.');
  if (signal.tradeType==='Accumulators') {
    // ACCU contracts are not fixed-duration contracts. Deriv determines their
    // lifetime from price remaining inside the accumulator range; sending
    // duration/date_expiry causes InvalidExpiry. Keep only ACCU-supported fields.
    delete request.duration; delete request.duration_unit; delete request.date_expiry;
    const takeProfit=Number(signal.takeProfit), stopLoss=Number(signal.contractStopLoss);
    if (takeProfit > 0 && stopLoss > 0) request.limit_order={take_profit:takeProfit,stop_loss:stopLoss};
  } else if (signal.tradeType==='Multipliers') {
    const takeProfit=Number(signal.takeProfit), stopLoss=Number(signal.contractStopLoss);
    if (takeProfit > 0 && stopLoss > 0) request.limit_order={take_profit:takeProfit,stop_loss:stopLoss};
  } else if (signal.tradeType==='Vanillas') {
    const expiry=Number(signal.expiryEpoch);
    if (!Number.isFinite(expiry) || expiry<=Math.floor(Date.now()/1000)) throw new Error('Vanilla signal has no valid future expiry.');
    // Deriv Vanilla options require exactly one strike barrier. Use the signal's
    // analyzed strike when present; otherwise use the documented at-the-money
    // strike, not an empty value or a two-barrier payload.
    const rawStrike = String(signal.barrier ?? '').trim() || '+0.00';
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(rawStrike)) {
      throw new Error('Vanilla options require one numeric strike barrier. No trade was sent.');
    }
    request.barrier = rawStrike.startsWith('+') || rawStrike.startsWith('-') ? rawStrike : `+${rawStrike}`;
    // Deriv requires date_expiry as a whole Unix timestamp in seconds.
    // Standalone signals can contain fractional seconds because they are built from Date.now().
    request.date_expiry=Math.ceil(expiry);
  } else {
    const unitMap={Ticks:'t',Seconds:'s',Minutes:'m',Hours:'h',Days:'d'};
    const unit=unitMap[signal.timeframeUnit];
    if (!unit || !Number.isInteger(Number(signal.duration)) || Number(signal.duration)<1) throw new Error('Signal duration is invalid.');
    request.duration=Number(signal.duration); request.duration_unit=unit;
  }
  return request;
}

export function isFreshSignal(signal, now=Date.now()) {
  const ts=Number(signal?.timestamp || signal?.createdAt || 0);
  return Boolean(signal?.id && signal?.symbol && ts>0 && now-ts>=0 && now-ts<=15000 && signal.option!=='Both' && signal.source==='analysis-tool-live');
}

export function boundedNextStake(baseStake,currentStake,martingaleFactor,lossesInRow=0,maxMultiplier=3) {
  const base=Math.max(0,Number(baseStake)||0);
  if (!base || lossesInRow>=5) return base;
  const factor=Math.min(3,Math.max(1,Number(martingaleFactor)||1));
  return Math.min(base*maxMultiplier,Math.max(base,Number(currentStake)||base)*factor);
}
