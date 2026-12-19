import { useState, useRef, useEffect } from 'react'
import { Play, Square, RefreshCw, Terminal, AlertCircle, TrendingUp, Target, ShieldCheck, Zap } from 'lucide-react'
import { buildProposal, VOLATILITY_MARKETS } from '../services/tradingCore'
import { validateEntryWindow } from '../services/strategyIntelligence'
import { evaluateForwardCalibrationGate } from '../services/forwardCalibrationGate'
import { evaluateOverExecutionEvidence } from '../services/overExecutionGate.js'
import { validateLiveOpportunity } from '../services/liveOpportunityEngine'
import { validateProposalQuote } from '../services/derivContractValidation.js'
import { evaluateAutomatedBot } from '../services/independentSystemStrategies.js'
import { recordSystemOutcome, summarizeSystemOutcomes } from '../services/systemOutcomeLedger.js'
import { TRADING_SYSTEMS } from '../services/systemIntelligenceBoundary.js'
import { getForwardContractCalibration, recordContractOutcome } from '../services/contractOutcomeIntelligence'
import { evaluateAccountRisk } from '../services/adaptiveTradingIntelligence'
import { appendTickBuffer, seedTickBuffer, MARKET_TICK_BUFFER_SIZE } from '../services/marketTickBuffer'
import { createRecoveryLedger, nextRecoveryStake, recordRecoveryOutcome } from '../services/recoveryAccounting'
import { evaluateAutoExit } from '../services/autoExitManager'
import { TIMEFRAME_RULES, getTimeframeRule, normalizeTimeframe } from '../services/timeframeRules'

const copyLogFeed = async (entries) => {
  const value = (entries || []).join('\n');
  try { if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(value); return true; } } catch {}
  try {
    const textarea = document.createElement('textarea'); textarea.value = value;
    textarea.setAttribute('readonly', ''); textarea.style.position = 'fixed';
    textarea.style.opacity = '0'; textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea); textarea.focus(); textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    const copied = document.execCommand('copy'); textarea.remove(); return copied;
  } catch { return false; }
};

const UNIQUE_MARKETS = VOLATILITY_MARKETS
const TRADE_TYPES = ['Digits', 'Ups & Downs', 'Touch & No Touch', 'Multipliers', 'Accumulators', 'Vanillas', 'Turbos']
const SUB_TRADE_TYPES = { 'Digits': ['Over/Under', 'Matches/Differs', 'Even/Odd'], 'Ups & Downs': ['Rise/Fall', 'Higher/Lower'], 'Touch & No Touch': ['Touch/No Touch'], 'Multipliers': ['Multipliers'], 'Accumulators': [], 'Vanillas': ['Call/Put'], 'Turbos': ['Turbos'] }
const OPTIONS = { 'Over/Under': ['Over', 'Under', 'Both'], 'Matches/Differs': ['Matches', 'Differs', 'Both'], 'Even/Odd': ['Even', 'Odd', 'Both'], 'Rise/Fall': ['Rise', 'Fall', 'Both'], 'Higher/Lower': ['Higher', 'Lower', 'Both'], 'Touch/No Touch': ['Touch', 'No Touch', 'Both'], 'Multipliers': ['Up', 'Down', 'Both'], 'Call/Put': ['Call', 'Put', 'Both'], 'Turbos': ['Up', 'Down', 'Both'] }

const roundStake = (v) => Math.round(v * 100) / 100

