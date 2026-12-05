/**
 * Independent system identity and state boundaries.
 *
 * Shared transport/data infrastructure is permitted. Strategy state, learning
 * records, sessions and adaptive decisions must always be scoped to one system.
 * This module deliberately contains no strategy logic and no mutable global state.
 */
export const TRADING_SYSTEMS = Object.freeze({
  ANALYSIS_TOOL: 'analysis-tool',
  AUTOMATED_BOT: 'automated-bot',
  AUTOD_AI: 'autod-ai',
  DENNY_BOTS: 'denny-bots'
});

const SYSTEM_IDS = new Set(Object.values(TRADING_SYSTEMS));

function normalizePart(value, label) {
  const normalized = String(value ?? '').trim();
  if (!normalized) throw new TypeError(`${label} is required to isolate trading state.`);
  return encodeURIComponent(normalized);
}

export function assertTradingSystem(systemId) {
  if (!SYSTEM_IDS.has(systemId)) {
    throw new TypeError(`Unknown trading system: ${String(systemId)}`);
  }
  return systemId;
}

/**
 * Produces non-overlapping persistence namespaces for a system/account pair.
 * Callers must use these keys for that system's own model/session data; never
 * fall back to a shared cross-system key.
 */
export function createSystemStateNamespace(systemId, accountId) {
  const system = assertTradingSystem(systemId);
  const account = normalizePart(accountId, 'accountId');
  const root = `mwathe:${system}:account:${account}`;
  return Object.freeze({
    systemId: system,
    accountId: String(accountId),
    root,
    session: `${root}:session:v1`,
    strategy: `${root}:strategy:v1`,
    learning: `${root}:learning:v1`,
    predictions: `${root}:predictions:v1`,
    recovery: `${root}:recovery:v1`,
    outcomes: `${root}:outcomes:v1`
  });
}

/**
 * Immutable identity attached to every signal, prediction and execution intent.
 * It prevents a signal or model update from being silently consumed by another
 * bot even when both systems observe the same market tick.
 */
export function createSystemExecutionContext({ systemId, accountId, sessionId, modelVersion }) {
  const namespace = createSystemStateNamespace(systemId, accountId);
  return Object.freeze({
    systemId: namespace.systemId,
    accountId: namespace.accountId,
    sessionId: normalizePart(sessionId, 'sessionId'),
    modelVersion: normalizePart(modelVersion, 'modelVersion'),
    namespace
  });
}

export function isContextOwnedBy(context, systemId, accountId) {
  if (!context || !SYSTEM_IDS.has(systemId)) return false;
  return context.systemId === systemId
    && String(context.accountId) === String(accountId ?? '');
}
