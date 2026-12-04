// Contract-specific selectable timeframe units and allowed duration spaces.
// Deriv's proposal/contract availability response remains authoritative per market.
export const TIMEFRAME_RULES = {
  Digits: {
    'Over/Under': { units: ['Ticks'], defaultUnit: 'Ticks', min: 1, max: 10 },
    'Matches/Differs': { units: ['Ticks'], defaultUnit: 'Ticks', min: 1, max: 10 },
    'Even/Odd': { units: ['Ticks'], defaultUnit: 'Ticks', min: 1, max: 10 }
  },
  'Ups & Downs': {
    'Rise/Fall': { units: ['Ticks', 'Seconds', 'Minutes', 'Hours'], defaultUnit: 'Ticks', minMap: { Ticks: 1, Seconds: 15, Minutes: 1, Hours: 1 }, maxMap: { Ticks: 10, Seconds: 59, Minutes: 59, Hours: 23 } },
    'Higher/Lower': { units: ['Ticks', 'Seconds', 'Minutes', 'Hours'], defaultUnit: 'Ticks', minMap: { Ticks: 5, Seconds: 15, Minutes: 1, Hours: 1 }, maxMap: { Ticks: 10, Seconds: 59, Minutes: 59, Hours: 23 } }
  },
  'Touch & No Touch': {
    'Touch/No Touch': { units: ['Ticks', 'Minutes'], defaultUnit: 'Ticks', minMap: { Ticks: 5, Minutes: 2 }, maxMap: { Ticks: 10, Minutes: 59 } }
  },
  Multipliers: { Multipliers: { units: ['Auto'], defaultUnit: 'Auto', min: 1, max: 1, fixed: true } },
  Accumulators: { '': { units: ['Ticks'], defaultUnit: 'Ticks', min: 1, max: 85 } },
  Vanillas: { 'Call/Put': { units: ['Minutes', 'Hours'], defaultUnit: 'Minutes', minMap: { Minutes: 1, Hours: 1 }, maxMap: { Minutes: 59, Hours: 23 } } },
  Turbos: { Turbos: { units: ['Ticks', 'Seconds', 'Minutes', 'Hours'], defaultUnit: 'Ticks', minMap: { Ticks: 5, Seconds: 15, Minutes: 1, Hours: 1 }, maxMap: { Ticks: 10, Seconds: 59, Minutes: 59, Hours: 23 } } }
};

export function getTimeframeRule(tradeType, subTradeType = '') {
  return TIMEFRAME_RULES[tradeType]?.[subTradeType] || TIMEFRAME_RULES[tradeType]?.[''] || null;
}

export function getTimeframeBounds(rule, unit) {
  if (!rule || !rule.units.includes(unit)) return null;
  return {
    min: Number(rule.minMap?.[unit] ?? rule.min ?? 1),
    max: Number(rule.maxMap?.[unit] ?? rule.max ?? rule.min ?? 1)
  };
}
