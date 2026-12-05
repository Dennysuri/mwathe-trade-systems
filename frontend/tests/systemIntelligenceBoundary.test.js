import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TRADING_SYSTEMS,
  assertTradingSystem,
  createSystemExecutionContext,
  createSystemStateNamespace,
  isContextOwnedBy
} from '../src/services/systemIntelligenceBoundary.js';

test('each trading system receives a distinct persistence namespace', () => {
  const accountId = 'VRTC12345';
  const namespaces = Object.values(TRADING_SYSTEMS).map(id => createSystemStateNamespace(id, accountId));
  const roots = namespaces.map(item => item.root);
  assert.equal(new Set(roots).size, 4);
  for (const key of ['session', 'strategy', 'learning', 'predictions', 'recovery', 'outcomes']) {
    assert.equal(new Set(namespaces.map(item => item[key])).size, 4);
  }
});

test('system state is also isolated between accounts', () => {
  const first = createSystemStateNamespace(TRADING_SYSTEMS.AUTOD_AI, 'DEMO-1');
  const second = createSystemStateNamespace(TRADING_SYSTEMS.AUTOD_AI, 'REAL-1');
  assert.notEqual(first.learning, second.learning);
  assert.notEqual(first.recovery, second.recovery);
});

test('execution context is immutable and cannot be consumed by another system', () => {
  const context = createSystemExecutionContext({
    systemId: TRADING_SYSTEMS.AUTOD_AI,
    accountId: 'DEMO-1',
    sessionId: 'session-1',
    modelVersion: 'autod-v1'
  });
  assert.equal(Object.isFrozen(context), true);
  assert.equal(isContextOwnedBy(context, TRADING_SYSTEMS.AUTOD_AI, 'DEMO-1'), true);
  assert.equal(isContextOwnedBy(context, TRADING_SYSTEMS.AUTOMATED_BOT, 'DEMO-1'), false);
  assert.equal(isContextOwnedBy(context, TRADING_SYSTEMS.AUTOD_AI, 'REAL-1'), false);
});

test('unknown systems and missing identity fields fail closed', () => {
  assert.throws(() => assertTradingSystem('one-engine-four-skins'), /Unknown trading system/);
  assert.throws(() => createSystemStateNamespace(TRADING_SYSTEMS.DENNY_BOTS, ''), /accountId is required/);
  assert.throws(() => createSystemExecutionContext({
    systemId: TRADING_SYSTEMS.ANALYSIS_TOOL,
    accountId: 'DEMO-1',
    sessionId: '',
    modelVersion: 'analysis-v1'
  }), /sessionId is required/);
});
