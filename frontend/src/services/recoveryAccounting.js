/**
 * Session-wide recovery accounting shared by normal and recovery phases.
 * The ledger tracks the cumulative gap, while the configured martingale alone
 * controls the next stake. The quote-derived full-recovery amount is diagnostic;
 * it must never silently override the user's multiplier.
 */
const roundMoney = value => Math.round((Number(value) + Number.EPSILON) * 100) / 100;

export function createRecoveryLedger(baseStake = 1) {
  return {
    baseStake: Math.max(0.01, Number(baseStake) || 1),
    idealProfit: 0,
    actualProfit: 0,
    deficit: 0,
    recoveryTrades: 0,
    settledTrades: 0,
    lastProfit: null
  };
}

export function recordRecoveryOutcome(ledger, {
  profit = 0,
  baseStakeWinProfit = 0
} = {}) {
  const current = ledger || createRecoveryLedger();
  const actual = Number(profit);
  const ideal = Number(baseStakeWinProfit);
  if (!Number.isFinite(actual) || !Number.isFinite(ideal) || ideal < 0) return current;
  const idealProfit = roundMoney(current.idealProfit + ideal);
  const actualProfit = roundMoney(current.actualProfit + actual);
  const deficit = roundMoney(Math.max(0, idealProfit - actualProfit));
  return {
    ...current,
    idealProfit,
    actualProfit,
    deficit,
    settledTrades: current.settledTrades + 1,
    recoveryTrades: deficit > 0 ? current.recoveryTrades + 1 : 0,
    lastProfit: actual
  };
}

/**
 * Apply the configured progression exactly:
 * - after a loss, multiply the previous stake;
 * - after a partial recovery win, retain the previous stake;
 * - once the cumulative deficit is recovered, return to base;
 * - never exceed the hard 3x base-stake ceiling.
 *
 * requiredStake is returned for diagnostics only. It is not allowed to
 * override martingaleFactor. If progression has already reached the cap and
 * another loss occurs, stop rather than silently placing a larger stake.
 */
export function nextRecoveryStake(ledger, {
  baseStake = ledger?.baseStake || 1,
  currentStake = baseStake,
  martingaleFactor = 1.5,
  netProfitPerUnit,
  maxMultiplier = 3
} = {}) {
  const base = Math.max(0.01, Number(baseStake) || 1);
  const deficit = Math.max(0, Number(ledger?.deficit) || 0);
  if (deficit <= 0.005) {
    return { allowed: true, recovered: true, stake: roundMoney(base), requiredStake: roundMoney(base), deficit: 0 };
  }

  const rate = Number(netProfitPerUnit);
  const factor = Math.min(3, Math.max(1, Number(martingaleFactor) || 1));
  const cap = roundMoney(base * Math.min(3, Math.max(1, Number(maxMultiplier) || 3)));
  if (!Number.isFinite(rate) || rate <= 0) {
    return { allowed: false, recovered: false, stake: null, requiredStake: Infinity, deficit, cap,
      reason: 'The quoted contract has no positive net winning return.' };
  }

  const requiredStake = roundMoney(deficit / rate);
  const rawCurrent = Math.max(base, Number(currentStake) || base);
  if (rawCurrent > cap + 0.005) {
    return { allowed: false, recovered: false, stake: null, requiredStake, deficit, cap,
      reason: 'The current recovery stake is already above the configured 3x ceiling.' };
  }

  const lastProfit = Number(ledger?.lastProfit);
  const progressedStake = lastProfit > 0 ? rawCurrent : rawCurrent * factor;
  if (lastProfit <= 0 && rawCurrent >= cap - 0.005) {
    return { allowed: false, recovered: false, stake: null, requiredStake, deficit, cap,
      reason: 'The 3x recovery ceiling has been reached after a loss.' };
  }

  const stake = roundMoney(Math.min(cap, progressedStake));
  if (!Number.isFinite(stake) || stake <= 0) {
    return { allowed: false, recovered: false, stake: null, requiredStake, deficit, cap,
      reason: 'The configured recovery progression produced an invalid stake.' };
  }
  return { allowed: true, recovered: false, stake, requiredStake, deficit, cap };
}
