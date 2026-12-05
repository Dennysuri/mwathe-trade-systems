/**
 * Explicit mapping from app contract profiles to Deriv proposal contract codes.
 * Availability is never inferred from this registry: call contracts_for for the
 * exact underlying symbol, then request a proposal with the complete terms.
 */
export const CONTRACT_PROFILE_REGISTRY = Object.freeze({
  'Digits|Over/Under|Over': { contractType: 'DIGITOVER', barrierRequired: true },
  'Digits|Over/Under|Under': { contractType: 'DIGITUNDER', barrierRequired: true },
  'Digits|Matches/Differs|Matches': { contractType: 'DIGITMATCH', barrierRequired: true },
  'Digits|Matches/Differs|Differs': { contractType: 'DIGITDIFF', barrierRequired: true },
  'Digits|Even/Odd|Even': { contractType: 'DIGITEVEN' },
  'Digits|Even/Odd|Odd': { contractType: 'DIGITODD' },
  'Ups & Downs|Rise/Fall|Rise': { contractType: 'UPORDOWN', contractOption: 'CALL' },
  'Ups & Downs|Rise/Fall|Fall': { contractType: 'UPORDOWN', contractOption: 'PUT' },
  'Ups & Downs|Higher/Lower|Higher': { contractType: 'HIGHER', barrierRequired: true },
  'Ups & Downs|Higher/Lower|Lower': { contractType: 'LOWER', barrierRequired: true },
  'Touch & No Touch|Touch/No Touch|Touch': { contractType: 'ONETOUCH', barrierRequired: true },
  'Touch & No Touch|Touch/No Touch|No Touch': { contractType: 'NOTOUCH', barrierRequired: true },
  'Multipliers|Multipliers|Up': { contractType: 'MULTUP', multiplierRequired: true },
  'Multipliers|Multipliers|Down': { contractType: 'MULTDOWN', multiplierRequired: true },
  'Accumulators||Accumulate': { contractType: 'ACCU', growthRateRequired: true },
  'Vanillas|Call/Put|Call': { contractType: 'VANILLALONGCALL' },
  'Vanillas|Call/Put|Put': { contractType: 'VANILLALONGPUT' },
  'Turbos|Turbos|Up': { contractType: 'TURBOSLONG' },
  'Turbos|Turbos|Down': { contractType: 'TURBOSSHORT' },
  'In/Out|Ends Between': { contractType: 'EXPIRYRANGE', twoBarriersRequired: true },
  'In/Out|Ends Outside': { contractType: 'EXPIRYMISSE', twoBarriersRequired: true },
  'Asians|Asian Rise': { contractType: 'ASIANU' },
  'Asians|Asian Fall': { contractType: 'ASIAND' },
  'Reset Call/Put|Reset Call': { contractType: 'RESETCALL' },
  'Reset Call/Put|Reset Put': { contractType: 'RESETPUT' },
  'High/Low Ticks|High': { contractType: 'TICKHIGH', selectedTickRequired: true },
  'High/Low Ticks|Low': { contractType: 'TICKLOW', selectedTickRequired: true },
  'Only Ups/Only Downs|Only Ups': { contractType: 'RUNHIGH' },
  'Only Ups/Only Downs|Only Downs': { contractType: 'RUNLOW' }
});

const keyOf = ({ tradeType, subTradeType = '', option } = {}) =>
  [tradeType, subTradeType, option].join('|');

export function resolveDerivContractProfile(profile = {}) {
  const key = keyOf(profile);
  const definition = CONTRACT_PROFILE_REGISTRY[key];
  if (!definition) return { supported: false, reason: 'UNMAPPED_CONTRACT_PROFILE', key };
  const missing = [];
  const effectiveBarrier = profile.barrier ?? profile.predictedDigit;
  if (definition.barrierRequired && (effectiveBarrier === undefined || effectiveBarrier === null || effectiveBarrier === '')) missing.push('barrier');
  if (definition.twoBarriersRequired && (!profile.barrier || !profile.barrier2)) missing.push('barrier and barrier2');
  if (definition.multiplierRequired && !(Number(profile.multiplier) > 0)) missing.push('multiplier');
  if (definition.growthRateRequired && !(Number(profile.growthRate) > 0)) missing.push('growthRate');
  if (definition.selectedTickRequired && !(Number.isInteger(Number(profile.selectedTick)) && Number(profile.selectedTick) > 0)) missing.push('selectedTick');
  if (missing.length) return { supported: false, reason: 'MISSING_REQUIRED_CONTRACT_TERMS', missing, key };
  return {
    supported: true, key, contractType: definition.contractType,
    ...(definition.contractOption ? { contractOption: definition.contractOption } : {}),
    ...(definition.barrierRequired ? { barrier: String(effectiveBarrier) } : {}),
    requiredTerms: Object.keys(definition).filter(name => name.endsWith('Required') && definition[name])
  };
}
