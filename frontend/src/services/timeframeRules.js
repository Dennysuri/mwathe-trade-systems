// Canonical contract timeframe rules shared by every trading system.
export const TIMEFRAME_RULES = {
  Digits: { units: ['Ticks'], defaultUnit: 'Ticks', ranges: { Ticks: [1, 10] } },
  'Ups & Downs': { units: ['Ticks', 'Seconds', 'Minutes', 'Hours'], defaultUnit: 'Ticks', ranges: { Ticks: [5, 10], Seconds: [15, 59], Minutes: [1, 59], Hours: [1, 23] } },
  'Touch & No Touch': { units: ['Ticks', 'Minutes', 'Hours'], defaultUnit: 'Ticks', ranges: { Ticks: [5, 10], Minutes: [2, 59], Hours: [1, 23] } },
  Multipliers: { units: ['Auto'], defaultUnit: 'Auto', ranges: { Auto: [1, 1] }, fixed: true },
  Accumulators: { units: ['Ticks'], defaultUnit: 'Ticks', ranges: { Ticks: [1, 85] }, autoExit: true },
  Vanillas: { units: ['Minutes', 'Hours'], defaultUnit: 'Minutes', ranges: { Minutes: [1, 59], Hours: [1, 23] } },
  Turbos: { units: ['Ticks', 'Seconds', 'Minutes', 'Hours'], defaultUnit: 'Ticks', ranges: { Ticks: [5, 10], Seconds: [15, 59], Minutes: [1, 59], Hours: [1, 23] } }
};
export const getTimeframeRule = (tradeType, subTradeType) => {
  const rule = TIMEFRAME_RULES[tradeType];
  if (!rule) return null;
  if (tradeType === 'Ups & Downs' && subTradeType === 'Rise/Fall') return { ...rule, ranges: { ...rule.ranges, Ticks: [1, 10] } };
  return rule;
};
export const getTimeframeRange = (tradeType, unit, subTradeType) => getTimeframeRule(tradeType, subTradeType)?.ranges?.[unit] || null;
export const normalizeTimeframe = (tradeType, unit, value, subTradeType) => {
  const rule = getTimeframeRule(tradeType, subTradeType);
  if (!rule) throw new Error('Unsupported trade type timeframe.');
  const selectedUnit = rule.units.includes(unit) ? unit : rule.defaultUnit;
  const range = rule.ranges[selectedUnit];
  const duration = Math.max(range[0], Math.min(range[1], Math.trunc(Number(value) || range[0])));
  return { timeframeUnit: selectedUnit, duration, minDuration: range[0], maxDuration: range[1], autoExit: Boolean(rule.autoExit) };
};
export const isValidTimeframe = (tradeType, unit, value, subTradeType) => {
  const range = getTimeframeRange(tradeType, unit, subTradeType);
  const n = Number(value);
  return Boolean(range && Number.isInteger(n) && n >= range[0] && n <= range[1]);
};
