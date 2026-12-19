const SETTINGS_KEY = 'mwathe:app-preferences:v1'
const HISTORY_KEY = 'mwathe:trade-results:v1'
const HISTORY_EVENT = 'mwathe:trade-result-added'
const SETTINGS_EVENT = 'mwathe:preferences-changed'

export const DEFAULT_PREFERENCES = { theme: 'dark', soundsEnabled: true }

export function readPreferences() {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')
    return { ...DEFAULT_PREFERENCES, ...saved, theme: ['dark', 'light', 'contrast'].includes(saved.theme) ? saved.theme : 'dark', soundsEnabled: saved.soundsEnabled !== false }
  } catch { return DEFAULT_PREFERENCES }
}

export function savePreferences(patch) {
  const next = { ...readPreferences(), ...patch }
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(next)) } catch {}
  window.dispatchEvent(new CustomEvent(SETTINGS_EVENT, { detail: next }))
  return next
}

export function subscribePreferences(callback) {
  const handler = event => callback(event.detail || readPreferences())
  window.addEventListener(SETTINGS_EVENT, handler)
  return () => window.removeEventListener(SETTINGS_EVENT, handler)
}

export function readTradeResults() {
  try {
    const value = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]')
    return Array.isArray(value) ? value : []
  } catch { return [] }
}

export function recordTradeResult({ system, contractId, stake, profit, currency = 'USD', executedAt, settledAt, market, contract }) {
  const amount = Number(stake), pnl = Number(profit)
  if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(pnl)) return null
  const item = {
    id: String(contractId || `${system}-${executedAt || Date.now()}`),
    system, contractId: contractId ? String(contractId) : '',
    stake: amount, currency, profit: pnl, outcome: pnl > 0 ? 'WIN' : 'LOSS',
    executedAt: Number(executedAt) || Date.now(), settledAt: Number(settledAt) || Date.now(),
    market: market || '—', contract: contract || '—'
  }
  const all = readTradeResults()
  if (all.some(row => row.id === item.id)) return null
  const next = [item, ...all].slice(0, 2000)
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(next)) } catch {}
  window.dispatchEvent(new CustomEvent(HISTORY_EVENT, { detail: item }))
  return item
}

export function subscribeTradeResults(callback) {
  const handler = event => callback(event.detail)
  window.addEventListener(HISTORY_EVENT, handler)
  return () => window.removeEventListener(HISTORY_EVENT, handler)
}

let audioContext
function getAudioContext() {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext
  if (!AudioContextClass) return null
  if (!audioContext) audioContext = new AudioContextClass()
  if (audioContext.state === 'suspended') audioContext.resume().catch(() => {})
  return audioContext
}

export function unlockNotificationAudio() {
  const context = getAudioContext()
  if (!context) return Promise.resolve(false)
  try {
    const oscillator = context.createOscillator()
    const gain = context.createGain()
    gain.gain.setValueAtTime(0.0001, context.currentTime)
    oscillator.connect(gain); gain.connect(context.destination)
    oscillator.start(); oscillator.stop(context.currentTime + 0.015)
    return context.resume().then(() => context.state === 'running').catch(() => false)
  } catch { return Promise.resolve(false) }
}

export function playTradeResultSound(profit) {
  if (!readPreferences().soundsEnabled) return false
  const context = getAudioContext()
  if (!context || context.state !== 'running') return false
  const win = Number(profit) > 0
  const frequencies = win ? [880, 1174.66] : [440, 293.66]
  try {
    frequencies.forEach((frequency, index) => {
      const oscillator = context.createOscillator()
      const gain = context.createGain()
      const start = context.currentTime + index * 0.13
      oscillator.type = 'sine'
      oscillator.frequency.setValueAtTime(frequency, start)
      gain.gain.setValueAtTime(0.0001, start)
      gain.gain.exponentialRampToValueAtTime(0.12, start + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.18)
      oscillator.connect(gain); gain.connect(context.destination)
      oscillator.start(start); oscillator.stop(start + 0.2)
    })
    return true
  } catch { return false }
}

export const TRADE_HISTORY_KEY = HISTORY_KEY
export const TRADE_HISTORY_EVENT = HISTORY_EVENT
