import { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { motion, AnimatePresence } from 'framer-motion'
import { Menu, X, BarChart3, Signal, Bot, Cpu, Settings, Zap } from 'lucide-react'
import AnalysisTool from '../components/AnalysisTool'
import Signals from '../components/Signals'
import DennyBots from '../components/DennyBots'
import AutomatedBot from '../components/AutomatedBot'
import AutoDAI from '../components/AutoDAI'
import AppSettings from '../components/Settings'

const menuItems = [
  { name: 'Analysis Tool', icon: BarChart3, id: 'analysis' },
  { name: 'Signals', icon: Signal, id: 'signals' },
  { name: 'Denny Bots', icon: Bot, id: 'denny' },
  { name: 'Automated Bot', icon: Zap, id: 'automated' },
  { name: 'The AutoD AI', icon: Cpu, id: 'autod' },
  { name: 'Settings', icon: Settings, id: 'settings' },
]

export default function TradingPage() {
  const navigate = useNavigate()
  useEffect(() => {
    const applyTheme = value => {
      try { const saved = value || JSON.parse(localStorage.getItem('mwathe:app-settings:v1') || '{}'); document.documentElement.dataset.theme = saved.theme || 'dark' } catch { document.documentElement.dataset.theme = 'dark' }
    }
    applyTheme()
    const onSettings = event => applyTheme(event.detail)
    window.addEventListener('mwathe:settings-updated', onSettings)
    return () => window.removeEventListener('mwathe:settings-updated', onSettings)
  }, [])
  useEffect(() => {
    // Execution feeds belong to the current browser session only. Settled trade
    // results live separately in mwathe:trade-history:v1 and are not cleared here.
    localStorage.removeItem('mwathe:denny-bots-logs:v1')
    localStorage.removeItem('mwathe:autod-ai-logs:v1')
  }, [])
  const [menuOpen, setMenuOpen] = useState(false)
  const [activeSection, setActiveSection] = useState('analysis')
  const [visitedSections, setVisitedSections] = useState(['analysis'])
  const [balance, setBalance] = useState(0)
  const [currency, setCurrency] = useState('USD')
  const [accountType, setAccountType] = useState('real')
  const [accountId, setAccountId] = useState('')
  const [isConnected, setIsConnected] = useState(false)
  const accountSocketRef = useRef(null)
  const [accounts, setAccounts] = useState([])
  const [signals, setSignals] = useState([])
  const [dennyAnalysisConnected, setDennyAnalysisConnected] = useState(false)
  
  const [isAnalyzing, setIsAnalyzing] = useState(false)
  const [progress, setProgress] = useState(0)
  const [aiLogs, setAiLogs] = useState([])
  const [finalSignal, setFinalSignal] = useState(null)
  const intervalRef = useRef(null)

  const getAccountTypeFromId = (id) => {
    if (!id) return 'real'
    if (id.startsWith('VR') || id.startsWith('DOT')) return 'demo'
    return 'real'
  }

  const connectionRef = useRef({ generation: 0, retryTimer: null, heartbeatTimer: null, watchdogTimer: null, attempts: 0, token: null, accountId: null, stopped: false })

  const closeAccountSocket = () => {
    const state = connectionRef.current
    if (state.retryTimer) clearTimeout(state.retryTimer)
    if (state.heartbeatTimer) clearInterval(state.heartbeatTimer)
    if (state.watchdogTimer) clearInterval(state.watchdogTimer)
    state.retryTimer = null
    state.heartbeatTimer = null
    state.watchdogTimer = null
    const socket = accountSocketRef.current
    accountSocketRef.current = null
    if (socket) {
      socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null
      try { socket.close() } catch {}
    }
  }

  const connectToAccount = async (accId, token, options = {}) => {
    if (!accId || !token) return
    const state = connectionRef.current
    if (!options.reconnect) {
      closeAccountSocket()
      state.generation += 1
      state.attempts = 0
      state.stopped = false
      state.accountId = accId
      state.token = token
    }
    const generation = state.generation
    if (state.stopped || state.accountId !== accId) return
    setIsConnected(false)
    try {
      // OTP URLs are short-lived; request a fresh one for every connection attempt.
      const response = await fetch(`https://api.derivws.com/trading/v1/options/accounts/${accId}/otp`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' }
      })
      if (generation !== state.generation || state.stopped) return
      if (response.status === 401 || response.status === 403) {
        state.stopped = true
        console.error('Deriv session authorization expired or was revoked. Reconnect the account.')
        return
      }
      if (!response.ok) throw new Error(`OTP request failed (HTTP ${response.status})`)
      const data = await response.json()
      const wsUrl = data.data?.url
      if (!wsUrl) throw new Error('Deriv did not return a WebSocket URL')

      const websocket = new WebSocket(wsUrl)
      accountSocketRef.current = websocket
      let lastMessageAt = Date.now()
      websocket.onopen = () => {
        if (generation !== state.generation || accountSocketRef.current !== websocket) { websocket.close(); return }
        state.attempts = 0
        lastMessageAt = Date.now()
        websocket.send(JSON.stringify({ balance: 1, subscribe: 1, req_id: 1 }))
        state.heartbeatTimer = setInterval(() => {
          if (websocket.readyState === WebSocket.OPEN) websocket.send(JSON.stringify({ ping: 1 }))
        }, 25000)
        state.watchdogTimer = setInterval(() => {
          if (Date.now() - lastMessageAt > 55000 && websocket.readyState === WebSocket.OPEN) websocket.close()
        }, 10000)
      }
      websocket.onmessage = (event) => {
        if (generation !== state.generation || accountSocketRef.current !== websocket) return
        lastMessageAt = Date.now()
        try {
          const msg = JSON.parse(event.data)
          if (msg.error) {
            console.error('Deriv account socket error:', msg.error.message || msg.error.code)
            if (msg.error.code === 'InvalidToken' || msg.error.code === 'AuthorizationRequired') state.stopped = true
            websocket.close()
            return
          }
          if (msg.msg_type === 'balance' && msg.balance) {
            setBalance(Number(msg.balance.balance))
            setCurrency(msg.balance.currency || 'USD')
            setIsConnected(true)
          }
        } catch (e) { console.error('Deriv account message parse error:', e) }
      }
      websocket.onerror = () => {
        if (generation === state.generation && accountSocketRef.current === websocket) setIsConnected(false)
      }
      websocket.onclose = () => {
        if (generation !== state.generation || accountSocketRef.current !== websocket) return
        accountSocketRef.current = null
        if (state.heartbeatTimer) clearInterval(state.heartbeatTimer)
        if (state.watchdogTimer) clearInterval(state.watchdogTimer)
        state.heartbeatTimer = state.watchdogTimer = null
        setIsConnected(false)
        if (state.stopped) return
        state.attempts += 1
        const delay = Math.min(30000, 1000 * (2 ** Math.min(state.attempts - 1, 5)))
        state.retryTimer = setTimeout(() => connectToAccount(accId, state.token, { reconnect: true }), delay)
      }
    } catch (error) {
      if (generation !== state.generation || state.stopped) return
      console.error('Deriv account connection attempt failed:', error.message)
      state.attempts += 1
      const delay = Math.min(30000, 1000 * (2 ** Math.min(state.attempts - 1, 5)))
      state.retryTimer = setTimeout(() => connectToAccount(accId, state.token, { reconnect: true }), delay)
    }
  }

  useEffect(() => {
    const token = localStorage.getItem('deriv_access_token')
    if (!token) return
    const fetchAccounts = async () => {
      try {
        const response = await fetch('https://api.derivws.com/trading/v1/options/accounts', {
          method: 'GET',
          headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' }
        })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const data = await response.json()
        const accountList = data.data || []
        if (accountList.length > 0) {
          const processedAccounts = accountList.map((acc, idx) => {
            const accId = acc.id || acc.loginid || acc.account_id || `account_${idx}`
            return { ...acc, id: accId, type: getAccountTypeFromId(accId) }
          })
          setAccounts(processedAccounts)
          const savedAccountId = localStorage.getItem('deriv_selected_account_id')
          const defaultAcc = processedAccounts.find(acc => acc.id === savedAccountId) || processedAccounts[0]
          setBalance(0)
          setAccountId(defaultAcc.id)
          localStorage.setItem('deriv_selected_account_id', defaultAcc.id)
          setAccountType(defaultAcc.type)
          setCurrency(defaultAcc.currency || 'USD')
          connectToAccount(defaultAcc.id, token)
        }
      } catch (error) { console.error('Fetch error:', error) }
    }
    fetchAccounts()
  }, [])

  const handleSwitchAccount = () => {
    if (accounts.length === 0) return
    const targetType = accountType === 'demo' ? 'real' : 'demo'
    const targetAccount = accounts.find(acc => acc.type === targetType)
    if (targetAccount) {
      setBalance(0)
      setCurrency(targetAccount.currency || 'USD')
      setAccountId(targetAccount.id)
      localStorage.setItem('deriv_selected_account_id', targetAccount.id)
      setAccountType(targetAccount.type)
      connectToAccount(targetAccount.id, localStorage.getItem('deriv_access_token'))
    }
  }

  const handleSignalGenerated = (signal) => { setSignals(prev => prev.some(item => item.id === signal.id) ? prev : [signal, ...prev].slice(0, 100)) }
  const handleResetSignals = () => { setSignals([]) }
  const handleBalanceUpdate = (newBalance) => { setBalance(newBalance) }
  const handleDisconnect = () => { connectionRef.current.stopped = true; connectionRef.current.generation += 1; closeAccountSocket(); localStorage.removeItem('deriv_access_token'); localStorage.removeItem('deriv_selected_account_id'); setIsConnected(false); setAccountId(''); setAccounts([]); navigate('/navigation') }

  useEffect(() => {
    const reconnectOnReturn = () => {
      const state = connectionRef.current
      if (!state.stopped && state.accountId && state.token && (!accountSocketRef.current || accountSocketRef.current.readyState === WebSocket.CLOSED)) {
        if (state.retryTimer) clearTimeout(state.retryTimer)
        state.retryTimer = null
        connectToAccount(state.accountId, state.token, { reconnect: true })
      }
    }
    window.addEventListener('online', reconnectOnReturn)
    document.addEventListener('visibilitychange', reconnectOnReturn)
    return () => {
      window.removeEventListener('online', reconnectOnReturn)
      document.removeEventListener('visibilitychange', reconnectOnReturn)
      connectionRef.current.stopped = true
      connectionRef.current.generation += 1
      closeAccountSocket()
      if (intervalRef.current) clearInterval(intervalRef.current)
    }
  }, [])
  const token = localStorage.getItem('deriv_access_token')

  const renderSection = () => {
    switch(activeSection) {
      case 'analysis': return null
      case 'signals': return <Signals signals={signals} onReset={handleResetSignals} />
      case 'denny': return null
      case 'automated': return null
      case 'autod': return null
      case 'settings': return <AppSettings accountId={accountId} accountType={accountType} currency={currency} balance={balance} isConnected={isConnected} onDisconnect={handleDisconnect} />
      default: return null
    }
  }

  return (
    <div className="h-screen w-screen bg-gray-950 flex flex-col overflow-hidden">
      <div className="h-14 bg-gray-900 flex items-center justify-between px-4 border-b border-gray-800 shrink-0">
        <div className="flex items-center gap-3">
          <button onClick={() => setMenuOpen(!menuOpen)} className="text-white"><Menu size={24} /></button>
          <div className="flex items-center gap-2">
            <img src="/logo.svg" alt="Logo" className="w-7 h-7" />
            <span className="text-sm font-bold hidden sm:block">
              <span className="text-orange-500">M</span><span className="text-green-500">W</span><span className="text-sky-400">A</span><span className="text-white">THE</span>
            </span>
          </div>
        </div>
        <div className="flex flex-col items-center">
          <span className="text-gray-400 text-[10px]">Account</span>
          <span className="text-white font-mono font-bold text-xs">{accountId || '---'}</span>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={handleSwitchAccount} className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold border ${accountType === 'demo' ? 'bg-sky-500/20 text-sky-400 border-sky-500/50' : 'bg-green-500/20 text-green-400 border-green-500/50'}`}>
            <span>{accountType === 'demo' ? 'DEMO' : 'REAL'}</span>
            <div className={`w-1.5 h-1.5 rounded-full ${isConnected ? 'animate-pulse bg-current' : 'bg-gray-500'}`}></div>
          </button>
          <div className="text-right">
            <p className="text-gray-400 text-[10px]">Balance</p>
            <p className="text-green-400 font-bold font-mono text-xs">{currency} {balance.toFixed(2)}</p>
          </div>
        </div>
      </div>
      <div className="flex-1 min-h-0 overflow-hidden relative">
        <div className={activeSection === 'analysis' ? 'h-full' : 'hidden'}><AnalysisTool isAnalyzing={isAnalyzing} setIsAnalyzing={setIsAnalyzing} progress={progress} setProgress={setProgress} aiLogs={aiLogs} setAiLogs={setAiLogs} finalSignal={finalSignal} setFinalSignal={setFinalSignal} intervalRef={intervalRef} onSignalGenerated={handleSignalGenerated} token={token} accountId={accountId} currency={currency} /></div>
        {visitedSections.includes('denny') && <div className={activeSection === 'denny' ? 'h-full' : 'hidden'}><DennyBots token={token} accountId={accountId} currency={currency} onBalanceUpdate={handleBalanceUpdate} signals={signals} connectedMode={dennyAnalysisConnected} onConnectedModeChange={setDennyAnalysisConnected} analysisRunning={isAnalyzing} onAnalysisStop={() => setIsAnalyzing(false)} /></div>}
        {visitedSections.includes('automated') && <div className={activeSection === 'automated' ? 'h-full' : 'hidden'}><AutomatedBot token={token} accountId={accountId} accountType={accountType} onBalanceUpdate={handleBalanceUpdate} /></div>}
        {visitedSections.includes('autod') && <div className={activeSection === 'autod' ? 'h-full' : 'hidden'}><AutoDAI token={token} accountId={accountId} onBalanceUpdate={handleBalanceUpdate} /></div>}
        <AnimatePresence mode="wait">
          <motion.div key={activeSection} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.2 }} className="h-full">
            {renderSection()}
          </motion.div>
        </AnimatePresence>
      </div>
      <AnimatePresence>
        {menuOpen && (
          <>
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setMenuOpen(false)} className="absolute inset-0 bg-black/50 z-40" />
            <motion.div initial={{ x: -280 }} animate={{ x: 0 }} exit={{ x: -280 }} transition={{ type: 'spring', damping: 25 }} className="absolute top-0 left-0 h-full w-64 bg-gray-900 z-50 shadow-2xl flex flex-col pt-4 border-r border-gray-800">
              <div className="px-5 pb-4 border-b border-gray-800 mb-2"><h3 className="text-white font-bold">Menu</h3></div>
              {menuItems.map((item) => (
                <button key={item.id} onClick={() => { setVisitedSections(prev => prev.includes(item.id) ? prev : [...prev, item.id]); setActiveSection(item.id); setMenuOpen(false) }} className={`flex items-center gap-3 px-5 py-4 text-left transition-colors ${activeSection === item.id ? 'bg-orange-500/10 text-orange-500 border-r-2 border-orange-500' : 'text-gray-400 hover:bg-gray-950 hover:text-white'}`}>
                  <item.icon size={20} /><span className="text-sm font-medium">{item.name}</span>
                </button>
              ))}
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  )
}
