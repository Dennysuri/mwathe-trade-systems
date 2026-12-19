import { useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { readTradeResults, subscribeTradeResults, TRADE_HISTORY_KEY } from '../services/appPreferences'

export default function TradeHistory() {
  const [rows, setRows] = useState(() => readTradeResults())
  useEffect(() => {
    const refresh = () => setRows(readTradeResults())
    const unsubscribe = subscribeTradeResults(refresh)
    window.addEventListener('storage', refresh)
    return () => { unsubscribe(); window.removeEventListener('storage', refresh) }
  }, [])
  const clearHistory = () => {
    if (!window.confirm('Clear all saved trade results from this browser?')) return
    localStorage.removeItem(TRADE_HISTORY_KEY)
    setRows([])
  }
  return (
    <div className="h-full min-h-0 flex flex-col p-4 text-mwathe-white">
      <div className="flex items-center justify-between gap-3 mb-3">
        <div><h2 className="text-xl font-bold">Trade History</h2><p className="text-mwathe-gray text-xs">Settled wins and losses from all executing systems.</p></div>
        <button onClick={clearHistory} disabled={!rows.length} className="inline-flex items-center gap-2 rounded-lg border border-gray-700 px-3 py-2 text-xs text-red-400 disabled:opacity-40"><Trash2 size={14}/> Clear</button>
      </div>
      <div className="flex-1 min-h-0 overflow-auto rounded-xl border border-gray-800 bg-mwathe-darkgray">
        <table className="w-full text-left text-xs">
          <thead className="sticky top-0 bg-gray-900 text-gray-400"><tr><th className="p-3">Result</th><th className="p-3">System / Market</th><th className="p-3">Stake</th><th className="p-3">P/L</th><th className="p-3">Executed</th></tr></thead>
          <tbody>
            {rows.map(row => <tr key={row.id} className="border-t border-gray-800">
              <td className={`p-3 font-bold ${row.outcome === 'WIN' ? 'text-green-400' : 'text-red-400'}`}>{row.outcome}</td>
              <td className="p-3"><div className="font-semibold">{row.system}</div><div className="text-gray-400">{row.market} · {row.contract}</div></td>
              <td className="p-3 font-mono">{row.currency || 'USD'} {Number(row.stake).toFixed(2)}</td>
              <td className={`p-3 font-mono font-semibold ${row.profit > 0 ? 'text-green-400' : 'text-red-400'}`}>{row.profit > 0 ? '+' : ''}{Number(row.profit).toFixed(2)}</td>
              <td className="p-3 whitespace-nowrap">{new Date(row.executedAt).toLocaleString()}</td>
            </tr>)}
            {!rows.length && <tr><td colSpan="5" className="p-8 text-center text-mwathe-gray">No settled trades recorded yet.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[10px] text-mwathe-gray">History is stored in this browser (up to 2,000 results). It records confirmed purchases only after Deriv reports settlement.</p>
    </div>
  )
}
