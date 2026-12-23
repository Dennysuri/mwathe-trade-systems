const STORAGE_KEY = 'mwathe:trade-history:v1'

export function getTradeHistory() {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]')
    return Array.isArray(value) ? value : []
  } catch { return [] }
}

export function recordTradeResult({ bot, accountId, accountType, contractId, market, contractType, option, stake, profit, currency = 'USD' }) {
  const result = {
    id: String(contractId || `${bot}-${Date.now()}`),
    timestamp: Date.now(), bot, accountId: String(accountId || ''), accountType: accountType || (/^VRTC/i.test(String(accountId || '')) ? 'demo' : 'real'),
    market: market || 'Unknown market', contractType: contractType || '', option: option || '',
    stake: Number(stake) || 0, profit: Number(profit) || 0,
    outcome: Number(profit) > 0 ? 'Won' : Number(profit) < 0 ? 'Lost' : 'Break-even', currency
  }
  const history = getTradeHistory()
  if (history.some(item => item.id === result.id)) return result
  const next = [result, ...history].slice(0, 2000)
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)) } catch {}
  window.dispatchEvent(new CustomEvent('mwathe:trade-history-updated'))
  return result
}
