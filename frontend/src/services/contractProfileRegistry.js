/**
 * Explicit mapping from app contract profiles to Deriv proposal contract codes.
 * Availability is never inferred from this registry: call contracts_for for the
 * exact underlying symbol, then request a proposal with the complete terms.
 */
export const CONTRACT_PROFILE_REGISTRY = Object.freeze({
  'Digits|Over/Under|Over': { contractType: 'DIGITOVER', barrierRequired: true },
  'Digits|Over/Under|Under': { contractType: 'DIGITUNDER', barrierRequired: true },
  'Digits|Matches/Differs|Matches': { contractType: 'DIGITMATCH', barrierRequired: true },
  'Digits|Matches/Differs|Differs': { contractType: 'DIGITDIFF' },
  'Digits|Even/Odd|Even': { contractType: 'DIGITEVEN' },
  'Digits|Even/Odd|Odd': { contractType: 'DIGITODD' },
  'Ups & Downs|Rise/Fall|Rise': { contractType: 'CALL' },
  'Ups & Downs|Rise/Fall|Fall': { contractType: 'PUT' },
  'Ups & Downs|Higher/Lower|Higher': { contractType: 'HIGHER', barrierRequired: true },
  'Ups & Downs|Higher/Lower|Lower': { contractType: 'LOWER', barrierRequired: true },
  'Touch & No Touch|Touch/No Touch|Touch': { contractType: 'ONETOUCH', barrierRequired: true },
  'Touch & No Touch|Touch/No Touch|No Touch': { contractType: 'NOTOUCH', barrierRequired: true },
  'Multipliers|Multipliers|Up': { contractType: 'MULTUP' },
  'Multipliers|Multipliers|Down': { contractType: 'MULTDOWN' },
  'Accumulators||Accumulate': { contractType: 'ACCU' },
  'Vanillas|Call/Put|Call': { contractType: 'VANILLALONGCALL' },
  'Vanillas|Call/Put|Put': { contractType: 'VANILLALONGPUT' },
  'Turbos|Turbos|Up': { contractType: 'TURBOSLONG' },
  'Turbos|Turbos|Down': { contractType: 'TURBOSSHORT' }
});

const keyOf = ({ tradeType, subTradeType = '', option } = {}) =>
  tradeType === 'Accumulators' && !subTradeType ? 'Accumulators||Accumulate' : [tradeType, subTradeType, option].join('|');

export function resolveDerivContractProfile(profile = {}) {
  const key = keyOf(profile);
  if (profile.option === 'Both') return { supported: false, reason: 'BOTH_IS_NOT_AN_EXECUTABLE_CONTRACT', key };
  const definition = CONTRACT_PROFILE_REGISTRY[key];
  if (!definition) return { supported: false, reason: 'UNMAPPED_CONTRACT_PROFILE', key };
  const missing = [];
  const effectiveBarrier = profile.barrier ?? profile.predictedDigit;
  if (definition.barrierRequired && (effectiveBarrier === undefined || effectiveBarrier === null || effectiveBarrier === '')) missing.push('barrier');
  if (definition.twoBarriersRequired && (!profile.barrier || !profile.barrier2)) missing.push('barrier and barrier2');
  if (missing.length) return { supported: false, reason: 'MISSING_REQUIRED_CONTRACT_TERMS', missing, key };
  return {
    supported: true, key, contractType: definition.contractType,
    ...(definition.barrierRequired ? { barrier: String(effectiveBarrier) } : {}),
    requiredTerms: Object.keys(definition).filter(name => name.endsWith('Required') && definition[name])
  };
}
