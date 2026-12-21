import { useEffect, useState } from 'react'
import { Moon, Sun, Volume2, VolumeX, Wifi, WifiOff, RefreshCw, Contrast, Play } from 'lucide-react'
import { readPreferences, savePreferences, subscribePreferences, unlockNotificationAudio, playTradeResultSound } from '../services/appPreferences'
import TradeHistory from './TradeHistory'

export default function Settings({ isConnected = false, accountId = '', onDisconnect }) {
  const [preferences, setPreferences] = useState(() => readPreferences())
  useEffect(() => {
    const unsubscribe = subscribePreferences(setPreferences)
    const applyTheme = () => { document.documentElement.dataset.theme = readPreferences().theme }
    applyTheme()
    window.addEventListener('storage', applyTheme)
    return () => {
      unsubscribe()
      window.removeEventListener('storage', applyTheme)
    }
  }, [])

  const changeTheme = theme => {
    savePreferences({ theme })
    document.documentElement.dataset.theme = theme
  }
  const toggleSounds = async () => {
    const enabled = !preferences.soundsEnabled
    savePreferences({ soundsEnabled: enabled })
    if (enabled && await unlockNotificationAudio()) playTradeResultSound(1)
  }

  return (
    <div className="h-full overflow-y-auto p-4 space-y-4 text-mwathe-white">
      <div className="mb-4">
        <h2 className="text-2xl font-bold">Settings</h2>
        <p className="text-mwathe-gray text-sm">Preferences apply across the trading page and persist after reload.</p>
      </div>

      <section className="bg-mwathe-darkgray rounded-xl p-4 border border-gray-800">
        <div className="flex items-center gap-3 mb-3">
          {preferences.theme === 'dark' ? <Moon className="text-mwathe-skyblue" size={20}/> : preferences.theme === 'light' ? <Sun className="text-mwathe-orange" size={20}/> : <Contrast className="text-yellow-300" size={20}/>}
          <div><p className="font-medium text-sm">Display theme</p><p className="text-mwathe-gray text-xs">Changes the trading interface immediately.</p></div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {[
            { id: 'dark', label: 'Dark' },
            { id: 'light', label: 'Light' },
            { id: 'contrast', label: 'High contrast' },
          ].map(option => <button key={option.id} onClick={() => changeTheme(option.id)} aria-pressed={preferences.theme === option.id} className={`py-2 rounded-lg border text-xs font-bold ${preferences.theme === option.id ? 'border-mwathe-skyblue text-mwathe-skyblue bg-mwathe-black' : 'border-gray-700 text-mwathe-gray'}`}>{option.label}</button>)}
        </div>
      </section>

      <section className="bg-mwathe-darkgray rounded-xl p-4 border border-gray-800 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {preferences.soundsEnabled ? <Volume2 className="text-mwathe-green" size={20}/> : <VolumeX className="text-mwathe-gray" size={20}/>}
          <div><p className="font-medium text-sm">Trade result sounds</p><p className="text-mwathe-gray text-xs">A distinct sound plays when a trade settles as a win or loss.</p></div>
        </div>
        <button onClick={toggleSounds} aria-pressed={preferences.soundsEnabled} aria-label="Toggle trade result sounds" className={`w-12 h-6 rounded-full p-1 transition-colors shrink-0 ${preferences.soundsEnabled ? 'bg-mwathe-green' : 'bg-gray-600'}`}>
          <span className={`block w-4 h-4 bg-white rounded-full transition-transform ${preferences.soundsEnabled ? 'translate-x-6' : 'translate-x-0'}`}/>
        </button>
      </section>
      <section className="bg-mwathe-darkgray rounded-xl p-4 border border-gray-800">
        <p className="font-medium text-sm mb-2">Test notification sound</p>
        <p className="text-mwathe-gray text-xs mb-3">Tap to unlock audio and hear a sample win tone.</p>
        <button onClick={async () => { if (await unlockNotificationAudio()) playTradeResultSound(1) }} disabled={!preferences.soundsEnabled} className="rounded-lg border border-gray-700 px-3 py-2 text-xs font-bold text-mwathe-skyblue disabled:opacity-40 inline-flex items-center gap-2"><Play size={14}/> Play test sound</button>
      </section>

      <section className="bg-mwathe-darkgray rounded-xl p-4 border border-gray-800">
        <h3 className="font-semibold text-sm mb-3">Trade History</h3>
        <p className="text-mwathe-gray text-xs mb-3">Settled wins and losses from all trading systems, including stake and execution time.</p>
        <div className="h-[min(52vh,520px)] min-h-64 overflow-hidden rounded-lg">
          <TradeHistory />
        </div>
      </section>

      <section className="bg-mwathe-darkgray rounded-xl p-4 border border-gray-800">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {isConnected ? <Wifi className="text-mwathe-green" size={20}/> : <WifiOff className="text-red-500" size={20}/>}
            <div><p className="font-medium text-sm">Deriv connection</p><p className="text-mwathe-gray text-xs">{isConnected ? `Connected · ${accountId || 'Account active'}` : 'Disconnected'}</p></div>
          </div>
          <span className={`w-2.5 h-2.5 rounded-full ${isConnected ? 'bg-mwathe-green' : 'bg-red-500'}`}/>
        </div>
        <button onClick={onDisconnect} disabled={!isConnected || !onDisconnect} className="mt-3 w-full py-2 rounded-lg bg-mwathe-black border border-gray-700 text-mwathe-orange text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-40"><RefreshCw size={14}/> Disconnect Deriv account</button>
      </section>
    </div>
  )
}