export default function AutomatedBot({ token, accountId, accountType = 'real', balanceReady = false, onBalanceUpdate }) {
  const [tradeType, setTradeType] = useState('Digits')
  const [subTradeType, setSubTradeType] = useState('Over/Under')
  const [option, setOption] = useState('Over')
  const [predictedDigit, setPredictedDigit] = useState('3')
  const [timeframeUnit, setTimeframeUnit] = useState('Ticks')
  const [durationValue, setDurationValue] = useState(1)
  const [stake, setStake] = useState('1.00')
  const [targetProfit, setTargetProfit] = useState('50.00')
  const [stopLoss, setStopLoss] = useState('20.00')
  const [martingaleFactor, setMartingaleFactor] = useState('1.5')
  
  const [isRunning, setIsRunning] = useState(false)
  const [hasUnsettledContract, setHasUnsettledContract] = useState(false)
  const [validationError, setValidationError] = useState('')
  const [logs, setLogs] = useState(['System initialized.'])
  const [currentPL, setCurrentPL] = useState(0.00)
  const [accountBalance, setAccountBalance] = useState(null)
  const [totalTrades, setTotalTrades] = useState(0)
  const [wins, setWins] = useState(0)
  const [losses, setLosses] = useState(0)
  const [currentStake, setCurrentStake] = useState(1.00)
  const [bestMarket, setBestMarket] = useState('Scanning...')
  const [researchMarketCount, setResearchMarketCount] = useState(0)
  const [researchDiagnostics, setResearchDiagnostics] = useState([])
  const [researchCycle, setResearchCycle] = useState(null)
  
  const logRef = useRef(null); const wsRef = useRef(null); const isRunningRef = useRef(false); const reqIdRef = useRef(1)
  const tickDataRef = useRef({}); const historyBufferLimitRef = useRef(MARKET_TICK_BUFFER_SIZE); const liveTickDataRef = useRef({}); const liveTickTimesRef = useRef({}); const pipSizeBySymbolRef = useRef({}); const historySeededRef = useRef({}); const pendingLiveTicksRef = useRef({}); const lastLiveAtRef = useRef({}); const liveTickCountRef = useRef({}); const historySeededAtRef = useRef({}); const feedRetryAtRef = useRef({}); const feedFirstTickAtRef = useRef({}); const feedWatchdogRef = useRef(null); const marketSubscriptionRequestsRef = useRef({}); const historyRequestAtRef = useRef({}); const marketSubscriptionIdsRef = useRef({}); const currentStakeRef = useRef(1.00); const lastOverEntryTickRef = useRef({}); const sessionPLRef = useRef(0.00)
  const totalTradesRef = useRef(0); const winsRef = useRef(0); const lossesRef = useRef(0)
  const recoveryLedgerRef = useRef(createRecoveryLedger(1))
  const historyLoadedRef = useRef(false)
  const hasLoggedScanningRef = useRef(false); const reconnectAttemptsRef = useRef(0)
  const pingIntervalRef = useRef(null)
  const consecutiveLossesRef = useRef(0)
  const lastResearchNoticeRef = useRef('')
  const lastCalibrationNoticeRef = useRef('')
  const cycleErrorRef = useRef({ message: '', count: 0 })
  const balanceWaitLoggedRef = useRef(false)
  const shouldAutoScrollRef = useRef(true)
  const accountBalanceRef = useRef(null)
  // Research runs on its own cadence and never waits for contract settlement.
  const latestResearchRef = useRef({ updatedAt: 0, candidates: [], marketCount: 0 })
  const researchInFlightRef = useRef(false)
  const researchTimerRef = useRef(null)
  const connectionActiveRef = useRef(false)
  const connectionAttemptRef = useRef(false)
  const historyLoadInFlightRef = useRef(false)
  const activeContractMonitorRef = useRef(null)
  const researchConfigRef = useRef({})
  researchConfigRef.current = { tradeType, subTradeType, option, predictedDigit: Number(predictedDigit), ...normalizeTimeframe(tradeType, timeframeUnit, durationValue, subTradeType), timeframeMode: timeframeUnit === 'Auto' ? 'Auto' : 'Selected' }

  const activeRule = getTimeframeRule(tradeType, subTradeType)
  const activeTimeframeUnit = activeRule.units.includes(timeframeUnit) ? timeframeUnit : activeRule.defaultUnit
  const addLog = (msg) => setLogs(prev => [...prev, `[${new Date().toLocaleTimeString()}] ${msg}`].slice(-250))

  useEffect(() => { if (logRef.current && shouldAutoScrollRef.current) requestAnimationFrame(() => { if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight }) }, [logs])
  useEffect(() => { if (SUB_TRADE_TYPES[tradeType]?.length > 0) setSubTradeType(SUB_TRADE_TYPES[tradeType][0]); else setSubTradeType('') }, [tradeType])
  useEffect(() => { if (subTradeType && OPTIONS[subTradeType]) setOption(OPTIONS[subTradeType][0]) }, [subTradeType])
  useEffect(() => { const rule = getTimeframeRule(tradeType, subTradeType); const unit = rule?.defaultUnit || 'Ticks'; setTimeframeUnit(unit); setDurationValue(rule?.ranges?.[unit]?.[0] || 1) }, [tradeType])
  useEffect(() => { const rule = getTimeframeRule(tradeType, subTradeType); if (rule && !rule.units.includes(timeframeUnit)) { const unit = rule.defaultUnit; setTimeframeUnit(unit); setDurationValue(rule.ranges[unit][0]); return } const range = rule?.ranges?.[timeframeUnit]; if (range) setDurationValue(v => Math.max(range[0], Math.min(range[1], Number(v) || range[0]))) }, [tradeType, subTradeType, timeframeUnit])
  useEffect(() => { if (!isRunning) { const s = parseFloat(stake) || 1.00; setCurrentStake(s); currentStakeRef.current = s } }, [stake, isRunning])

  useEffect(() => {
    accountBalanceRef.current = null; setAccountBalance(null); balanceWaitLoggedRef.current = false
    // Immediately invalidate the previous account's visible research state.
    latestResearchRef.current = { updatedAt: 0, candidates: [], marketCount: 0 }
    tickDataRef.current = {}; liveTickDataRef.current = {}; liveTickTimesRef.current = {}
    historySeededRef.current = {}; pendingLiveTicksRef.current = {}; lastLiveAtRef.current = {}
    liveTickCountRef.current = {}; historySeededAtRef.current = {}; pipSizeBySymbolRef.current = {}
    setResearchMarketCount(0); setResearchDiagnostics([]); setResearchCycle(null); setBestMarket('Scanning...')
    if (!token || !accountId) return
    connectionActiveRef.current = true
    connectionAttemptRef.current = false

    const connectWS = async () => {
      if (!connectionActiveRef.current || connectionAttemptRef.current) return
      const existing = wsRef.current
      if (existing && existing.readyState !== WebSocket.CLOSED) return

      connectionAttemptRef.current = true
      try {
        const response = await fetch(`https://api.derivws.com/trading/v1/options/accounts/${accountId}/otp`, {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' }
        })
        const data = await response.json()
        if (!connectionActiveRef.current) return
        if (!data.data?.url) throw new Error('No WebSocket URL')
        // Another visibility/reconnect event may have established the socket
        // while the OTP request was in flight. Never replace a live socket.
        if (wsRef.current && wsRef.current.readyState !== WebSocket.CLOSED) return

        const ws = new WebSocket(data.data.url)
        wsRef.current = ws
        ws.onopen = () => {
          if (wsRef.current !== ws) { ws.close(); return }
          connectionAttemptRef.current = false
          ws.send(JSON.stringify({ balance: 1, subscribe: 1, req_id: reqIdRef.current++ }))
          // Every account connection starts with a clean, account-specific in-memory
          // state. Request live ticks immediately; history is fetched separately from Deriv.
          const selected = researchConfigRef.current || {}
          const historyCount = selected.tradeType === 'Digits' && selected.subTradeType === 'Over/Under' && selected.option === 'Over' ? 5000 : 250
          historyBufferLimitRef.current = historyCount
          historyLoadedRef.current = false
          historyLoadInFlightRef.current = false
          tickDataRef.current = {}; liveTickDataRef.current = {}; liveTickTimesRef.current = {}
          pipSizeBySymbolRef.current = {}; historySeededRef.current = {}; pendingLiveTicksRef.current = {}
          lastLiveAtRef.current = {}; liveTickCountRef.current = {}; historySeededAtRef.current = {}
          feedRetryAtRef.current = {}; historyRequestAtRef.current = {}; marketSubscriptionIdsRef.current = {}
          latestResearchRef.current = { updatedAt: 0, candidates: [], marketCount: 0 }
          setResearchMarketCount(0); setResearchDiagnostics([]); setResearchCycle(null); setBestMarket('Scanning...')
          feedFirstTickAtRef.current = {}
          marketSubscriptionRequestsRef.current = {}
          const accountLabel = accountType === 'demo' ? 'DEMO' : 'REAL'
          addLog(`[${accountLabel}] WebSocket connected. Requesting live ticks from all 13 markets; waiting for actual tick messages.`)
          for (const [, symbol] of UNIQUE_MARKETS) {
            const subscriptionReqId = reqIdRef.current++
            marketSubscriptionRequestsRef.current[subscriptionReqId] = symbol
            try { ws.send(JSON.stringify({ ticks: symbol, subscribe: 1, req_id: subscriptionReqId })) }
            catch (error) { delete marketSubscriptionRequestsRef.current[subscriptionReqId]; addLog(`[${accountLabel}] ${symbol}: LIVE SUBSCRIPTION SEND FAILED — ${String(error?.message || error).slice(0,100)}.`) }
          }
          if (feedWatchdogRef.current) clearInterval(feedWatchdogRef.current)
          feedWatchdogRef.current = setInterval(() => {
            if (wsRef.current !== ws || ws.readyState !== WebSocket.OPEN) return
            const now = Date.now()
            const fresh = UNIQUE_MARKETS.filter(([, sym]) => now - Number(lastLiveAtRef.current[sym] || 0) <= 15000 && Number(lastLiveAtRef.current[sym] || 0) > 0)
            const stale = UNIQUE_MARKETS.filter(([, sym]) => Number(lastLiveAtRef.current[sym] || 0) > 0 && now - Number(lastLiveAtRef.current[sym] || 0) > 15000)
            const never = UNIQUE_MARKETS.filter(([, sym]) => !lastLiveAtRef.current[sym])
            addLog(`[${accountLabel}] LIVE DATA CHECK: ${fresh.length}/13 fresh (tick received within 15s); ${stale.length} stale; ${never.length} never received a tick.`)
            if (never.length) addLog(`[${accountLabel}] No tick yet: ${never.map(([, sym]) => sym).join(', ')}.`)
            if (stale.length) addLog(`[${accountLabel}] Tick feed stale: ${stale.map(([, sym]) => sym).join(', ')}.`)
          }, 15000)
          void loadAllHistory()
          reconnectAttemptsRef.current = 0
          if (isRunningRef.current) addLog('Deriv connection established; restoring market feeds.')
          // Keep settlement tracking attached across socket reconnects. A bought
          // contract must still update P/L and recovery even if the feed drops.
          activeContractMonitorRef.current?.attach?.(ws)
          if (pingIntervalRef.current) clearInterval(pingIntervalRef.current)
          pingIntervalRef.current = setInterval(() => {
            if (wsRef.current === ws && ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ ping: 1, req_id: reqIdRef.current++ }))
            }
          }, 20000)
        }
        ws.onmessage = (event) => {
          if (wsRef.current !== ws) return
          try {
            const msg = JSON.parse(event.data)
            if (msg.error && msg.req_id && marketSubscriptionRequestsRef.current[msg.req_id]) {
              const failedSymbol = marketSubscriptionRequestsRef.current[msg.req_id]
              delete marketSubscriptionRequestsRef.current[msg.req_id]
              addLog(`[${accountType === 'demo' ? 'DEMO' : 'REAL'}] ${failedSymbol}: LIVE SUBSCRIPTION REJECTED — ${String(msg.error.message || msg.error.code || 'Deriv error').slice(0,140)}.`)
            }
            if (msg.msg_type === 'history' && msg.history?.prices) {
              const symbol = msg.history.symbol || msg.echo_req?.ticks_history
              if (symbol) {
                const historyPipSize = Number(msg.pip_size ?? msg.history.pip_size)
                if (Number.isInteger(historyPipSize) && historyPipSize >= 0 && historyPipSize <= 10) pipSizeBySymbolRef.current[symbol] = historyPipSize
                const pending = pendingLiveTicksRef.current[symbol] || []
                tickDataRef.current[symbol] = seedTickBuffer(msg.history.prices, pending, historyBufferLimitRef.current)
                liveTickDataRef.current[symbol] = pending.slice(-MARKET_TICK_BUFFER_SIZE)
                liveTickTimesRef.current[symbol] = liveTickTimesRef.current[symbol] || []
                historySeededRef.current[symbol] = true
                historySeededAtRef.current[symbol] = Date.now()
                if (msg.subscription?.id) marketSubscriptionIdsRef.current[symbol] = msg.subscription.id
                liveTickCountRef.current[symbol] = pending.length
                lastLiveAtRef.current[symbol] = pending.length ? Date.now() : 0
                delete pendingLiveTicksRef.current[symbol]
              }
            }
            if (msg.msg_type === 'tick' && msg.tick?.symbol) {
              const symbol = msg.tick.symbol
              const tickPipSize = Number(msg.tick.pip_size)
              if (Number.isInteger(tickPipSize) && tickPipSize >= 0 && tickPipSize <= 10) pipSizeBySymbolRef.current[symbol] = tickPipSize
              const tickAt=Date.now()
              if (msg.subscription?.id) marketSubscriptionIdsRef.current[symbol] = msg.subscription.id
              if (!feedFirstTickAtRef.current[symbol]) {
                feedFirstTickAtRef.current[symbol] = tickAt
                addLog(`[${accountType === 'demo' ? 'DEMO' : 'REAL'}] ${symbol}: FIRST LIVE TICK RECEIVED (quote ${msg.tick.quote}).`)
              }
              lastLiveAtRef.current[symbol] = tickAt
              liveTickTimesRef.current[symbol] = [...(liveTickTimesRef.current[symbol]||[]),tickAt].slice(-200)
              if (historySeededRef.current[symbol]) {
                tickDataRef.current[symbol] = appendTickBuffer(tickDataRef.current[symbol], msg.tick.quote, historyBufferLimitRef.current)
                liveTickDataRef.current[symbol] = appendTickBuffer(liveTickDataRef.current[symbol], msg.tick.quote)
                lastLiveAtRef.current[symbol] = tickAt
                liveTickCountRef.current[symbol] = (liveTickCountRef.current[symbol] || 0) + 1
              } else {
                pendingLiveTicksRef.current[symbol] = appendTickBuffer(pendingLiveTicksRef.current[symbol], msg.tick.quote)
              }
            }
            if (msg.msg_type === 'balance' && msg.balance?.balance !== undefined) {
              accountBalanceRef.current = parseFloat(msg.balance.balance)
              setAccountBalance(accountBalanceRef.current)
              if (onBalanceUpdate) onBalanceUpdate(accountBalanceRef.current)
            }
          } catch (e) {}
        }
        ws.onclose = (event) => {
          // A stale socket must never erase the newer socket's subscriptions or
          // schedule a competing reconnect.
          if (wsRef.current !== ws) return
          wsRef.current = null
          connectionAttemptRef.current = false
          const pendingSettlement = activeContractMonitorRef.current
          if (pendingSettlement?.socket === ws) {
            if (pendingSettlement.handler) ws.removeEventListener('message', pendingSettlement.handler)
            pendingSettlement.socket = null
            pendingSettlement.handler = null
            pendingSettlement.subscriptionId = null
          }
          if (pingIntervalRef.current) { clearInterval(pingIntervalRef.current); pingIntervalRef.current = null }
          if (feedWatchdogRef.current) { clearInterval(feedWatchdogRef.current); feedWatchdogRef.current = null }
          historyLoadedRef.current = false
          historyLoadInFlightRef.current = false
          addLog(`[${accountType === 'demo' ? 'DEMO' : 'REAL'}] WebSocket closed; live market data interrupted. All 13 feeds will be checked again after reconnect.`)
          liveTickDataRef.current = {}
          liveTickTimesRef.current = {}
          pipSizeBySymbolRef.current = {}
          lastOverEntryTickRef.current = {}
          liveTickCountRef.current = {}
          lastLiveAtRef.current = {}
          historySeededRef.current = {}
          historySeededAtRef.current = {}
          feedRetryAtRef.current = {}
          historyRequestAtRef.current = {}
          marketSubscriptionIdsRef.current = {}
          pendingLiveTicksRef.current = {}
          tickDataRef.current = {}
          if (researchTimerRef.current) { clearInterval(researchTimerRef.current); researchTimerRef.current = null }
          if (connectionActiveRef.current) {
            if (isRunningRef.current) addLog(event.code === 1000
              ? 'Connection closed; restoring market feeds.'
              : `Connection interrupted (${event.code}); restoring market feeds.`)
            reconnectAttemptsRef.current++
            const delay = Math.min(3000 * reconnectAttemptsRef.current, 30000)
            setTimeout(connectWS, delay)
          }
        }
      } catch (err) {
        connectionAttemptRef.current = false
        if (connectionActiveRef.current) {
          addLog('Connection setup failed; retrying.')
          reconnectAttemptsRef.current++
          const delay = Math.min(3000 * reconnectAttemptsRef.current, 30000)
          setTimeout(connectWS, delay)
        }
      } finally {
        // Leave the guard owned by the live socket once it has been created.
        if (!wsRef.current || wsRef.current.readyState === WebSocket.CLOSED) {
          connectionAttemptRef.current = false
        }
      }
    }

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        const ws = wsRef.current
        if (!ws || ws.readyState === WebSocket.CLOSED) {
          reconnectAttemptsRef.current = 0
          connectWS()
        }
      }
    }
    document.addEventListener('visibilitychange', handleVisibility)
    connectWS()
    return () => {
      connectionActiveRef.current = false
      connectionAttemptRef.current = false
      isRunningRef.current = false
      setIsRunning(false)
      accountBalanceRef.current = null
      if (wsRef.current) { const oldSocket = wsRef.current; wsRef.current = null; oldSocket.close() }
      if (pingIntervalRef.current) { clearInterval(pingIntervalRef.current); pingIntervalRef.current = null }
      if (feedWatchdogRef.current) { clearInterval(feedWatchdogRef.current); feedWatchdogRef.current = null }
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [token, accountId])

  const loadAllHistory = () => {
    if (historyLoadedRef.current || historyLoadInFlightRef.current) return Promise.resolve()
    const socket = wsRef.current
    if (!socket || socket.readyState !== WebSocket.OPEN) return Promise.resolve()
    historyLoadInFlightRef.current = true
    return new Promise((resolve) => {
      let loadedCount = 0
      let finished = false
      const listeners = []
      let completedCount = 0
      const requestStartedAt = Date.now()
      // Retry only markets whose previous history request has had time to fail.
      // This prevents a timed-out 13-market batch from stacking duplicate
      // ticks_history subscriptions every second while the research loop polls.
      const pendingMarkets = UNIQUE_MARKETS.filter(([, sym]) =>
        !historySeededRef.current[sym] &&
        requestStartedAt - Number(historyRequestAtRef.current[sym] || 0) >= 30000
      )
      const totalMarkets = pendingMarkets.length
      const allMarketsSeeded = () => UNIQUE_MARKETS.every(([, sym]) => Boolean(historySeededRef.current[sym]))
      const finish = () => {
        if (finished) return
        finished = true
        listeners.forEach(({ handler }) => socket.removeEventListener('message', handler))
        historyLoadedRef.current = allMarketsSeeded()
        historyLoadInFlightRef.current = false
        if (totalMarkets > 0 && !historyLoadedRef.current) {
          addLog(`Market history incomplete (${completedCount}/${totalMarkets} requested); unavailable markets will retry without duplicating active subscriptions.`)
        }
        resolve()
      }
      if (totalMarkets === 0) {
        historyLoadedRef.current = allMarketsSeeded()
        historyLoadInFlightRef.current = false
        return resolve()
      }
      const checkDone = () => {
        loadedCount++
        if (loadedCount >= totalMarkets) finish()
      }
      const selected = researchConfigRef.current || {}
      const historyCount = selected.tradeType === 'Digits' && selected.subTradeType === 'Over/Under' && selected.option === 'Over' ? 5000 : 250
      historyBufferLimitRef.current = historyCount
      pendingMarkets.forEach(([, sym]) => {
        const reqId = reqIdRef.current++
        historyRequestAtRef.current[sym] = requestStartedAt
        const onMessage = (event) => {
          try {
            const msg = JSON.parse(event.data)
            if (msg.req_id === reqId && (msg.msg_type === 'history' || msg.error)) {
              socket.removeEventListener('message', onMessage)
              const hasHistory = msg.msg_type === 'history' && Array.isArray(msg.history?.prices) && msg.history.prices.length > 0
              if (hasHistory) completedCount++
              if (msg.error) {
                const reason = String(msg.error.message || msg.error.code || 'Deriv rejected the history request').slice(0, 140)
                addLog(`Feed request failed for ${sym}: ${reason}.`)
              } else if (!hasHistory) {
                addLog(`Feed history empty for ${sym}; live subscription not yet researchable.`)
              }
              checkDone()
            }
          } catch (e) {}
        }
        listeners.push({ handler: onMessage })
        socket.addEventListener('message', onMessage)
        try {
          socket.send(JSON.stringify({ ticks_history: sym, count: historyCount, end: 'latest', style: 'ticks', subscribe: 0, req_id: reqId }))
        } catch (error) {
          socket.removeEventListener('message', onMessage)
          addLog(`Feed request could not be sent for ${sym}; it will retry after the feed cooldown.`)
          checkDone()
        }
      })
      setTimeout(finish, historyCount === 5000 ? 30000 : 10000)
    })
  }
  const wsRequest = (request) => {
    return new Promise((resolve, reject) => {
      const socket = wsRef.current
      if (!socket || socket.readyState !== WebSocket.OPEN) return reject(new Error('WebSocket not connected'))
      const req_id = reqIdRef.current++
      let timeoutId = null
      let settled = false
      const cleanup = () => {
        if (timeoutId) clearTimeout(timeoutId)
        socket.removeEventListener('message', onMessage)
        socket.removeEventListener('close', onClose)
        socket.removeEventListener('error', onError)
      }
      const finish = (callback, value) => {
        if (settled) return
        settled = true
        cleanup()
        callback(value)
      }
      const onMessage = (event) => {
        try {
          const msg = JSON.parse(event.data)
          if (msg.req_id !== req_id) return
          if (msg.error) finish(reject, new Error(msg.error.message || 'Deriv API error'))
          else finish(resolve, msg)
        } catch (error) {
          if (error instanceof SyntaxError) return
          finish(reject, error)
        }
      }
      const onClose = () => finish(reject, new Error('Deriv connection closed while waiting for a response'))
      const onError = () => finish(reject, new Error('Deriv connection error while waiting for a response'))
      socket.addEventListener('message', onMessage)
      socket.addEventListener('close', onClose, { once: true })
      socket.addEventListener('error', onError, { once: true })
      timeoutId = setTimeout(() => finish(reject, new Error(`Deriv request timed out (${Object.keys(request).find(key => request[key] === 1) || 'request'}).`)), 15000)
      try {
        socket.send(JSON.stringify({ ...request, req_id }))
      } catch (error) {
        finish(reject, error)
      }
    })
  }

  const monitorContract = (contract_id) => {
    return new Promise((resolve) => {
      const monitor = {
        contractId: contract_id, socket: null, handler: null, subscriptionId: null, settled: false, sellRequested: false, exitNotice: '',
        attach: (socket) => {
          if (monitor.settled || !socket || socket.readyState !== WebSocket.OPEN) return
          if (monitor.socket && monitor.handler) monitor.socket.removeEventListener('message', monitor.handler)
          monitor.socket = socket
          monitor.handler = (event) => {
            try {
              const msg = JSON.parse(event.data)
              if (msg.msg_type !== 'proposal_open_contract'
                  || msg.proposal_open_contract?.contract_id !== contract_id) return
              if (msg.subscription?.id) monitor.subscriptionId = msg.subscription.id
              const contract = msg.proposal_open_contract
              if (contract.is_sold || contract.is_expired) {
                monitor.settled = true
                socket.removeEventListener('message', monitor.handler)
                if (monitor.subscriptionId && socket.readyState === WebSocket.OPEN) {
                  socket.send(JSON.stringify({ forget: monitor.subscriptionId, req_id: reqIdRef.current++ }))
                }
                if (activeContractMonitorRef.current === monitor) activeContractMonitorRef.current = null
                setHasUnsettledContract(false)
                if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
                  wsRef.current.send(JSON.stringify({ balance: 1, subscribe: 1, req_id: reqIdRef.current++ }))
                }
                resolve(contract)
              } else {
                const exit = evaluateAutoExit({
                  contract,
                  sessionPL: sessionPLRef.current,
                  targetProfit: targetProfit,
                  stopLoss: stopLoss
                })
                setCurrentPL(exit.projectedPL ?? sessionPLRef.current + parseFloat(contract.profit || 0))
                if ((exit.action === 'sell' || exit.action === 'settle') && !monitor.exitNotice) {
                  monitor.exitNotice = exit.reason
                  isRunningRef.current = false
                  setIsRunning(false)
                  addLog(exit.action === 'sell'
                    ? `AUTO exit: configured ${exit.reason} reached; closing contract ${contract_id}.`
                    : `AUTO exit: configured ${exit.reason} reached; this contract cannot be sold early, so it will settle under Deriv rules.`)
                }
                if (exit.action === 'sell' && !monitor.sellRequested) {
                  monitor.sellRequested = true
                  socket.send(JSON.stringify({ ...exit.request, req_id: reqIdRef.current++ }))
                }
              }
            } catch (e) {}
          }
          socket.addEventListener('message', monitor.handler)
          socket.send(JSON.stringify({ proposal_open_contract: 1, contract_id, subscribe: 1, req_id: reqIdRef.current++ }))
        }
      }
      activeContractMonitorRef.current = monitor
      setHasUnsettledContract(true)
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) monitor.attach(wsRef.current)
    })
  }

  // Shared market + contract ranking. A market is considered only after fresh live ticks.
  const scanMarkets = async () => {
    const markets = UNIQUE_MARKETS.map(([name, symbol]) => ({
      name, symbol, prices: tickDataRef.current[symbol] || [], livePrices: liveTickDataRef.current[symbol] || [],
      pipSize: pipSizeBySymbolRef.current[symbol], tickTimes: liveTickTimesRef.current[symbol] || [],
      lastLiveAt: lastLiveAtRef.current[symbol] || 0,
      liveTicks: liveTickCountRef.current[symbol] || 0
    }))
    const selectedConfig = researchConfigRef.current
    const selectedOptions=selectedConfig.option==='Both'
      ? (selectedConfig.subTradeType==='Over/Under'?['Over','Under']
        : selectedConfig.subTradeType==='Matches/Differs'?['Matches','Differs']
        : selectedConfig.subTradeType==='Even/Odd'?['Even','Odd']
        : selectedConfig.subTradeType==='Rise/Fall'?['Rise','Fall']
        : selectedConfig.subTradeType==='Higher/Lower'?['Higher','Lower']
        : selectedConfig.subTradeType==='Touch/No Touch'?['Touch','No Touch']
        : selectedConfig.subTradeType==='Multipliers'||selectedConfig.subTradeType==='Turbos'?['Up','Down']
        : selectedConfig.subTradeType==='Call/Put'?['Call','Put']:[]) : [selectedConfig.option]
    const independentCandidates=[]
    const now=Date.now()
    const isOverOnly = selectedConfig.tradeType==='Digits' && selectedConfig.subTradeType==='Over/Under' && selectedConfig.option==='Over'
    // Live-feed health is measured from received tick messages, independently
    // of whether the separate historical snapshot has finished loading.
    const freshLiveMarkets = markets.filter(m => {
      const times = m.tickTimes || []
      const latestTickAt = times.length ? Number(times[times.length - 1]) : 0
      return latestTickAt > 0 && now - latestTickAt >= 0 && now - latestTickAt <= 15000
    })
    setResearchMarketCount(freshLiveMarkets.length)
    // Strategy evaluation still requires a history buffer plus at least one
    // recent live quote. A healthy live feed is counted even while history loads.
    const freshMarkets = freshLiveMarkets.filter(m =>
      (m.prices || []).length > 0 &&
      ((m.livePrices || []).length > 0 || Number(m.liveTicks) > 0 || (pendingLiveTicksRef.current[m.symbol] || []).length > 0)
    )
    for(const market of freshMarkets){
      const previousOverEntry = isOverOnly ? lastOverEntryTickRef.current[market.symbol] : null
      if (previousOverEntry) {
        const ticksSinceEntry = Number(market.liveTicks) - Number(previousOverEntry.liveTicks)
        const sameFeedGeneration = ticksSinceEntry >= 0
        if (sameFeedGeneration && (ticksSinceEntry < 3 || now - previousOverEntry.at < 1000)) continue
      }
      for(const selectedOption of selectedOptions){
        const recentPrices=(market.prices||[]).slice(-21),recentMoves=recentPrices.slice(1).map((value,index)=>Math.abs(value-recentPrices[index]))
        const meanMove=recentMoves.reduce((sum,value)=>sum+value,0)/Math.max(1,recentMoves.length)
        const barrier=selectedConfig.tradeType==='Touch & No Touch'?(recentPrices.at(-1)>=recentPrices[0]?'+':'-')+(meanMove*3).toFixed(8):selectedConfig.subTradeType==='Higher/Lower'?(selectedOption==='Higher'?'+':'-')+(meanMove*2).toFixed(8):undefined
        const profile={...selectedConfig,option:selectedOption,symbol:market.symbol,barrier}
        const learning=summarizeSystemOutcomes({systemId:TRADING_SYSTEMS.AUTOMATED_BOT,accountId,profile})
        const decision=evaluateAutomatedBot(market,{...profile,learning})
        if(!decision)continue
        independentCandidates.push({
          symbol:market.symbol,
          marketName:market.marketName||market.name||market.symbol,
          score:decision.setupScore,
          signal:decision,
          independentDecision:decision,
          qualified:true,
          profile:{tradeType:selectedConfig.tradeType,subTradeType:selectedConfig.subTradeType||'',option:selectedOption,timeframeUnit:selectedConfig.timeframeUnit,duration:Number(selectedConfig.duration)}
        })
      }
    }
    independentCandidates.sort((a,b)=>b.score-a.score)
    if (isOverOnly && independentCandidates.length === 0) {
      const waitingKey = 'over-holdout-waiting'
      if (lastCalibrationNoticeRef.current !== waitingKey) {
        addLog('Over research: waiting for a validated 90%+ out-of-sample opportunity.')
        lastCalibrationNoticeRef.current = waitingKey
      }
    } else if (isOverOnly && lastCalibrationNoticeRef.current === 'over-holdout-waiting') {
      lastCalibrationNoticeRef.current = ''
    }
    if(independentCandidates[0]){
      setBestMarket(independentCandidates[0].marketName)
    }
    latestResearchRef.current={updatedAt:now,candidates:independentCandidates,marketCount:freshMarkets.length}
    return independentCandidates
  }

  const refreshResearch = async () => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN || researchInFlightRef.current) return
    researchInFlightRef.current = true
    try { await scanMarkets() }
    catch (error) { addLog('Market research temporarily unavailable.') }
    finally { researchInFlightRef.current = false }
  }

  // The 13 live subscriptions and ranking loop are independent of trade execution.
  useEffect(() => {
    let active = true
    const ensureResearch = async () => {
      if (!active || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return
      // Renew a market subscription that was acknowledged but stopped delivering ticks.
      // This is per-market: healthy feeds remain untouched and keep scanning.
      const now = Date.now()
      let needsFeedReload = false
      for (const [, symbol] of UNIQUE_MARKETS) {
        if (!historySeededRef.current[symbol]) continue
        const lastLiveAt = Number(lastLiveAtRef.current[symbol] || 0)
        const seededAt = Number(historySeededAtRef.current[symbol] || now)
        const feedAge = lastLiveAt ? now - lastLiveAt : now - seededAt
        const lastRetryAt = Number(feedRetryAtRef.current[symbol] || 0)
        if (feedAge < 12000 || now - lastRetryAt < 30000) continue
        const socket = wsRef.current
        const subscriptionId = marketSubscriptionIdsRef.current[symbol]
        if (subscriptionId && socket?.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ forget: subscriptionId, req_id: reqIdRef.current++ }))
        }
        delete marketSubscriptionIdsRef.current[symbol]
        delete historySeededAtRef.current[symbol]
        delete lastLiveAtRef.current[symbol]
        delete liveTickCountRef.current[symbol]
        delete liveTickDataRef.current[symbol]
        delete liveTickTimesRef.current[symbol]
        delete tickDataRef.current[symbol]
        delete pendingLiveTicksRef.current[symbol]
        historySeededRef.current[symbol] = false
        feedRetryAtRef.current[symbol] = now
        needsFeedReload = true
        addLog(`Refreshing stalled live feed for ${symbol}.`)
      }
      if (needsFeedReload) historyLoadedRef.current = false
      // Start the history preload in the background. Each market becomes
      // researchable as soon as its own history and first live tick arrive;
      // one slow market must not block the other twelve.
      if (!historyLoadedRef.current && !historyLoadInFlightRef.current) void loadAllHistory()
      if (!active || researchTimerRef.current) return
      await refreshResearch()
      if (active && !researchTimerRef.current) researchTimerRef.current = setInterval(refreshResearch, 1000)
    }
    ensureResearch()
    const connectionPoll = setInterval(ensureResearch, 1000)
    return () => {
      active = false
      clearInterval(connectionPoll)
      if (researchTimerRef.current) clearInterval(researchTimerRef.current)
      researchTimerRef.current = null
    }
  }, [token, accountId])

  const runTradeCycle = async () => {
    if (!historyLoadedRef.current && !historyLoadInFlightRef.current) void loadAllHistory()

    while (isRunningRef.current) {
      try {
        if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) { await new Promise(r => setTimeout(r, 3000)); continue }
        
        // Consume the latest independently refreshed research snapshot. A stale
        // snapshot is never used for entry; the next parallel pass refreshes it.
        const researchSnapshot = latestResearchRef.current
        const refreshedQueue = Date.now() - researchSnapshot.updatedAt <= 2500 ? researchSnapshot.candidates : []
        const currentTarget = refreshedQueue[0]
        if (!currentTarget) {
          const activeFeeds = Number(researchSnapshot.marketCount || 0)
          const config = researchConfigRef.current
          const stateKey = activeFeeds < UNIQUE_MARKETS.length
            ? `feeds:${activeFeeds}` : `monitoring:${activeFeeds}`
          if (lastResearchNoticeRef.current !== stateKey) {
            addLog(activeFeeds < UNIQUE_MARKETS.length
              ? `Restoring live market feeds (${activeFeeds}/${UNIQUE_MARKETS.length}).`
              : `Monitoring ${activeFeeds} live markets; awaiting a qualified entry.`)
            lastResearchNoticeRef.current = stateKey
          }
          await new Promise(r => setTimeout(r, 1000))
          continue
        }
        hasLoggedScanningRef.current = false
        const signal = {
          ...currentTarget.signal,
          setupScore: currentTarget.score,
          growthRate: 0.01, multiplier: 100, takeProfit: Math.max(0.01, (parseFloat(targetProfit) || 0) - sessionPLRef.current), contractStopLoss: Math.max(0.01, (parseFloat(stopLoss) || 0) + sessionPLRef.current)
        }
        const accountRisk = evaluateAccountRisk({ balance: accountBalanceRef.current, sessionPL: sessionPLRef.current, targetProfit, stopLoss, nextStake: currentStakeRef.current })
        if (!accountRisk.allowEntry) {
          if (accountRisk.balanceUnavailable) { if (!balanceWaitLoggedRef.current) addLog('Waiting for account balance confirmation.'); balanceWaitLoggedRef.current = true; await new Promise(resolve => setTimeout(resolve, 1000)); continue }
          addLog(`${accountRisk.message}; new entries stopped.`); isRunningRef.current = false; setIsRunning(false); break
        }
        balanceWaitLoggedRef.current = false
        setBestMarket(currentTarget.marketName)
        
        // Recovery progression is applied once, after settlement. Reapplying it
        // while repricing the same trade compounded the martingale more than once.
        const requestedStake = roundStake(currentStakeRef.current)
        const proposalRequest = buildProposal(signal, requestedStake)
        const quoteRequestedAt = Date.now()
        const proposalRes = await wsRequest(proposalRequest)
        if (!isRunningRef.current) break
        const quoteValidation = validateProposalQuote(proposalRes, {
          receivedAt: quoteRequestedAt, now: Date.now(), maxAgeMs: 5000,
          expectedSymbol: proposalRequest.underlying_symbol,
          expectedContractType: proposalRequest.contract_type
        })
        if (!quoteValidation.valid) throw new Error(`Proposal rejected: ${quoteValidation.reason}. No purchase sent.`)
        const quoteAsk = Number(proposalRes.proposal?.ask_price)
        const quotePayout = Number(proposalRes.proposal?.payout)
        const quoteNetRate = quoteAsk > 0 && quotePayout > quoteAsk
          ? (quotePayout - quoteAsk) / quoteAsk : 0
        if (!Number.isFinite(quoteNetRate) || quoteNetRate <= 0) {
          throw new Error('Proposal rejected: no positive net winning return.')
        }
        const isOverProfile = signal.tradeType === 'Digits' && signal.subTradeType === 'Over/Under' && signal.option === 'Over'
        if (isOverProfile) {
          const overEvidence = evaluateOverExecutionEvidence(signal.features, proposalRes.proposal)
          if (!overEvidence.allowed) {
            const noticeKey = `over-evidence:${signal.symbol}:${signal.predictedDigit}:${overEvidence.reason}`
            if (lastCalibrationNoticeRef.current !== noticeKey) {
              addLog(`Over entry held: ${overEvidence.reason}`)
              lastCalibrationNoticeRef.current = noticeKey
            }
            await new Promise(resolve => setTimeout(resolve, 1000))
            continue
          }
        }
        const riskAtQuotedStake = evaluateAccountRisk({
          balance: accountBalanceRef.current, sessionPL: sessionPLRef.current,
          targetProfit, stopLoss, nextStake: requestedStake
        })
        if (!riskAtQuotedStake.allowEntry) {
          addLog(`${riskAtQuotedStake.message}; new entries stopped.`)
          isRunningRef.current = false
          setIsRunning(false)
          break
        }
        currentStakeRef.current = requestedStake
        setCurrentStake(requestedStake)
        if (accountType !== 'demo') {
          const calibration = getForwardContractCalibration(signal, proposalRes.proposal.currency || 'USD');
          const forwardGate = evaluateForwardCalibrationGate(calibration, proposalRes.proposal);
          if (!forwardGate.allowed) {
            const noticeKey = `forward:${calibration.key}:${forwardGate.reason}`;
            if (lastCalibrationNoticeRef.current !== noticeKey) {
              addLog(`Waiting for validation: ${signal.tradeType} / ${signal.subTradeType || 'default'} needs 200 demo-settled outcomes, 90% overall and recent wins, and positive quote-adjusted confidence.`);
              lastCalibrationNoticeRef.current = noticeKey;
            }
            await new Promise(resolve => setTimeout(resolve, 1000));
            continue;
          }
        } else {
          lastCalibrationNoticeRef.current = '';
        }
        const marketSnapshot = {
          prices: liveTickDataRef.current[currentTarget.symbol] || [],
          lastLiveAt: lastLiveAtRef.current[currentTarget.symbol] || 0
        }
        const liveCheck = validateLiveOpportunity(signal, marketSnapshot, { now: Date.now(), maxSignalAgeMs: 1500 })
        if (!liveCheck.valid) {
          
          continue
        }
        const entryCheck = validateEntryWindow(signal, { maxSignalAgeMs: 1500, proposalBudgetMs: 300, minimumRemainingMs: 250 })
        if (!entryCheck.valid) { ; continue }
        
        const buyRes = await wsRequest({ buy: proposalRes.proposal.id, price: proposalRes.proposal.ask_price })
        if (signal.tradeType==='Digits' && signal.subTradeType==='Over/Under' && signal.option==='Over') {
          lastOverEntryTickRef.current[currentTarget.symbol] = { liveTicks: liveTickCountRef.current[currentTarget.symbol] || 0, at: Date.now() }
        }
        addLog(`Trade opened: ${signal.market} — ${signal.option} — ${requestedStake.toFixed(2)}.`)
        
        const contractResult = await monitorContract(buyRes.buy.contract_id); if (!contractResult) break
        const profit = parseFloat(contractResult.profit || 0); const isWin = profit > 0
        cycleErrorRef.current = { message: '', count: 0 }
        recordContractOutcome(signal, { profit, stake: currentStakeRef.current, contractId: contractResult.contract_id, bot: 'Automated Bot', accountType, quote: proposalRes.proposal })
        recordSystemOutcome({ systemId: TRADING_SYSTEMS.AUTOMATED_BOT, accountId, profile: signal, outcome: { contractId: contractResult.contract_id, profit, stake: currentStakeRef.current, askPrice: proposalRes.proposal.ask_price, payout: proposalRes.proposal.payout, settledAt: Date.now() } })
        
        
        totalTradesRef.current += 1
        sessionPLRef.current += profit
        if (isWin) {
          winsRef.current += 1
          consecutiveLossesRef.current = 0
        } else {
          lossesRef.current += 1
          consecutiveLossesRef.current++
        }
        // A broker-confirmed settlement must be visible before evaluating the next stake.
        setTotalTrades(totalTradesRef.current)
        setWins(winsRef.current)
        setLosses(lossesRef.current)
        setCurrentPL(sessionPLRef.current)
        addLog(`${isWin ? 'WIN' : 'LOSS'} ${profit >= 0 ? '+' : '-'}${Math.abs(profit).toFixed(2)} | Session P/L ${sessionPLRef.current.toFixed(2)}.`)
        const quotedAsk = Number(proposalRes.proposal.ask_price)
        const quotedPayout = Number(proposalRes.proposal.payout)
        const netProfitPerUnit = quotedAsk > 0 && quotedPayout > quotedAsk ? (quotedPayout - quotedAsk) / quotedAsk : 0
        recoveryLedgerRef.current = recordRecoveryOutcome(recoveryLedgerRef.current, {
          profit, baseStakeWinProfit: (parseFloat(stake) || 1) * netProfitPerUnit
        })
        const recoveryDecision = nextRecoveryStake(recoveryLedgerRef.current, {
          baseStake: parseFloat(stake) || 1, currentStake: currentStakeRef.current,
          martingaleFactor: parseFloat(martingaleFactor) || 1, netProfitPerUnit
        })
        if (!recoveryDecision.allowed) {
          addLog('Recovery limit reached; new entries stopped.')
          isRunningRef.current = false; setIsRunning(false); break
        }
        
        currentStakeRef.current = recoveryDecision.stake
        setCurrentStake(currentStakeRef.current)
        if (sessionPLRef.current >= parseFloat(targetProfit)) { addLog(`Profit target reached (${sessionPLRef.current.toFixed(2)}); new trades stopped.`); setIsRunning(false); isRunningRef.current = false; break }
        if (sessionPLRef.current <= -parseFloat(stopLoss)) { addLog(`Configured loss limit reached (${sessionPLRef.current.toFixed(2)}); new trades stopped.`); setIsRunning(false); isRunningRef.current = false; break }
        await new Promise(r => setTimeout(r, 250))
      } catch (error) {
        if (!isRunningRef.current) break
        const message = String(error?.message || 'Unknown error').slice(0, 180)
        const previous = cycleErrorRef.current
        const count = previous.message === message ? previous.count + 1 : 1
        cycleErrorRef.current = { message, count }
        if (count === 1 || count % 5 === 0) {
          addLog(`Trading cycle error: ${message}. Retrying (repeat ${count}).`)
        }
        await new Promise(r => setTimeout(r, 2000))
      }
    }
    researchInFlightRef.current = false
  }

  const startBot = () => {
    setValidationError(''); if (!balanceReady || accountBalanceRef.current === null || !Number.isFinite(accountBalanceRef.current)) { setValidationError('Waiting for the selected account balance to be confirmed.'); return }; if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) { setValidationError('Not connected.'); return }
    isRunningRef.current = true; setIsRunning(true); sessionPLRef.current = 0; totalTradesRef.current = 0; winsRef.current = 0; lossesRef.current = 0
    currentStakeRef.current = parseFloat(stake); recoveryLedgerRef.current = createRecoveryLedger(parseFloat(stake) || 1); lastOverEntryTickRef.current = {}; hasLoggedScanningRef.current = false; reconnectAttemptsRef.current = 0
    consecutiveLossesRef.current = 0
    lastCalibrationNoticeRef.current = ''
    balanceWaitLoggedRef.current = false
    setCurrentPL(0); setTotalTrades(0); setWins(0); setLosses(0); setCurrentStake(parseFloat(stake))
    latestResearchRef.current = { updatedAt: 0, candidates: [], marketCount: 0 }
    addLog(`Bot started — analysing all 13 markets immediately. Selected: ${tradeType}${subTradeType ? ` / ${subTradeType}` : ''}. ${accountType === 'demo' ? 'Demo trades will validate this exact profile.' : 'Real entries require validated demo evidence for this contract setup.'}`)
    runTradeCycle()
  }

  const stopBot = () => { isRunningRef.current = false; setIsRunning(false); addLog('New entries stopped by user. Live market research continues.') }
  const resetBot = () => {
    if (isRunningRef.current || activeContractMonitorRef.current || hasUnsettledContract) return
    sessionPLRef.current = 0
    totalTradesRef.current = 0
    winsRef.current = 0
    lossesRef.current = 0
    consecutiveLossesRef.current = 0
    const base = parseFloat(stake) || 1
    currentStakeRef.current = base
    recoveryLedgerRef.current = createRecoveryLedger(base)
    setCurrentPL(0); setTotalTrades(0); setWins(0); setLosses(0); setCurrentStake(base)
    setLogs(['System initialized.'])
    shouldAutoScrollRef.current = true
    setValidationError('')
  }
  const rules = TIMEFRAME_RULES[tradeType]; const winRate = totalTrades > 0 ? ((wins / totalTrades) * 100).toFixed(1) : '0.0'

  return (
    <div className="h-full flex flex-col bg-gray-950 text-white p-2 overflow-hidden">
      <div className="flex items-center gap-2 pb-1 border-b border-gray-800 mb-2 flex-shrink-0">
        <div className="w-7 h-7 bg-gradient-to-br from-orange-500 to-green-500 rounded-lg flex items-center justify-center"><Zap size={16} className="text-white" /></div>
        <div><h2 className="text-base font-bold text-white">Automated Bot</h2><p className="text-[10px] text-gray-400 flex items-center gap-1"><ShieldCheck size={10} /> 13 Markets | Hard Gates</p></div>
      </div>
      {validationError && <div className="bg-red-900/20 border border-red-500/50 rounded-lg p-2 mb-2 flex items-center gap-2 flex-shrink-0"><AlertCircle size={12} className="text-red-500" /><p className="text-red-400 text-[10px] font-medium">{validationError}</p></div>}
      <div className="bg-gray-900 rounded-lg p-2 border border-gray-800 mb-2 flex-shrink-0 overflow-y-auto" style={{maxHeight: '28vh'}}>
        <h3 className="text-white font-bold text-xs flex items-center gap-1 mb-2"><Target size={12} className="text-orange-500" /> Parameters</h3>
        <div className="grid grid-cols-2 gap-2 mb-2">
          <div><label className="text-[10px] text-gray-400 uppercase font-bold">Type</label><select value={tradeType} onChange={e => setTradeType(e.target.value)} disabled={isRunning} className="w-full bg-black border border-gray-700 rounded px-2 py-1.5 text-xs mt-0.5 text-white">{TRADE_TYPES.map(t => <option key={t} className="text-white">{t}</option>)}</select></div>
          {SUB_TRADE_TYPES[tradeType]?.length > 0 && <div><label className="text-[10px] text-gray-400 uppercase font-bold">Sub Type</label><select value={subTradeType} onChange={e => setSubTradeType(e.target.value)} disabled={isRunning} className="w-full bg-black border border-gray-700 rounded px-2 py-1.5 text-xs mt-0.5 text-white">{SUB_TRADE_TYPES[tradeType].map(t => <option key={t} className="text-white">{t}</option>)}</select></div>}
        </div>
        <div className="grid grid-cols-2 gap-2 mb-2"><div><label className="text-[10px] text-gray-400 uppercase font-bold">Timeframe Unit</label><select value={activeTimeframeUnit} onChange={e => { const unit=e.target.value; setTimeframeUnit(unit); setDurationValue(getTimeframeRule(tradeType,subTradeType).ranges[unit][0]) }} disabled={isRunning} className="w-full bg-black border border-gray-700 rounded px-2 py-1.5 text-xs mt-0.5 text-white">{activeRule.units.map(unit=><option key={unit}>{unit}</option>)}</select></div><div><label className="text-[10px] text-gray-400 uppercase font-bold">Value Space ({activeRule.ranges[activeTimeframeUnit][0]}–{activeRule.ranges[activeTimeframeUnit][1]})</label><input type="number" min={activeRule.ranges[activeTimeframeUnit][0]} max={activeRule.ranges[activeTimeframeUnit][1]} step="1" value={durationValue} onChange={e=>setDurationValue(e.target.value)} disabled={isRunning || activeTimeframeUnit==='Auto'} className="w-full bg-black border border-gray-700 rounded px-2 py-1.5 text-xs mt-0.5 text-white"/></div></div>
        {subTradeType && OPTIONS[subTradeType] && <div className="mb-2"><label className="text-[10px] text-gray-400 uppercase font-bold mb-1 block">Option</label><div className="grid grid-cols-3 gap-1">{OPTIONS[subTradeType].map(opt => <button key={opt} onClick={() => setOption(opt)} disabled={isRunning} className={`py-1.5 rounded text-xs font-bold border ${option === opt ? 'bg-green-500/20 border-green-500 text-green-400' : 'bg-black border-gray-700 text-gray-400'}`}>{opt}</button>)}</div></div>}
        {(tradeType === 'Digits' && subTradeType === 'Over/Under') && <div className="mb-2"><label className="text-[10px] text-gray-400 uppercase font-bold">Barrier/Digit</label><input type="number" min="0" max="9" value={predictedDigit} onChange={e => setPredictedDigit(e.target.value)} disabled={isRunning} className="w-full bg-black border border-gray-700 rounded px-2 py-1.5 text-xs mt-0.5 text-white" /></div>}
        {tradeType === 'Touch & No Touch' && <div className="mb-2"><label className="text-[10px] text-gray-400 uppercase font-bold">Barrier</label><input type="number" value={predictedDigit} onChange={e => setPredictedDigit(e.target.value)} disabled={isRunning} className="w-full bg-black border border-gray-700 rounded px-2 py-1.5 text-xs mt-0.5 text-white" /></div>}
        <div className="grid grid-cols-2 gap-2 mb-2">
          <div><label className="text-[10px] text-gray-400 uppercase font-bold">Stake</label><input type="number" step="0.01" value={stake} onChange={e => setStake(e.target.value)} disabled={isRunning} className="w-full bg-black border border-gray-700 rounded px-2 py-1.5 text-xs mt-0.5 text-white" /></div>
          <div><label className="text-[10px] text-gray-400 uppercase font-bold">Martingale</label><input type="number" min="1" max="3" step="0.1" value={martingaleFactor} onChange={e => setMartingaleFactor(e.target.value)} disabled={isRunning} className="w-full bg-black border border-gray-700 rounded px-2 py-1.5 text-xs mt-0.5 text-white" /></div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div><label className="text-[10px] text-gray-400 uppercase font-bold">Target</label><input type="number" step="0.01" value={targetProfit} onChange={e => setTargetProfit(e.target.value)} disabled={isRunning} className="w-full bg-black border border-gray-700 rounded px-2 py-1.5 text-xs mt-0.5 text-white" /></div>
          <div><label className="text-[10px] text-gray-400 uppercase font-bold">Stop Loss</label><input type="number" step="0.01" value={stopLoss} onChange={e => setStopLoss(e.target.value)} disabled={isRunning} className="w-full bg-black border border-gray-700 rounded px-2 py-1.5 text-xs mt-0.5 text-white" /></div>
        </div>
      </div>
      <div className="bg-gray-900 rounded-lg p-2 border border-green-500/30 mb-2 flex-shrink-0">
  <h3 className="text-white font-bold text-xs mb-1 flex items-center gap-1"><TrendingUp size={12} className="text-green-500" /> Performance</h3>
  <div className="mb-1 flex justify-between items-center bg-black/50 rounded p-1"><span className="text-[9px] text-gray-400">Fresh live markets:</span><span className="text-[10px] text-green-400 font-bold">{researchMarketCount}/13 markets</span></div>
  <div className="mb-1 flex justify-between items-center bg-black/50 rounded p-1"><span className="text-[9px] text-gray-400">Research cycle:</span><span className="text-[10px] text-sky-300 font-bold">{researchCycle ? `${researchCycle.analysedMarkets}/${researchCycle.expectedMarkets} markets · ${researchCycle.cycleDurationMs}ms` : 'Waiting for first cycle'}</span></div>
  <div className="mb-1 flex justify-between items-center bg-black/50 rounded p-1"><span className="text-[9px] text-gray-400">Profile evaluations:</span><span className="text-[10px] text-sky-300 font-bold">{researchCycle ? `${researchCycle.totalMarketProfileEvaluations.toLocaleString()} · ${researchCycle.parallelMarketCount} markets × ${researchCycle.profileCount} profiles` : '—'}</span></div>
  <div className="mb-1 flex justify-between items-center bg-black/50 rounded p-1"><span className="text-[9px] text-gray-400">Best Market:</span><span className="text-[10px] text-orange-400 font-bold">{bestMarket}</span></div>
  <details className="mb-2 bg-black/40 border border-gray-800 rounded p-2 flex-shrink-0">
    <summary className="text-[10px] text-sky-300 font-bold cursor-pointer">13-market live research evidence ({researchDiagnostics.filter(row => row.analysisComplete).length}/13 fully evaluated)</summary>
    <div className="mt-2 overflow-x-auto"><table className="w-full text-[9px] text-left"><thead><tr className="text-gray-500 border-b border-gray-800"><th className="py-1 pr-2">Market</th><th className="py-1 pr-2">Status</th><th className="py-1 pr-2">Ticks</th><th className="py-1 pr-2">Profiles</th><th className="py-1 pr-2">Rank</th><th className="py-1">Last analysed</th></tr></thead><tbody>
      {researchDiagnostics.map(row => <tr key={row.symbol} className="border-b border-gray-900"><td className="py-1 pr-2 text-gray-300">{row.marketName}</td><td className={`py-1 pr-2 ${row.status === 'STALE_FEED' || row.status === 'INSUFFICIENT_LIVE_TICKS' ? 'text-orange-400' : row.analysisComplete ? 'text-green-400' : 'text-sky-300'}`}>{row.status}</td><td className="py-1 pr-2 tabular-nums">{row.liveTicks}/{row.liveBufferSize}</td><td className="py-1 pr-2 tabular-nums">{row.profileEvaluations}/{row.profileCount}</td><td className="py-1 pr-2 tabular-nums">{row.rank ?? '—'}</td><td className="py-1 tabular-nums">{row.evaluationCompletedAt ? new Date(row.evaluationCompletedAt).toLocaleTimeString() : '—'}</td></tr>)}
    </tbody></table></div>
    {researchCycle && <p className="mt-1 text-[9px] text-gray-500">Cycle {new Date(researchCycle.cycleStartedAt).toLocaleTimeString()}–{new Date(researchCycle.cycleCompletedAt).toLocaleTimeString()} · {researchCycle.rankingCount} ranked opportunities · {researchCycle.best ? `Leader: ${researchCycle.best.marketName}` : 'No current candidate'}.</p>}
  </details>
  <div className="mb-1 grid grid-cols-3 gap-1 text-center text-[9px]">
    <div className="bg-black/50 rounded p-1"><span className="text-gray-400">Account balance</span><p className="text-white font-bold">{accountBalance === null ? 'Waiting…' : '$' + accountBalance.toFixed(2)}</p></div>
    <div className="bg-black/50 rounded p-1"><span className="text-gray-400">To target</span><p className="text-green-400 font-bold">{'$' + Math.max(0, (parseFloat(targetProfit) || 0) - currentPL).toFixed(2)}</p></div>
    <div className="bg-black/50 rounded p-1"><span className="text-gray-400">Loss allowance</span><p className="text-orange-400 font-bold">{'$' + Math.max(0, (parseFloat(stopLoss) || 0) + currentPL).toFixed(2)}</p></div>
  </div>
  <div className="grid grid-cols-4 gap-1 text-center mb-1">
    <div className="bg-black/50 rounded p-1"><p className="text-[9px] text-gray-400">P/L</p><p className={`font-bold text-xs ${currentPL >= 0 ? 'text-green-500' : 'text-red-500'}`}>{currentPL >= 0 ? '+' : ''}{currentPL.toFixed(2)}</p></div>
    <div className="bg-black/50 rounded p-1"><p className="text-[9px] text-gray-400">Win Rate</p><p className="text-sky-400 font-bold text-xs">{winRate}%</p></div>
    <div className="bg-black/50 rounded p-1"><p className="text-[9px] text-gray-400">Trades</p><p className="text-white font-bold text-xs">{totalTrades}</p></div>
    <div className="bg-black/50 rounded p-1"><p className="text-[9px] text-gray-400">Next</p><p className="text-orange-400 font-bold text-xs">{currentStake.toFixed(2)}</p></div>
  </div>
  <div className="grid grid-cols-2 gap-2">
    <div className="bg-green-900/20 border border-green-500/30 rounded p-1 text-center"><p className="text-[9px] text-green-400 uppercase font-bold">Trades Won</p><p className="text-green-400 font-bold text-lg">{wins}</p></div>
    <div className="bg-red-900/20 border border-red-500/30 rounded p-1 text-center"><p className="text-[9px] text-red-400 uppercase font-bold">Trades Lost</p><p className="text-red-400 font-bold text-lg">{losses}</p></div>
  </div>
</div>
      <div className="grid grid-cols-3 gap-2 flex-shrink-0 mb-2">
        <button onClick={startBot} disabled={isRunning} className={`py-2 rounded-lg font-bold flex items-center justify-center gap-1 text-xs ${isRunning ? 'bg-gray-800 text-gray-500' : 'bg-green-500 text-black'}`}><Play size={14} /> Run</button>
        <button onClick={stopBot} disabled={!isRunning} className={`py-2 rounded-lg font-bold flex items-center justify-center gap-1 text-xs ${!isRunning ? 'bg-gray-800 text-gray-500' : 'bg-red-500 text-white'}`}><Square size={14} /> Stop</button>
        <button onClick={resetBot} disabled={isRunning || hasUnsettledContract} className={`py-2 rounded-lg font-bold flex items-center justify-center gap-1 text-xs ${isRunning?'bg-gray-900 text-gray-600':'bg-gray-800 border border-gray-700 text-orange-400'}`}><RefreshCw size={14} /> Reset</button>
      </div>
      <div className="bg-black rounded-lg border border-gray-800 overflow-hidden flex-1 min-h-0 flex flex-col">
        <div className="bg-gray-900 px-2 py-1 flex items-center justify-between gap-2 border-b border-gray-800 flex-shrink-0"><div className="flex items-center gap-1"><Terminal size={10} className="text-green-500" /><span className="text-[10px] text-gray-400 font-bold">EXECUTION LOG</span></div><button type="button" onClick={async()=>{const copied=await copyLogFeed(logs);addLog(copied?"📋 Complete log feed copied to clipboard.":"⚠️ Clipboard unavailable; try long-pressing a log entry.")}} className="text-[10px] font-semibold text-sky-300 px-2 py-1 rounded border border-gray-700 active:bg-gray-700">Copy all</button></div>
        <div ref={logRef} onScroll={() => { const el = logRef.current; if (el) shouldAutoScrollRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60 }} className="log-selectable flex-1 p-2 overflow-y-auto font-mono text-[10px] space-y-0.5" style={{scrollBehavior: 'auto'}}>
          {logs.map((log, i) => <p key={i} className={log.includes('✅') || log.includes('WON') || log.includes('TARGET') ? 'text-green-400' : log.includes('❌') || log.includes('LOST') || log.includes('Error') || log.includes('STOP') ? 'text-red-500' : log.includes('🚀') || log.includes('') || log.includes('🔬') || log.includes('⏳') || log.includes('') || log.includes('⚠️') ? 'text-sky-400' : log.includes('━━') ? 'text-gray-600' : 'text-gray-400'}>{log}</p>)}
        </div>
      </div>
    </div>
  )
}
 