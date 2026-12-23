const STORAGE_KEY = 'mwathe:trade-history:v1'
const SETTINGS_KEY = 'mwathe:app-settings:v1'

function notifySettlement(result) {
  let settings = {}
  try { settings = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') } catch {}
  if (settings.sounds !== false) {
    try {
      const Audio = window.AudioContext || window.webkitAudioContext
      if (Audio) {
        const context = new Audio()
        const oscillator = context.createOscillator()
        const gain = context.createGain()
        oscillator.type = 'sine'
        oscillator.frequency.value = result.outcome === 'Won' ? 880 : 330
        gain.gain.value = 0.07
        oscillator.connect(gain); gain.connect(context.destination)
        oscillator.start(); oscillator.stop(context.currentTime + 0.22)
        oscillator.onended = () => context.close()
      }
    } catch {}
  }
  if (settings.visualAlerts !== false && 'Notification' in window && Notification.permission === 'granted') {
    try { new Notification(`Trade ${result.outcome}`, { body: `${result.bot}: ${result.market} · ${result.currency} ${result.profit.toFixed(2)}` }) } catch {}
  }
}

export function getTradeHistory() {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]')
    return Array.isArray(value) ? value : []
  } catch { return [] }
}

export function recordTradeResult({ bot, accountId, accountType, contractId, market, contractType, option, stake, profit, currency = 'USD' }) {
  const result = {
    id: `${bot}:${String(contractId || Date.now())}`,
    timestamp: Date.now(), bot, accountId: String(accountId || ''), accountType: accountType || (/^(VR|DOT)/i.test(String(accountId || '')) ? 'demo' : 'real'),
    market: market || 'Unknown market', contractType: contractType || '', option: option || '',
    stake: Number(stake) || 0, profit: Number(profit) || 0,
    outcome: Number(profit) > 0 ? 'Won' : Number(profit) < 0 ? 'Lost' : 'Break-even', currency
  }
  const history = getTradeHistory()
  if (history.some(item => item.id === result.id)) return result
  const next = [result, ...history].slice(0, 2000)
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)) } catch {}
  window.dispatchEvent(new CustomEvent('mwathe:trade-history-updated'))
  notifySettlement(result)
  return result
}
