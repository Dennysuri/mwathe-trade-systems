/** Block the exact setup that just lost until three additional live ticks arrive. */
const setupKey = signal => [signal?.symbol || signal?.market || '', signal?.tradeType || '', signal?.subTradeType || '', signal?.option || '', signal?.duration ?? '', signal?.timeframeUnit || ''].join('|');
export function createEntryExecutionGuard() { return { blockedSetup: null }; }
export function recordSettledSetup(guard, signal, liveTickCount, isWin) {
  if (!guard) return;
  const key = setupKey(signal);
  if (isWin) { if (guard.blockedSetup?.key === key) guard.blockedSetup = null; return; }
  guard.blockedSetup = { key, liveTickCount: Number(liveTickCount) || 0 };
}
export function shouldBlockRepeatedSetup(guard, signal, liveTickCount, requiredFreshTicks = 3) {
  const blocked = guard?.blockedSetup;
  if (!blocked || blocked.key !== setupKey(signal)) return false;
  if ((Number(liveTickCount) || 0) - blocked.liveTickCount >= requiredFreshTicks) { guard.blockedSetup = null; return false; }
  return true;
}
