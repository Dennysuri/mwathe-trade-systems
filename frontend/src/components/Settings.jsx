import { useEffect, useState } from 'react'
import { Moon, Sun, Volume2, VolumeX, Wifi, WifiOff, RefreshCw, Trash2 } from 'lucide-react'
import { getTradeHistory } from '../services/tradeHistory'

export default function Settings() {
  const [isDarkMode, setIsDarkMode] = useState(true)
  const [soundsEnabled, setSoundsEnabled] = useState(true)
  const [isConnected, setIsConnected] = useState(true)
  const [tradeHistory, setTradeHistory] = useState(() => getTradeHistory())

  useEffect(() => {
    const refresh = () => setTradeHistory(getTradeHistory())
    window.addEventListener('mwathe:trade-history-updated', refresh)
    window.addEventListener('storage', refresh)
    refresh()
    return () => {
      window.removeEventListener('mwathe:trade-history-updated', refresh)
      window.removeEventListener('storage', refresh)
    }
  }, [])

  const recentTrades = tradeHistory.filter(item => Date.now() - Number(item.timestamp || 0) <= 24 * 60 * 60 * 1000)
  const clearTradeHistory = () => {
    if (!window.confirm('Delete all saved trade history? This cannot be undone.')) return
    localStorage.removeItem('mwathe:trade-history:v1')
    setTradeHistory([])
  }
  const money = (value, currency) => `${currency || 'USD'} ${Number(value || 0).toFixed(2)}`

  return (
    <div className="p-4 space-y-4 overflow-y-auto h-full">
      <div className="mb-4">
        <h2 className="text-2xl font-bold text-mwathe-white">Settings</h2>
        <p className="text-mwathe-gray text-sm">Configure your trading environment</p>
      </div>
      <div className="bg-mwathe-darkgray rounded-xl p-4 border border-gray-800 flex items-center justify-between">
        <div className="flex items-center gap-3">{isDarkMode ? <Moon className="text-mwathe-skyblue" size={20} /> : <Sun className="text-mwathe-orange" size={20} />}<div><p className="text-mwathe-white font-medium text-sm">Display Mode</p><p className="text-mwathe-gray text-xs">{isDarkMode ? 'Dark Mode' : 'Light Mode'}</p></div></div>
        <button onClick={() => setIsDarkMode(!isDarkMode)} className={`w-12 h-6 rounded-full p-1 transition-colors ${isDarkMode ? 'bg-mwathe-green' : 'bg-gray-600'}`}><div className={`w-4 h-4 bg-white rounded-full transition-transform ${isDarkMode ? 'translate-x-6' : 'translate-x-0'}`}></div></button>
      </div>
      <div className="bg-mwathe-darkgray rounded-xl p-4 border border-gray-800 flex items-center justify-between">
        <div className="flex items-center gap-3">{soundsEnabled ? <Volume2 className="text-mwathe-green" size={20} /> : <VolumeX className="text-mwathe-gray" size={20} />}<div><p className="text-mwathe-white font-medium text-sm">Notification Sounds</p><p className="text-mwathe-gray text-xs">Won, Lost, Target, Stop Loss</p></div></div>
        <button onClick={() => setSoundsEnabled(!soundsEnabled)} className={`w-12 h-6 rounded-full p-1 transition-colors ${soundsEnabled ? 'bg-mwathe-green' : 'bg-gray-600'}`}><div className={`w-4 h-4 bg-white rounded-full transition-transform ${soundsEnabled ? 'translate-x-6' : 'translate-x-0'}`}></div></button>
      </div>
      <div className="bg-mwathe-darkgray rounded-xl p-4 border border-gray-800">
        <div className="flex items-center justify-between gap-3 mb-3"><div><h3 className="text-mwathe-white font-semibold">Trade History</h3><p className="text-mwathe-gray text-xs">Settled wins and losses from all trading systems · last 24 hours</p></div><button onClick={clearTradeHistory} disabled={!tradeHistory.length} className="text-xs text-red-400 disabled:opacity-40 flex items-center gap-1"><Trash2 size={14}/> Clear</button></div>
        <div className="flex gap-4 text-xs text-mwathe-gray mb-3"><span>{recentTrades.length} trades</span><span className="text-green-400">{recentTrades.filter(t=>t.outcome==='Won').length} wins</span><span className="text-red-400">{recentTrades.filter(t=>t.outcome==='Lost').length} losses</span></div>
        {recentTrades.length === 0 ? <p className="text-sm text-mwathe-gray py-5 text-center">No settled trades in the last 24 hours.</p> : <div className="space-y-2 max-h-80 overflow-y-auto">{recentTrades.map(item => <div key={item.id} className="rounded-lg border border-gray-800 p-3 text-xs"><div className="flex items-center justify-between gap-2"><span className="text-mwathe-white font-semibold">{item.bot}</span><span className={item.outcome==='Won'?'text-green-400':item.outcome==='Lost'?'text-red-400':'text-gray-400'}>{item.outcome}</span></div><p className="text-mwathe-gray mt-1">{item.market} · {item.contractType} · {item.option}</p><div className="flex justify-between gap-2 mt-2 text-mwathe-gray"><span>Stake: {money(item.stake,item.currency)}</span><span>Profit: <span className={Number(item.profit)>0?'text-green-400':Number(item.profit)<0?'text-red-400':'text-mwathe-white'}>{money(item.profit,item.currency)}</span></span></div><p className="text-mwathe-gray mt-1">{new Date(item.timestamp).toLocaleString()} · {item.accountType || 'account'}</p></div>)}</div>}
      </div>
      <div className="bg-mwathe-darkgray rounded-xl p-4 border border-gray-800"><div className="flex items-center justify-between mb-3"><div className="flex items-center gap-3">{isConnected ? <Wifi className="text-mwathe-green" size={20}/> : <WifiOff className="text-red-500" size={20}/>}<div><p className="text-mwathe-white font-medium text-sm">Deriv Connection</p><p className="text-mwathe-gray text-xs">{isConnected ? 'OAuth 2.0 Active' : 'Disconnected'}</p></div></div><div className={`w-3 h-3 rounded-full ${isConnected?'bg-mwathe-green animate-pulse':'bg-red-500'}`}></div></div><button onClick={() => setIsConnected(!isConnected)} className="w-full py-2 rounded-lg bg-mwathe-black border border-gray-700 text-mwathe-orange text-sm font-bold flex items-center justify-center gap-2 hover:bg-gray-800"><RefreshCw size={14}/>{isConnected?'Re-authorize Session':'Connect to Deriv'}</button></div>
    </div>
  )
}
