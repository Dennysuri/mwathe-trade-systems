/**
 * After a loss, block that exact market/contract/direction setup until a
 * materially different setup is selected. A tick-count cooldown alone is not
 * sufficient evidence that the losing opportunity has changed.
 */
const setupKey = signal => [signal?.symbol || signal?.market || '', signal?.tradeType || '', signal?.subTradeType || '', signal?.option || '', signal?.barrier ?? signal?.predictedDigit ?? '', signal?.duration ?? '', signal?.timeframeUnit || ''].join('|');
export function createEntryExecutionGuard() { return { blockedSetup: null }; }
export function recordSettledSetup(guard, signal, liveTickCount, isWin) {
  if (!guard) return;
  const key = setupKey(signal);
  if (isWin) { if (guard.blockedSetup?.key === key) guard.blockedSetup = null; return; }
  guard.blockedSetup = { key, liveTickCount: Number(liveTickCount) || 0 };
}
export function shouldBlockRepeatedSetup(guard, signal) {
  const blocked = guard?.blockedSetup;
  // Do not release the same losing setup merely because three ticks elapsed.
  // A different market, contract, barrier, duration or direction is a new setup.
  return Boolean(blocked && blocked.key === setupKey(signal));
}
