import { assertTradingSystem, createSystemStateNamespace } from './systemIntelligenceBoundary.js';

const MAX_ROWS = 10000;
const RETENTION_MS = 24 * 60 * 60 * 1000;
const keyFor = profile => [
  profile.symbol, profile.tradeType, profile.subTradeType || '', profile.option,
  profile.predictedDigit ?? 'na', profile.barrier ?? 'na', profile.barrier2 ?? 'na',
  profile.duration ?? 'na', profile.timeframeUnit ?? 'na',
  profile.multiplier ?? 'na', profile.growthRate ?? 'na'
].join('|');
const parseRows = value => {
  try { const rows=JSON.parse(value||'[]'); return Array.isArray(rows)?rows:[]; }
  catch { return []; }
};
const wilsonLower = (wins,n,z=1.96) => {
  if(!n)return null;
  const p=wins/n,z2=z*z,den=1+z2/n;
  const center=p+z2/(2*n);
  const spread=z*Math.sqrt(p*(1-p)/n+z2/(4*n*n));
  return Math.max(0,(center-spread)/den);
};

/**
 * An isolated settled-outcome ledger for one system and one Deriv account.
 * The caller must pass the immutable system identity with each outcome.
 */
export function createSystemOutcomeLedger({systemId,accountId,storage}={}) {
  assertTradingSystem(systemId);
  const namespace=createSystemStateNamespace(systemId,accountId);
  const store=storage || (typeof localStorage!=='undefined'?localStorage:null);
  if(!store) throw new Error('A persistent storage adapter is required for system learning.');
  const read=()=>{
    const stored=parseRows(store.getItem(namespace.outcomes));
    const cutoff=Date.now()-RETENTION_MS;
    const rows=stored.filter(row=>Number.isFinite(Number(row.settledAt))&&Number(row.settledAt)>=cutoff);
    if(rows.length!==stored.length) store.setItem(namespace.outcomes,JSON.stringify(rows.slice(-MAX_ROWS)));
    return rows;
  };
  const write=rows=>store.setItem(namespace.outcomes,JSON.stringify(rows.filter(row=>Number(row.settledAt)>=Date.now()-RETENTION_MS).slice(-MAX_ROWS)));
  return Object.freeze({
    systemId,accountId:String(accountId),storageKey:namespace.outcomes,
    record(profile,outcome={}){
      if(!profile?.symbol||!profile?.tradeType||!profile?.option)throw new TypeError('A complete market and contract profile is required.');
      const contractId=String(outcome.contractId||'');
      if(!contractId)throw new TypeError('A settled contract ID is required for an outcome record.');
      const profit=Number(outcome.profit),stake=Number(outcome.stake);
      const askPrice=Number(outcome.askPrice),payout=Number(outcome.payout);
      if(!Number.isFinite(profit)||!Number.isFinite(stake)||stake<=0)throw new TypeError('A finite settlement profit and positive stake are required.');
      const rows=read();
      if(rows.some(row=>row.contractId===contractId))return {inserted:false,reason:'DUPLICATE_CONTRACT_SETTLEMENT',summary:this.summarize(profile)};
      const row={
        systemId,accountId:String(accountId),profileKey:keyFor(profile),profile:{...profile},
        contractId,profit,stake,won:profit>0,
        askPrice:Number.isFinite(askPrice)&&askPrice>0?askPrice:null,
        payout:Number.isFinite(payout)&&payout>0?payout:null,
        settledAt:Number(outcome.settledAt)||Date.now()
      };
      rows.push(row);write(rows);
      return {inserted:true,summary:this.summarize(profile)};
    },
    summarize(profile){
      const key=keyFor(profile),rows=read().filter(row=>row.systemId===systemId&&row.accountId===String(accountId)&&row.profileKey===key);
      const wins=rows.filter(row=>row.won).length,trades=rows.length;
      const priced=rows.filter(row=>row.askPrice>0&&row.payout>row.askPrice);
      const breakEven=priced.length?Math.max(...priced.map(row=>row.askPrice/row.payout)):null;
      const lowerBound=wilsonLower(wins,trades);
      const recent=rows.slice(-50),recentWins=recent.filter(row=>row.won).length;
      return {
        systemId,accountId:String(accountId),profileKey:key,trades,wins,losses:trades-wins,
        winRate:trades?wins/trades:null,lowerBound,
        recentTrades:recent.length,recentWinRate:recent.length?recentWins/recent.length:null,
        netProfit:rows.reduce((sum,row)=>sum+row.profit,0),
        maximumObservedBreakEven:breakEven,
        quoteMatchedTrades:priced.length,
        recordsAreIndependentBySystemAndAccount:true
      };
    },
    list(){return read().filter(row=>row.systemId===systemId&&row.accountId===String(accountId));}
  });
}


/** Record one broker-confirmed settlement without allowing learning storage to interrupt execution. */
export function recordSystemOutcome({ systemId, accountId, profile, outcome } = {}) {
  try {
    if (!accountId || !outcome?.contractId) return { inserted:false, reason:'MISSING_ACCOUNT_OR_CONTRACT_ID' };
    return createSystemOutcomeLedger({ systemId, accountId }).record(profile, outcome);
  } catch (error) {
    return { inserted:false, reason:'LEARNING_RECORD_FAILED', error:error?.message || String(error) };
  }
}

/** Read only the history owned by one system/account. */
export function summarizeSystemOutcomes({ systemId, accountId, profile } = {}) {
  try {
    if (!accountId || !profile) return null;
    return createSystemOutcomeLedger({ systemId, accountId }).summarize(profile);
  } catch {
    return null;
  }
}

/** Claim a broker contract's final settlement once per running session. */

/** Permanently remove expired settled-trade rows from every system/account ledger. */
export function pruneExpiredSystemOutcomes(storage = (typeof localStorage !== 'undefined' ? localStorage : null)) {
  if (!storage) return [];
  const cutoff = Date.now() - RETENTION_MS;
  const active = [];
  const keys = [];
  const obsoleteMarketKeys = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key && key.startsWith('mwathe:') && key.endsWith(':outcomes:v1')) keys.push(key);
    if (key && (key.startsWith('mwathe:automated-history:v1:') || key === 'mwathe:automated-bot-logs:v1')) obsoleteMarketKeys.push(key);
  }
  // Remove legacy market-history caches and operational UI logs. Only settled
  // contract outcomes are retained as trade history.
  for (const key of obsoleteMarketKeys) storage.removeItem(key);
  for (const key of keys) {
    const rows = parseRows(storage.getItem(key));
    const fresh = rows.filter(row => Number.isFinite(Number(row.settledAt)) && Number(row.settledAt) >= cutoff);
    if (fresh.length !== rows.length) storage.setItem(key, JSON.stringify(fresh.slice(-MAX_ROWS)));
    active.push(...fresh);
  }
  return active.sort((a, b) => Number(b.settledAt) - Number(a.settledAt));
}

export function claimContractSettlement(settledIds, contractId) {
  if (!(settledIds instanceof Set) || contractId === null || contractId === undefined || String(contractId)==='') return false;
  const id=String(contractId);
  if(settledIds.has(id))return false;
  settledIds.add(id);
  return true;
}
