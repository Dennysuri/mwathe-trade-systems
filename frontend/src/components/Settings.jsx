import { useEffect, useMemo, useState } from 'react'
import { Moon, Sun, Volume2, VolumeX, Wifi, WifiOff, Download, Trash2, LogOut, Bell, Database, Globe, ShieldCheck } from 'lucide-react'
import { getTradeHistory } from '../services/tradeHistory'

const SETTINGS_KEY = 'mwathe:app-settings:v1'
const DEFAULTS = { theme: 'dark', sounds: true, visualAlerts: true, locale: 'en-KE', language: 'en', timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Africa/Nairobi', timeFormat: '24h' }
const readSettings = () => { try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') } } catch { return DEFAULTS } }
const saveSettings = value => { localStorage.setItem(SETTINGS_KEY, JSON.stringify(value)); window.dispatchEvent(new CustomEvent('mwathe:settings-updated', { detail: value })) }
const COPY = { sw: { Settings:'Mipangilio', 'App-wide preferences and account information':'Mapendeleo ya programu na taarifa za akaunti', Appearance:'Muonekano', dark:'Giza', light:'Mwanga', 'High contrast':'Tofauti kubwa', '{tr('Changes apply across the app and are saved on this device.')}':'Mabadiliko yanatumika kwenye programu nzima na kuhifadhiwa kwenye kifaa hiki.', Notifications:'Arifa', 'Trade result sounds':'Sauti za matokeo ya biashara', 'Browser visual notifications':'Arifa zinazoonekana za kivinjari', 'Test sound':'Jaribu sauti', '{tr('Trade-result alerts are triggered when a contract settles. Browser notifications also require browser permission.')}':'Arifa hutolewa mkataba unapokamilika. Arifa za kivinjari zinahitaji ruhusa.', 'Trade History':'Historia ya Biashara', 'Export CSV':'Hamisha CSV', '{tr('Settled contracts from all trading systems. History remains after refresh.')}':'Mikataba iliyokamilika kutoka mifumo yote. Historia hubaki baada ya kuonyesha upya.', Trades:'Biashara', Wins:'Ushindi', Losses:'Hasara', 'Net P/L':'Faida/Hasara Halisi', '{tr('No matching settled trades.')}':'Hakuna biashara zilizokamilika zinazolingana.', 'Delete trade history':'Futa historia ya biashara', 'Deriv Account':'Akaunti ya Deriv', Connected:'Imeunganishwa', 'Not connected':'Haijaunganishwa', 'Account ID':'Kitambulisho cha akaunti', Balance:'Salio', 'Disconnect Deriv account':'Tenganisha akaunti ya Deriv', 'Language and region':'Lugha na eneo', 'Date and number format':'Muundo wa tarehe na namba', 'Data and privacy':'Data na faragha', 'Clear temporary app data':'Futa data ya muda ya programu', 'About and support':'Kuhusu na msaada', 'Application information':'Taarifa za programu', 'Version information is supplied by the release build.':'Taarifa za toleo hutolewa na build ya toleo.', 'Privacy policy':'Sera ya faragha', 'Terms of use':'Masharti ya matumizi', 'Support':'Msaada', 'Not published in this app yet':'Bado haijachapishwa kwenye programu hii', 'Time zone':'Eneo la saa', 'Time display':'Muundo wa saa', '24-hour':'Saa 24', '12-hour':'Saa 12' } }
const t = (key, language) => COPY[language]?.[key] || key

export default function Settings({ accountId = '', accountType = 'real', currency = 'USD', balance = 0, isConnected = false, onDisconnect = () => {} }) {
  const [prefs, setPrefs] = useState(readSettings)
  const [history, setHistory] = useState(getTradeHistory)
  const [systemFilter, setSystemFilter] = useState('All')
  const [outcomeFilter, setOutcomeFilter] = useState('All')
  const [range, setRange] = useState('24h')
  const [notice, setNotice] = useState('')
  const [showAbout, setShowAbout] = useState(true)
  const tr = key => t(key, prefs.language)
  useEffect(() => {
    const refresh = () => setHistory(getTradeHistory())
    window.addEventListener('mwathe:trade-history-updated', refresh)
    window.addEventListener('storage', refresh)
    return () => { window.removeEventListener('mwathe:trade-history-updated', refresh); window.removeEventListener('storage', refresh) }
  }, [])
  useEffect(() => {
    document.documentElement.dataset.theme = prefs.theme
    document.documentElement.lang = prefs.language === 'sw' ? 'sw' : 'en'
    return () => {}
  }, [prefs.theme, prefs.locale])
  const update = patch => setPrefs(current => { const next = { ...current, ...patch }; saveSettings(next); return next })
  const now = Date.now()
  const filtered = useMemo(() => history.filter(item => {
    const age = now - Number(item.timestamp || 0)
    return age >= 0 && age <= (range === '24h' ? 86400000 : range === '7d' ? 604800000 : Infinity)
      && (systemFilter === 'All' || item.bot === systemFilter)
      && (outcomeFilter === 'All' || item.outcome === outcomeFilter)
  }), [history, range, systemFilter, outcomeFilter])
  const systems = [...new Set(history.map(item => item.bot).filter(Boolean))]
  const wins = filtered.filter(item => item.outcome === 'Won').length
  const losses = filtered.filter(item => item.outcome === 'Lost').length
  const net = filtered.reduce((sum, item) => sum + Number(item.profit || 0), 0)
  const money = (value, code = currency) => `${code} ${Number(value || 0).toFixed(2)}`
  const exportHistory = () => {
    const columns = ['timestamp','bot','accountType','accountId','market','contractType','option','stake','profit','outcome','currency']
    const csv = [columns.join(','), ...filtered.map(row => columns.map(key => `"${String(row[key] ?? '').replaceAll('"','""')}"`).join(','))].join('\\n')
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'mwathe-trade-history.csv'; anchor.click(); URL.revokeObjectURL(url)
  }
  const clearHistory = () => { if (!window.confirm('Permanently delete all settled trade history?')) return; localStorage.removeItem('mwathe:trade-history:v1'); setHistory([]); window.dispatchEvent(new Event('mwathe:trade-history-updated')) }
  const clearTemporary = () => {
    if (!window.confirm('Clear temporary app data and session logs? Your saved settings and settled trade history will be preserved.')) return
    Object.keys(localStorage).filter(key => /logs|session|runtime|cache/i.test(key) && key !== 'mwathe:trade-history:v1' && key !== 'mwathe:app-settings:v1' && key !== 'deriv_access_token').forEach(key => localStorage.removeItem(key))
    setNotice('Temporary app data cleared. Reload the app to start a fresh session.')
  }
  const dateOptions = { timeZone: prefs.timeZone, hour12: prefs.timeFormat === '12h' }
  const testSound = () => {
    try {
      const Audio = window.AudioContext || window.webkitAudioContext
      if (!Audio) throw new Error('Audio is unavailable in this browser')
      const context = new Audio()
      const oscillator = context.createOscillator(), gain = context.createGain()
      oscillator.type = 'sine'; oscillator.frequency.value = 740; gain.gain.value = 0.08
      oscillator.connect(gain); gain.connect(context.destination); oscillator.start()
      oscillator.stop(context.currentTime + 0.18); oscillator.onended = () => context.close()
    } catch { setNotice('Sound playback is unavailable. Check browser audio permissions.') }
  }
  return <div className="p-4 space-y-4 overflow-y-auto h-full">
    <header><h2 className="text-2xl font-bold text-mwathe-white">{tr('Settings')}</h2><p className="text-mwathe-gray text-sm">{tr('App-wide preferences and account information')}</p></header>
    {notice && <div role="status" className="rounded-lg border border-sky-500/40 bg-sky-500/10 p-3 text-sm text-sky-300">{notice}</div>}
    <section className="bg-mwathe-darkgray rounded-xl p-4 border border-gray-800 space-y-3">
      <h3 className="font-semibold text-mwathe-white">{tr('Appearance')}</h3>
      <div className="grid grid-cols-3 gap-2">{['dark','light','contrast'].map(theme => <button key={theme} onClick={() => update({ theme })} aria-pressed={prefs.theme === theme} className={`rounded-lg border px-2 py-3 text-xs font-semibold capitalize ${prefs.theme === theme ? 'border-sky-400 text-sky-400 bg-sky-500/10' : 'border-gray-700 text-mwathe-gray'}`}>{theme === 'contrast' ? tr('High contrast') : tr(theme)}</button>)}</div>
      <p className="text-xs text-mwathe-gray">Changes apply across the app and are saved on this device.</p>
    </section>
    <section className="bg-mwathe-darkgray rounded-xl p-4 border border-gray-800 space-y-3">
      <h3 className="font-semibold text-mwathe-white">{tr('Notifications')}</h3>
      <label className="flex items-center justify-between gap-3 text-sm text-mwathe-white"><span className="flex items-center gap-2"><Volume2 size={17}/> {tr('Trade result sounds')}</span><input type="checkbox" checked={prefs.sounds} onChange={e => update({ sounds: e.target.checked })}/></label>
      <label className="flex items-center justify-between gap-3 text-sm text-mwathe-white"><span className="flex items-center gap-2"><Bell size={17}/> {tr('Browser visual notifications')}</span><input type="checkbox" checked={prefs.visualAlerts} onChange={async e => { const enabled = e.target.checked; if (enabled && 'Notification' in window && Notification.permission === 'default') await Notification.requestPermission(); update({ visualAlerts: enabled }) }}/></label>
      <button onClick={testSound} disabled={!prefs.sounds} className="rounded-lg border border-gray-700 px-3 py-2 text-xs text-mwathe-white disabled:opacity-40">{tr('Test sound')}</button>
      <p className="text-xs text-mwathe-gray">Trade-result alerts are triggered when a contract settles. Browser notifications also require browser permission.</p>
    </section>
    <section className="bg-mwathe-darkgray rounded-xl p-4 border border-gray-800 space-y-3">
      <div className="flex items-center justify-between gap-2"><h3 className="font-semibold text-mwathe-white">{tr('Trade History')}</h3><button onClick={exportHistory} disabled={!filtered.length} className="flex items-center gap-1 text-xs text-sky-400 disabled:opacity-40"><Download size={14}/> {tr('Export CSV')}</button></div>
      <p className="text-xs text-mwathe-gray">Settled contracts from all trading systems. History remains after refresh.</p>
      <div className="grid grid-cols-3 gap-2"><select aria-label="History period" value={range} onChange={e => setRange(e.target.value)} className="min-w-0 rounded bg-black border border-gray-700 p-2 text-xs text-white"><option value="24h">24 hours</option><option value="7d">7 days</option><option value="all">All time</option></select><select aria-label="Trading system filter" value={systemFilter} onChange={e => setSystemFilter(e.target.value)} className="min-w-0 rounded bg-black border border-gray-700 p-2 text-xs text-white"><option>All</option>{systems.map(item => <option key={item}>{item}</option>)}</select><select aria-label="Outcome filter" value={outcomeFilter} onChange={e => setOutcomeFilter(e.target.value)} className="min-w-0 rounded bg-black border border-gray-700 p-2 text-xs text-white"><option>All</option><option>Won</option><option>Lost</option><option>Break-even</option></select></div>
      <div className="grid grid-cols-4 gap-2 text-center text-xs"><div><p className="text-mwathe-gray">{tr('Trades')}</p><b className="text-mwathe-white">{filtered.length}</b></div><div><p className="text-mwathe-gray">{tr('Wins')}</p><b className="text-green-400">{wins}</b></div><div><p className="text-mwathe-gray">{tr('Losses')}</p><b className="text-red-400">{losses}</b></div><div><p className="text-mwathe-gray">{tr('Net P/L')}</p><b className={net >= 0 ? 'text-green-400' : 'text-red-400'}>{money(net)}</b></div></div>
      {filtered.length ? <div className="max-h-96 overflow-y-auto space-y-2">{filtered.map(item => <article key={item.id} className="rounded-lg border border-gray-800 p-3 text-xs"><div className="flex justify-between gap-2"><b className="text-mwathe-white">{item.bot}</b><b className={item.outcome === 'Won' ? 'text-green-400' : item.outcome === 'Lost' ? 'text-red-400' : 'text-gray-400'}>{item.outcome}</b></div><p className="mt-1 text-mwathe-gray">{item.market} · {item.contractType} · {item.option}</p><div className="mt-2 flex justify-between gap-2"><span className="text-mwathe-gray">Stake: {money(item.stake,item.currency)}</span><span className="text-mwathe-gray">P/L: <b className={Number(item.profit) >= 0 ? 'text-green-400' : 'text-red-400'}>{money(item.profit,item.currency)}</b></span></div><p className="mt-1 text-mwathe-gray">{new Date(item.timestamp).toLocaleString(prefs.locale, dateOptions)} · {item.accountType || 'Account'}</p></article>)}</div> : <p className="py-5 text-center text-sm text-mwathe-gray">No matching settled trades.</p>}
      <button onClick={clearHistory} disabled={!history.length} className="flex items-center gap-1 text-xs text-red-400 disabled:opacity-40"><Trash2 size={14}/> {tr('Delete trade history')}</button>
    </section>
    <section className="bg-mwathe-darkgray rounded-xl p-4 border border-gray-800 space-y-3">
      <h3 className="font-semibold text-mwathe-white">{tr('Deriv Account')}</h3>
      <div className="flex items-center justify-between"><span className="flex items-center gap-2 text-sm text-mwathe-white">{isConnected ? <Wifi className="text-green-400" size={17}/> : <WifiOff className="text-red-400" size={17}/>} {isConnected ? tr('Connected') : tr('Not connected')}</span><span className="text-xs text-mwathe-gray">{accountType.toUpperCase()}</span></div>
      <div className="grid grid-cols-2 gap-2 text-xs"><div><p className="text-mwathe-gray">{tr('Account ID')}</p><p className="text-mwathe-white break-all">{accountId || 'Not available'}</p></div><div><p className="text-mwathe-gray">{tr('Balance')}</p><p className="text-mwathe-white">{currency} {Number(balance || 0).toFixed(2)}</p></div></div>
      <button onClick={onDisconnect} disabled={!accountId && !isConnected} className="flex w-full items-center justify-center gap-2 rounded-lg border border-red-500/40 py-2 text-sm text-red-400 disabled:opacity-40"><LogOut size={15}/> {tr('Disconnect Deriv account')}</button>
      <p className="text-xs text-mwathe-gray">Disconnecting removes the saved OAuth token from this browser and returns to the connection screen.</p>
    </section>
    <section className="bg-mwathe-darkgray rounded-xl p-4 border border-gray-800 space-y-3">
      <h3 className="font-semibold text-mwathe-white flex items-center gap-2"><Globe size={16}/> {tr('Language and region')}</h3>
      <label className="block text-xs text-mwathe-gray">{tr('Date and number format')}<select value={prefs.locale} onChange={e => update({ locale: e.target.value })} className="mt-2 block w-full rounded bg-black border border-gray-700 p-2 text-sm text-white"><option value="en-KE">English (Kenya)</option><option value="en-US">English (United States)</option><option value="en-GB">English (United Kingdom)</option></select></label>
      <p className="text-xs text-mwathe-gray">Time zone: {Intl.DateTimeFormat().resolvedOptions().timeZone}. Language translation is not currently available; this setting changes date formatting.</p>
    </section>
    <section className="bg-mwathe-darkgray rounded-xl p-4 border border-gray-800 space-y-3">
      <h3 className="font-semibold text-mwathe-white flex items-center gap-2"><Database size={16}/> {tr('Data and privacy')}</h3>
      <button onClick={clearTemporary} className="text-sm text-mwathe-white">{tr('Clear temporary app data')}</button>
      <p className="text-xs text-mwathe-gray">This does not delete your saved settings, Deriv login token, or settled trade history.</p>
      <section className="bg-mwathe-darkgray rounded-xl p-4 border border-gray-800 space-y-3"><h3 className="font-semibold text-mwathe-white flex items-center gap-2"><ShieldCheck size={16}/> {tr('About and support')}</h3><p className="text-xs text-mwathe-gray">{tr('Application information')}: Mwathe Trade Systems</p><div className="grid grid-cols-2 gap-2 text-xs"><div className="rounded border border-gray-700 p-2"><p className="text-mwathe-gray">{tr('Privacy policy')}</p><p className="text-mwathe-white">{tr('Not published in this app yet')}</p></div><div className="rounded border border-gray-700 p-2"><p className="text-mwathe-gray">{tr('Terms of use')}</p><p className="text-mwathe-white">{tr('Not published in this app yet')}</p></div><div className="rounded border border-gray-700 p-2 col-span-2"><p className="text-mwathe-gray">{tr('Support')}</p><p className="text-mwathe-white">{tr('Not published in this app yet')}</p></div></div><p className="text-xs text-mwathe-gray">Build environment: {import.meta.env.MODE}. {tr('Version information is supplied by the release build.')}</p></section>
    </section>
  </div>
}
