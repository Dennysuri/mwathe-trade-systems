/**
 * Contract-aware AUTO exit decisions shared by all trading bots.
 * Early sells are sent only when Deriv explicitly marks the contract sellable.
 */
export function evaluateAutoExit({ contract, sessionPL = 0, targetProfit = 0, stopLoss = 0 } = {}) {
  if (!contract || contract.is_sold || contract.is_expired || contract.is_open === 0 || contract.is_open === false) {
    return { action: 'settled', reason: 'contract-not-open', projectedPL: Number(sessionPL) || 0 };
  }

  const floatingPL = Number(contract.profit);
  const settledPL = Number(sessionPL);
  const target = Number(targetProfit);
  const lossLimit = Number(stopLoss);
  if (!Number.isFinite(floatingPL) || !Number.isFinite(settledPL)) {
    return { action: 'hold', reason: 'awaiting-valid-contract-value', projectedPL: null };
  }

  const projectedPL = Math.round((settledPL + floatingPL + Number.EPSILON) * 100) / 100;
  let reason = '';
  if (Number.isFinite(target) && target > 0 && projectedPL >= target) reason = 'target';
  else if (Number.isFinite(lossLimit) && lossLimit > 0 && projectedPL <= -lossLimit) reason = 'stop-loss';
  if (!reason) return { action: 'hold', reason: 'within-session-limits', projectedPL };

  if (contract.is_valid_to_sell !== 1 && contract.is_valid_to_sell !== true) {
    return { action: 'settle', reason: `${reason}-reached-contract-not-sellable`, projectedPL };
  }
  return { action: 'sell', reason, projectedPL, request: { sell: Number(contract.contract_id), price: 0 } };
}
