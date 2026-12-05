/**
 * Deriv contract/quote validation primitives.
 *
 * These functions are intentionally strategy-agnostic. Each trading system
 * supplies its own signal and probability evidence; this module only checks
 * broker availability, quote integrity and payout arithmetic.
 */
export const DERIV_CONTRACT_VALIDATION_VERSION = '1';

const finitePositive = value => Number.isFinite(Number(value)) && Number(value) > 0;

export function readAvailableContractTypes(response) {
  const available = response?.contracts_for?.available
    ?? response?.available
    ?? response?.contracts_for?.contracts
    ?? [];
  if (!Array.isArray(available)) return [];
  return [...new Set(available
    .map(item => typeof item === 'string' ? item : item?.contract_type)
    .filter(value => typeof value === 'string' && value.length > 0))];
}

/**
 * Exact contract-type availability is checked per underlying symbol.
 * This is not a substitute for proposal validation: barriers and durations
 * must still be accepted by the broker's live proposal endpoint.
 */
export function validateContractAvailability({ response, contractType, symbol } = {}) {
  if (!symbol || typeof symbol !== 'string') {
    return { valid: false, reason: 'MISSING_UNDERLYING_SYMBOL' };
  }
  if (!contractType || typeof contractType !== 'string') {
    return { valid: false, reason: 'MISSING_CONTRACT_TYPE' };
  }
  if (response?.error) {
    return { valid: false, reason: 'CONTRACTS_FOR_ERROR', brokerMessage: response.error.message || 'Deriv rejected contracts_for.' };
  }
  const availableTypes = readAvailableContractTypes(response);
  if (!availableTypes.includes(contractType)) {
    return { valid: false, reason: 'CONTRACT_NOT_AVAILABLE_FOR_SYMBOL', symbol, contractType, availableTypes };
  }
  return { valid: true, reason: 'CONTRACT_TYPE_AVAILABLE', symbol, contractType };
}

/**
 * Validate the actual broker proposal before purchase. receivedAt is the local
 * receipt timestamp, not a broker field, so quote freshness is measured without
 * confusing contract start/expiry timestamps with quote creation time.
 */
export function validateProposalQuote(proposal, {
  receivedAt = Date.now(),
  now = Date.now(),
  maxAgeMs = 5000,
  expectedSymbol,
  expectedContractType
} = {}) {
  if (!proposal || proposal.error) {
    return { valid: false, reason: 'PROPOSAL_ERROR', brokerMessage: proposal?.error?.message || null };
  }
  const quote = proposal.proposal ?? proposal;
  const echo = proposal.echo_req ?? quote.echo_req ?? {};
  const id = quote.id;
  const ask = Number(quote.ask_price);
  const payout = Number(quote.payout);
  const symbol = echo.underlying_symbol ?? quote.underlying_symbol ?? quote.underlying;
  const contractType = echo.contract_type ?? quote.contract_type;
  const ageMs = now - Number(receivedAt);
  if (!id) return { valid: false, reason: 'MISSING_PROPOSAL_ID' };
  if (!finitePositive(ask) || !finitePositive(payout) || payout <= ask) {
    return { valid: false, reason: 'INVALID_PAYOUT_OR_ASK', askPrice: ask, payout };
  }
  if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > maxAgeMs) {
    return { valid: false, reason: 'STALE_PROPOSAL', ageMs, maxAgeMs };
  }
  if (expectedSymbol && !symbol) {
    return { valid: false, reason: 'PROPOSAL_SYMBOL_UNVERIFIED', expectedSymbol };
  }
  if (expectedSymbol && symbol !== expectedSymbol) {
    return { valid: false, reason: 'PROPOSAL_SYMBOL_MISMATCH', expectedSymbol, actualSymbol: symbol };
  }
  if (expectedContractType && !contractType) {
    return { valid: false, reason: 'PROPOSAL_CONTRACT_TYPE_UNVERIFIED', expectedContractType };
  }
  if (expectedContractType && contractType !== expectedContractType) {
    return { valid: false, reason: 'PROPOSAL_CONTRACT_TYPE_MISMATCH', expectedContractType, actualContractType: contractType };
  }
  return {
    valid: true,
    reason: 'FRESH_PROPOSAL',
    proposalId: String(id),
    askPrice: ask,
    payout,
    breakEvenProbability: ask / payout,
    ageMs,
    symbol: symbol || expectedSymbol || null,
    contractType: contractType || expectedContractType || null
  };
}

/**
 * Payout-adjusted expected value. probabilityLowerBound must come from
 * independently validated, out-of-sample evidence for this exact profile.
 * A heuristic score or point estimate is deliberately rejected.
 */
export function evaluatePayoutAdjustedEvidence({
  probabilityLowerBound,
  calibrated = false,
  sampleSize = 0,
  minimumSampleSize = 100,
  askPrice,
  payout,
  safetyMargin = 0
} = {}) {
  const ask = Number(askPrice);
  const totalPayout = Number(payout);
  const lower = Number(probabilityLowerBound);
  const n = Number(sampleSize);
  if (!calibrated) return { eligible: false, reason: 'PROBABILITY_NOT_CALIBRATED' };
  if (!Number.isFinite(n) || n < minimumSampleSize) {
    return { eligible: false, reason: 'INSUFFICIENT_VALIDATED_SAMPLE', sampleSize: n, minimumSampleSize };
  }
  if (!finitePositive(ask) || !finitePositive(totalPayout) || totalPayout <= ask) {
    return { eligible: false, reason: 'INVALID_PAYOUT_OR_ASK' };
  }
  if (!Number.isFinite(lower) || lower < 0 || lower > 1) {
    return { eligible: false, reason: 'INVALID_PROBABILITY_BOUND' };
  }
  const breakEvenProbability = ask / totalPayout;
  const expectedProfitAtLowerBound = lower * totalPayout - ask;
  const requiredProbability = breakEvenProbability + Math.max(0, Number(safetyMargin) || 0);
  const eligible = lower > requiredProbability && expectedProfitAtLowerBound > 0;
  return {
    eligible,
    reason: eligible ? 'POSITIVE_CONSERVATIVE_EXPECTANCY' : 'PAYOUT_EDGE_NOT_ESTABLISHED',
    probabilityLowerBound: lower,
    breakEvenProbability,
    requiredProbability,
    expectedProfitAtLowerBound,
    sampleSize: n
  };
}
