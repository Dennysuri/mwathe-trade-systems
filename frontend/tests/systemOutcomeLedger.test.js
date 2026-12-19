import test from 'node:test';
import assert from 'node:assert/strict';
import { createSystemOutcomeLedger, claimContractSettlement, pruneExpiredSystemOutcomes } from '../src/services/systemOutcomeLedger.js';

class MemoryStorage {
  values=new Map();
  getItem(key){return this.values.get(key)??null}
  setItem(key,value){this.values.set(key,String(value))}
  removeItem(key){this.values.delete(key)}
  get length(){return this.values.size}
  key(index){return [...this.values.keys()][index] ?? null}
}
const profile={symbol:'R_10',tradeType:'Digits',subTradeType:'Matches/Differs',option:'Differs',predictedDigit:7,duration:1,timeframeUnit:'Ticks'};

test('outcome ledgers isolate systems and accounts even for identical contracts',()=>{
  const storage=new MemoryStorage();
  const automated=createSystemOutcomeLedger({systemId:'automated-bot',accountId:'VRTC100',storage});
  const autod=createSystemOutcomeLedger({systemId:'autod-ai',accountId:'VRTC100',storage});
  const otherAccount=createSystemOutcomeLedger({systemId:'automated-bot',accountId:'VRTC200',storage});
  automated.record(profile,{contractId:'c-1',profit:0.9,stake:1,askPrice:1,payout:1.9});
  autod.record(profile,{contractId:'c-2',profit:-1,stake:1,askPrice:1,payout:1.9});
  assert.equal(automated.summarize(profile).trades,1);
  assert.equal(automated.summarize(profile).wins,1);
  assert.equal(autod.summarize(profile).losses,1);
  assert.equal(otherAccount.summarize(profile).trades,0);
  assert.notEqual(automated.storageKey,autod.storageKey);
  assert.notEqual(automated.storageKey,otherAccount.storageKey);
});

test('duplicate settlements cannot be counted twice',()=>{
  const ledger=createSystemOutcomeLedger({systemId:'denny-bots',accountId:'VRTC300',storage:new MemoryStorage()});
  const first=ledger.record(profile,{contractId:'same-id',profit:0.8,stake:1});
  const second=ledger.record(profile,{contractId:'same-id',profit:0.8,stake:1});
  assert.equal(first.inserted,true);
  assert.equal(second.inserted,false);
  assert.equal(ledger.summarize(profile).trades,1);
});

test('profiles are separated by option, barrier, duration and timeframe',()=>{
  const ledger=createSystemOutcomeLedger({systemId:'analysis-tool',accountId:'VRTC400',storage:new MemoryStorage()});
  ledger.record(profile,{contractId:'a',profit:0.8,stake:1});
  assert.equal(ledger.summarize({...profile,option:'Matches'}).trades,0);
  assert.equal(ledger.summarize({...profile,duration:2}).trades,0);
  assert.equal(ledger.summarize({...profile,barrier:'7'}).trades,0);
});

test('invalid system identity and incomplete settlement fail closed',()=>{
  assert.throws(()=>createSystemOutcomeLedger({systemId:'shared-bot',accountId:'x',storage:new MemoryStorage()}));
  const ledger=createSystemOutcomeLedger({systemId:'analysis-tool',accountId:'VRTC500',storage:new MemoryStorage()});
  assert.throws(()=>ledger.record(profile,{profit:1,stake:1}));
  assert.throws(()=>ledger.record(profile,{contractId:'x',profit:1,stake:0}));
});

test('a broker contract final update can be claimed only once per session',()=>{
  const settled=new Set();
  assert.equal(claimContractSettlement(settled,'contract-123'),true);
  assert.equal(claimContractSettlement(settled,'contract-123'),false);
  assert.equal(claimContractSettlement(settled,'contract-456'),true);
  assert.equal(claimContractSettlement(settled,null),false);
  assert.equal(settled.size,2);
});

test('settled trade history is permanently pruned after 24 hours',()=>{
  const storage=new MemoryStorage();
  const ledger=createSystemOutcomeLedger({systemId:'automated-bot',accountId:'VRTC600',storage});
  const now=Date.now();
  ledger.record(profile,{contractId:'fresh',profit:0.8,stake:1,settledAt:now-23*60*60*1000});
  ledger.record(profile,{contractId:'expired',profit:-1,stake:1,settledAt:now-25*60*60*1000});
  const rows=pruneExpiredSystemOutcomes(storage);
  assert.equal(rows.length,1);
  assert.equal(rows[0].contractId,'fresh');
  assert.equal(JSON.parse(storage.getItem(ledger.storageKey)).length,1);
});
