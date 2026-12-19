import { useEffect, useState } from 'react'
import { Moon, Sun, Volume2, VolumeX, Wifi, WifiOff, RefreshCw, History, Clock } from 'lucide-react'
import { pruneExpiredSystemOutcomes } from '../services/systemOutcomeLedger.js'

export default function Settings() {
  const [isDarkMode, setIsDarkMode] = useState(true)
  const [soundsEnabled, setSoundsEnabled] = useState(true)
  const [isConnected, setIsConnected] = useState(true)
  const [tradeHistory, setTradeHistory] = useState([])

  useEffect(() => {
    const refreshHistory = () => setTradeHistory(pruneExpiredSystemOutcomes())
    refreshHistory()
    const historyRefresh = window.setInterval(refreshHistory, 5000)
    const handleStorage = event => {
      if (!event.key || event.key.endsWith(':outcomes:v1')) refreshHistory()
    }
    window.addEventListener('storage', handleStorage)
    return () => {
      window.clearInterval(historyRefresh)
      window.removeEventListener('storage', handleStorage)
    }
  }, [])

  const money = value => `${Number(value) >= 0 ? '+' : '-'}$${Math.abs(Number(value) || 0).toFixed(2)}`

  return (
    <div className="p-4 space-y-4 overflow-y-auto h-full">
      <div className="mb-4">
        <h2 className="text-2xl font-bold text-mwathe-white">Settings</h2>
        <p className="text-mwathe-gray text-sm">Configure your trading environment</p>
      </div>

      <div className="bg-mwathe-darkgray rounded-xl p-4 border border-gray-800 flex items-center justify-between">
        <div className="flex items-center gap-3">
          {isDarkMode ? <Moon className="text-mwathe-skyblue" size={20} /> : <Sun className="text-mwathe-orange" size={20} />}
          <div><p className="text-mwathe-white font-medium text-sm">Display Mode</p><p className="text-mwathe-gray text-xs">{isDarkMode ? 'Dark Mode' : 'Light Mode'}</p></div>
        </div>
        <button onClick={() => setIsDarkMode(!isDarkMode)} className={`w-12 h-6 rounded-full p-1 transition-colors ${isDarkMode ? 'bg-mwathe-green' : 'bg-gray-600'}`}>
          <div className={`w-4 h-4 bg-white rounded-full transition-transform ${isDarkMode ? 'translate-x-6' : 'translate-x-0'}`}></div>
        </button>
      </div>

      <div className="bg-mwathe-darkgray rounded-xl p-4 border border-gray-800 flex items-center justify-between">
        <div className="flex items-center gap-3">
          {soundsEnabled ? <Volume2 className="text-mwathe-green" size={20} /> : <VolumeX className="text-mwathe-gray" size={20} />}
          <div><p className="text-mwathe-white font-medium text-sm">Notification Sounds</p><p className="text-mwathe-gray text-xs">Won, Lost, Target, Stop Loss</p></div>
        </div>
        <button onClick={() => setSoundsEnabled(!soundsEnabled)} className={`w-12 h-6 rounded-full p-1 transition-colors ${soundsEnabled ? 'bg-mwathe-green' : 'bg-gray-600'}`}>
          <div className={`w-4 h-4 bg-white rounded-full transition-transform ${soundsEnabled ? 'translate-x-6' : 'translate-x-0'}`}></div>
        </button>
      </div>

      <div className="bg-mwathe-darkgray rounded-xl p-4 border border-gray-800">
        <p className="text-mwathe-white font-medium text-sm mb-3">Chart Theme</p>
        <div className="grid grid-cols-3 gap-2">
          <button className="py-2 rounded-lg bg-mwathe-black border border-mwathe-skyblue text-mwathe-skyblue text-xs font-bold">Dark</button>
          <button className="py-2 rounded-lg bg-mwathe-black border border-gray-700 text-mwathe-gray text-xs font-bold">Light</button>
          <button className="py-2 rounded-lg bg-mwathe-black border border-gray-700 text-mwathe-gray text-xs font-bold">High Contrast</button>
        </div>
      </div>

      <div className="bg-mwathe-darkgray rounded-xl p-4 border border-gray-800">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-3">
            {isConnected ? <Wifi className="text-mwathe-green" size={20} /> : <WifiOff className="text-red-500" size={20} />}
            <div><p className="text-mwathe-white font-medium text-sm">Deriv Connection</p><p className="text-mwathe-gray text-xs">{isConnected ? 'OAuth 2.0 Active' : 'Disconnected'}</p></div>
          </div>
          <div className={`w-3 h-3 rounded-full ${isConnected ? 'bg-mwathe-green animate-pulse' : 'bg-red-500'}`}></div>
        </div>
        <button onClick={() => setIsConnected(!isConnected)} className="w-full py-2 rounded-lg bg-mwathe-black border border-gray-700 text-mwathe-orange text-sm font-bold flex items-center justify-center gap-2 hover:bg-gray-800">
          <RefreshCw size={14} />{isConnected ? 'Re-authorize Session' : 'Connect to Deriv'}
        </button>
      </div>

      <section className="bg-mwathe-darkgray rounded-xl p-4 border border-gray-800">
        <div className="flex items-center justify-between gap-2 mb-1">
          <div className="flex items-center gap-2"><History size={18} className="text-mwathe-skyblue" /><h3 className="text-mwathe-white font-bold text-sm">Trade History</h3></div>
          <span className="text-mwathe-gray text-[10px]">{tradeHistory.length} records</span>
        </div>
        <p className="text-mwathe-gray text-xs mb-3 flex items-center gap-1"><Clock size={12} /> Records are permanently deleted 24 hours after settlement.</p>
        {tradeHistory.length === 0 ? <p className="text-mwathe-gray text-xs py-4 text-center">No settled trades in the last 24 hours.</p> : (
          <div className="space-y-2">
            {tradeHistory.map((row, index) => (
              <div key={`${row.systemId}-${row.accountId}-${row.contractId}-${index}`} className="bg-mwathe-black rounded-lg border border-gray-800 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-mwathe-white text-xs font-bold">{row.profile?.symbol || 'Market'} · {row.profile?.option || 'Trade'}</span>
                  <span className={`text-xs font-bold ${Number(row.profit) >= 0 ? 'text-mwathe-green' : 'text-red-400'}`}>{money(row.profit)}</span>
                </div>
                <div className="flex items-center justify-between mt-1 text-[10px] text-mwathe-gray">
                  <span>{row.systemId} · {row.accountId}</span>
                  <span>{new Date(Number(row.settledAt)).toLocaleString()}</span>
                </div>
                <div className="text-[10px] text-mwathe-gray mt-1">Stake: ${Number(row.stake || 0).toFixed(2)} · {row.won ? 'Won' : 'Lost'} · Contract {row.contractId}</div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
