import { useState, useRef, useEffect } from 'react'
import { Play, Square, RefreshCw, Terminal, AlertCircle, TrendingUp, Target, ShieldCheck, Zap } from 'lucide-react'
import { buildProposal, VOLATILITY_MARKETS } from '../services/tradingCore'
import { recordTradeResult } from '../services/tradeHistory'
import { validateEntryWindow, evaluateStrategyEnsemble } from '../services/strategyIntelligence'
import { evaluateForwardCalibrationGate } from '../services/forwardCalibrationGate'
import { validateLiveOpportunity } from '../services/liveOpportunityEngine'
import { rankLiveStrategyUniverse } from '../services/strategyUniverse'
import { getForwardContractCalibration, recordContractOutcome } from '../services/contractOutcomeIntelligence'
import { evaluateAccountRisk, getAdaptiveStrategyStatus, recordAdaptiveOutcome } from '../services/adaptiveTradingIntelligence'
import { appendTickBuffer, seedTickBuffer } from '../services/marketTickBuffer'
import { createRecoveryLedger, nextRecoveryStake, recordRecoveryOutcome } from '../services/recoveryAccounting'
import { evaluateAutoExit } from '../services/autoExitManager'
import { createEntryExecutionGuard, recordSettledSetup, selectNextEligibleCandidate, candidateExecutionKey } from '../services/entryExecutionGuard'
import { TIMEFRAME_RULES, getTimeframeRule, normalizeTimeframe } from '../services/timeframeRules'
import { hasPostLossMarketConsensus } from '../services/postLossConsensus'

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

export default function AutomatedBot({ token, accountId, accountType = 'real', onBalanceUpdate }) {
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
  // Execution log is intentionally session-only. Research and feed monitoring continue silently in the background.
  const [currentPL, setCurrentPL] = useState(0.00)
  const [accountBalance, setAccountBalance] = useState(null)
  const [totalTrades, setTotalTrades] = useState(0)
  const [wins, setWins] = useState(0)
  const [losses, setLosses] = useState(0)
  const [currentStake, setCurrentStake] = useState(1.00)
  const [bestMarket, setBestMarket] = useState('Scanning...')
  const [confluenceScore, setConfluenceScore] = useState(0)
  const [researchMarketCount, setResearchMarketCount] = useState(0)
  const [researchDiagnostics, setResearchDiagnostics] = useState([])
  const [researchCycle, setResearchCycle] = useState(null)
  
  const logRef = useRef(null); const wsRef = useRef(null); const isRunningRef = useRef(false); const reqIdRef = useRef(1)
  const tickDataRef = useRef({}); const liveTickDataRef = useRef({}); const historySeededRef = useRef({}); const pendingLiveTicksRef = useRef({}); const lastLiveAtRef = useRef({}); const liveTickCountRef = useRef({}); const currentStakeRef = useRef(1.00); const sessionPLRef = useRef(0.00)
  const totalTradesRef = useRef(0); const winsRef = useRef(0); const lossesRef = useRef(0)
  const recoveryLedgerRef = useRef(createRecoveryLedger(1))
  const historyLoadedRef = useRef(false)
  const hasLoggedScanningRef = useRef(false); const reconnectAttemptsRef = useRef(0); const lastSocketActivityRef = useRef(0)
  const pingIntervalRef = useRef(null)
  const consecutiveLossesRef = useRef(0)
  const entryGuardRef = useRef(createEntryExecutionGuard())
  const lastProposalAtRef = useRef(0)
  const proposalBackoffMsRef = useRef(3000)
  const postLossValidationAtRef = useRef(0)
  const postLossLiveTickCountsRef = useRef({})
  // Only ticks received after the last losing settlement may validate recovery.
  const postLossLivePricesRef = useRef({})
  const lastResearchNoticeRef = useRef('')
  const lastCalibrationNoticeRef = useRef('')
  const balanceWaitLoggedRef = useRef(false)
  const shouldAutoScrollRef = useRef(true)
  const accountBalanceRef = useRef(null)
  const balanceAccountIdRef = useRef(accountId)
  const connectionGenerationRef = useRef(0)
  // Research runs on its own cadence and never waits for contract settlement.
  const latestResearchRef = useRef({ updatedAt: 0, candidates: [], marketCount: 0 })
  // A candidate that fails an execution-specific check is skipped for the current
  // research snapshot, allowing the next ranked market to be evaluated.
  const rejectedCandidatesRef = useRef({ researchUpdatedAt: 0, keys: new Set() })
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
  const [logs, setLogs] = useState([])
  const addLog = (msg, force = false) => {
    // Never surface background research/feed churn while the bot is idle.
    if (!force && !isRunningRef.current) return
    setLogs(prev => [...prev, `[${new Date().toLocaleTimeString()}] ${msg}`].slice(-250))
  }
  useEffect(() => { if (logRef.current && shouldAutoScrollRef.current) requestAnimationFrame(() => { if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight }) }, [logs])
  useEffect(() => { if (SUB_TRADE_TYPES[tradeType]?.length > 0) setSubTradeType(SUB_TRADE_TYPES[tradeType][0]); else setSubTradeType('') }, [tradeType])
  useEffect(() => { if (subTradeType && OPTIONS[subTradeType]) setOption(OPTIONS[subTradeType][0]) }, [subTradeType])
  useEffect(() => { const rule = getTimeframeRule(tradeType, subTradeType); const unit = rule?.defaultUnit || 'Ticks'; setTimeframeUnit(unit); setDurationValue(rule?.ranges?.[unit]?.[0] || 1) }, [tradeType])
  useEffect(() => { const rule = getTimeframeRule(tradeType, subTradeType); if (rule && !rule.units.includes(timeframeUnit)) { const unit = rule.defaultUnit; setTimeframeUnit(unit); setDurationValue(rule.ranges[unit][0]); return } const range = rule?.ranges?.[timeframeUnit]; if (range) setDurationValue(v => Math.max(range[0], Math.min(range[1], Number(v) || range[0]))) }, [tradeType, subTradeType, timeframeUnit])
  useEffect(() => { if (!isRunning) { const s = parseFloat(stake) || 1.00; setCurrentStake(s); currentStakeRef.current = s } }, [stake, isRunning])

  useEffect(() => {
    if (!token || !accountId) return
    const generation = ++connectionGenerationRef.current
    balanceAccountIdRef.current = accountId
    accountBalanceRef.current = null
    setAccountBalance(null)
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
        if (!connectionActiveRef.current || generation !== connectionGenerationRef.current) return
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
          reconnectAttemptsRef.current = 0
          if (isRunningRef.current) addLog('Deriv connection established; restoring market feeds.')
          // Keep settlement tracking attached across socket reconnects. A bought
          // contract must still update P/L and recovery even if the feed drops.
          activeContractMonitorRef.current?.attach?.(ws)
          if (pingIntervalRef.current) clearInterval(pingIntervalRef.current)
          lastSocketActivityRef.current = Date.now()
          if (pingIntervalRef.current) clearInterval(pingIntervalRef.current)
          pingIntervalRef.current = setInterval(() => {
            if (wsRef.current !== ws || ws.readyState !== WebSocket.OPEN) return
            try { ws.send(JSON.stringify({ ping: 1, req_id: reqIdRef.current++ })) }
            catch { ws.close(4000, 'heartbeat send failed'); return }
            if (Date.now() - lastSocketActivityRef.current > 75000) {
              if (isRunningRef.current) addLog('No Deriv data response for 75 seconds; reconnecting market feeds.')
              ws.close(4000, 'feed heartbeat timeout')
            }
          }, 20000)
        }
        ws.onmessage = (event) => {
          if (wsRef.current !== ws || generation !== connectionGenerationRef.current || balanceAccountIdRef.current !== accountId) return
          lastSocketActivityRef.current = Date.now()
          try {
            const msg = JSON.parse(event.data)
            if (msg.msg_type === 'history' && msg.history?.prices) {
              const symbol = msg.history.symbol || msg.echo_req?.ticks_history
              if (symbol) {
                tickDataRef.current[symbol] = seedTickBuffer(msg.history.prices, pendingLiveTicksRef.current[symbol] || [])
                liveTickDataRef.current[symbol] = []
                historySeededRef.current[symbol] = true
                lastLiveAtRef.current[symbol] = 0
                liveTickCountRef.current[symbol] = 0
                delete pendingLiveTicksRef.current[symbol]
              }
            }
            if (msg.msg_type === 'tick' && msg.tick?.symbol) {
              const symbol = msg.tick.symbol
              if (historySeededRef.current[symbol]) {
                tickDataRef.current[symbol] = appendTickBuffer(tickDataRef.current[symbol], msg.tick.quote)
                liveTickDataRef.current[symbol] = appendTickBuffer(liveTickDataRef.current[symbol], msg.tick.quote)
                lastLiveAtRef.current[symbol] = Date.now()
                liveTickCountRef.current[symbol] = (liveTickCountRef.current[symbol] || 0) + 1
                if (postLossValidationAtRef.current > 0) {
                  postLossLivePricesRef.current[symbol] = appendTickBuffer(postLossLivePricesRef.current[symbol], msg.tick.quote, 100)
                }
              } else {
                pendingLiveTicksRef.current[symbol] = appendTickBuffer(pendingLiveTicksRef.current[symbol], msg.tick.quote)
              }
            }
            if (msg.error) addLog(`Deriv feed error: ${msg.error.message || msg.error.code || 'request rejected'}`)
            if (msg.msg_type === 'balance' && msg.balance?.balance !== undefined) {
              accountBalanceRef.current = parseFloat(msg.balance.balance)
              setAccountBalance(accountBalanceRef.current)
              if (onBalanceUpdate) onBalanceUpdate(accountBalanceRef.current)
            }
          } catch (e) { addLog('A Deriv message could not be processed; feed monitoring continues.') }
        }
        ws.onerror = () => {
          if (wsRef.current === ws && isRunningRef.current) addLog('Deriv WebSocket error; waiting for connection recovery.')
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
          historyLoadedRef.current = false
          historyLoadInFlightRef.current = false
          liveTickDataRef.current = {}
          liveTickCountRef.current = {}
          if (postLossValidationAtRef.current > 0) postLossLiveTickCountsRef.current = {}
          lastLiveAtRef.current = {}
          historySeededRef.current = {}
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
      if (connectionGenerationRef.current === generation) connectionGenerationRef.current += 1
      connectionAttemptRef.current = false
      if (wsRef.current) wsRef.current.close()
      if (pingIntervalRef.current) { clearInterval(pingIntervalRef.current); pingIntervalRef.current = null }
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [token, accountId])

  const loadAllHistory = () => {
    if (historyLoadedRef.current || historyLoadInFlightRef.current) return Promise.resolve()
    historyLoadInFlightRef.current = true
    return new Promise((resolve) => {
      if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) { historyLoadInFlightRef.current = false; return resolve() }
      let loadedCount = 0
      let finished = false
      const listeners = []
      let completedCount = 0
      const pendingMarkets = UNIQUE_MARKETS.filter(([, sym]) => !historySeededRef.current[sym])
      const totalMarkets = pendingMarkets.length
      const finish = (complete = false) => {
        if (finished) return
        finished = true
        listeners.forEach(({ handler }) => wsRef.current?.removeEventListener('message', handler))
        historyLoadedRef.current = complete
        historyLoadInFlightRef.current = false
        resolve()
      }
      if (totalMarkets === 0) return finish(true)
      const checkDone = success => {
        if (success) completedCount++
        loadedCount++
        if (loadedCount >= totalMarkets) finish(completedCount === totalMarkets)
      }
      pendingMarkets.forEach(([,sym]) => {
        const reqId = reqIdRef.current++
        const onMessage = (event) => {
          try {
            const msg = JSON.parse(event.data)
            if (msg.req_id === reqId && (msg.msg_type === 'history' || msg.error)) {
              wsRef.current?.removeEventListener('message', onMessage)
              checkDone(msg.msg_type === 'history' && Array.isArray(msg.history?.prices) && msg.history.prices.length > 0)
            }
          } catch (e) {}
        }
        listeners.push({ handler: onMessage })
        wsRef.current.addEventListener('message', onMessage)
        wsRef.current.send(JSON.stringify({ ticks_history: sym, count: 250, end: 'latest', style: 'ticks', subscribe: 1, req_id: reqId }))
      })
      setTimeout(() => finish(false), 10000)
    })
  }

  const wsRequest = (request) => {
    return new Promise((resolve, reject) => {
      if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return reject(new Error('WebSocket not connected'))
      const req_id = reqIdRef.current++
      const onMessage = (event) => {
        try {
          const msg = JSON.parse(event.data)
          if (msg.req_id === req_id) {
            wsRef.current.removeEventListener('message', onMessage)
            if (msg.error) reject(new Error(msg.error.message || 'API Error'))
            else resolve(msg)
          }
        } catch (e) {}
      }
      wsRef.current.addEventListener('message', onMessage)
      wsRef.current.send(JSON.stringify({ ...request, req_id }))
      setTimeout(() => { wsRef.current.removeEventListener('message', onMessage); reject(new Error('Timeout')) }, 15000)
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
      lastLiveAt: lastLiveAtRef.current[symbol] || 0,
      liveTicks: liveTickCountRef.current[symbol] || 0
    }))
    const selectedConfig = researchConfigRef.current
    const universe = await rankLiveStrategyUniverse(markets, selectedConfig, {
      now: Date.now(), maxAgeMs: 5000, minLiveTicks: 10,
      onMarketDiagnostics: setResearchDiagnostics,
      onResearchCycle: setResearchCycle
    })
    // Execution is restricted to the user's exact contract profile; other durations
    // may be researched internally but cannot override the selected parameters.
    const now = Date.now()
    const freshMarketCount = markets.filter(m => m.lastLiveAt && now - m.lastLiveAt >= 0 && now - m.lastLiveAt <= 5000 && Number(m.liveTicks) >= 10 && (m.livePrices || []).length >= 10).length
    setResearchMarketCount(freshMarketCount)
    if (universe[0]) { setBestMarket(universe[0].marketName); setConfluenceScore(universe[0].score) }
    const eligible = universe.filter(item => {
      const selectedContractProfile = selectedConfig.tradeType === 'Accumulators'
        || selectedConfig.timeframeUnit === 'Auto'
        || (item.profile.timeframeUnit === selectedConfig.timeframeUnit
          && Number(item.profile.duration) === Number(selectedConfig.duration))
      return item.profile.tradeType === selectedConfig.tradeType
        && item.profile.subTradeType === (selectedConfig.subTradeType || '')
        && selectedContractProfile
        && item.qualified === true
    })
    latestResearchRef.current = { updatedAt: now, candidates: eligible, marketCount: freshMarketCount }
    return eligible
  }

  const refreshResearch = async () => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN || researchInFlightRef.current) return
    researchInFlightRef.current = true
    try { await scanMarkets() }
    catch (error) { /* Background research failures stay out of the execution feed. */ }
    finally { researchInFlightRef.current = false }
  }

  // The 13 live subscriptions and ranking loop are independent of trade execution.
  useEffect(() => {
    let active = true
    const ensureResearch = async () => {
      if (!active || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return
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

    tradeLoop: while (isRunningRef.current) {
      try {
        if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) { await new Promise(r => setTimeout(r, 3000)); continue }
        
        // Consume the latest independently refreshed research snapshot. A stale
        // snapshot is never used for entry; the next parallel pass refreshes it.
        const researchSnapshot = latestResearchRef.current
        const refreshedQueue = Date.now() - researchSnapshot.updatedAt <= 2500 ? researchSnapshot.candidates : []
        // Skip a blocked losing setup before ranking the next available candidate.
        // After a loss, require both a newer research pass and a fresh tick on
        // the candidate's own market; one stale leader cannot starve the queue.
        if (rejectedCandidatesRef.current.researchUpdatedAt !== researchSnapshot.updatedAt) {
          rejectedCandidatesRef.current = { researchUpdatedAt: researchSnapshot.updatedAt, keys: new Set() }
        }
        const lossStreak = consecutiveLossesRef.current
        // After a loss, require independent markets to agree on the same exact
        // contract direction. The confirmation requirement rises with the
        // consecutive-loss streak; it is not a probability or score threshold.
        const postLossAt = postLossValidationAtRef.current
        // Candidate-label agreement alone is not post-loss evidence. Every
        // market contributing to consensus must independently qualify after
        // settlement and accumulate a full fresh live-tick sample.
        const postLossFreshQueue = postLossAt
          ? (await Promise.all(refreshedQueue.map(async candidate => {
              const symbol = candidate.symbol || candidate.signal?.symbol || candidate.signal?.market
              if (!symbol || Number(lastLiveAtRef.current[symbol] || 0) <= postLossAt) return null
              const ticksSinceLoss = Number(liveTickCountRef.current[symbol] || 0)
                - Number(postLossLiveTickCountsRef.current[symbol] || 0)
              const freshPrices = postLossLivePricesRef.current[symbol] || []
              // Digits need two non-overlapping 50-observation windows; other
              // contract families retain their existing 80-observation minimum.
              const requiredFreshSamples = researchConfigRef.current.tradeType === 'Digits' ? 100 : 80
              if (ticksSinceLoss < 10 || freshPrices.length < requiredFreshSamples) return null
              const freshReport = await evaluateStrategyEnsemble(freshPrices, {
                ...researchConfigRef.current,
                symbol,
                minimumDigitEvidenceSamples: 100
              })
              if (!freshReport.ready || !freshReport.candidate) return null
              const createdAt = Date.now()
              const duration = Number(candidate.signal?.duration || researchConfigRef.current.duration || 1)
              const timeframeUnit = candidate.signal?.timeframeUnit || researchConfigRef.current.timeframeUnit || 'Ticks'
              const durationSeconds = timeframeUnit === 'Hours' ? duration * 3600
                : timeframeUnit === 'Days' ? duration * 86400
                  : timeframeUnit === 'Minutes' ? duration * 60 : duration
              const entryPoint = freshPrices.at(-1)
              const signal = {
                ...candidate.signal,
                option: freshReport.candidate.option,
                setupScore: freshReport.candidate.score,
                createdAt,
                entryPoint,
                entryDigit: researchConfigRef.current.tradeType === 'Digits'
                  ? Number(String(entryPoint).split('.').at(-1).slice(-1)) : candidate.signal?.entryDigit,
                expiryEpoch: Math.floor(createdAt / 1000) + Math.max(1, durationSeconds)
              }
              return {
                ...candidate,
                qualified: true,
                score: freshReport.candidate.score,
                report: freshReport,
                signal,
                postLossEvidence: true
              }
            }))).filter(Boolean)
          : refreshedQueue
        const postLossQueue = postLossAt
          ? postLossFreshQueue.filter(candidate => hasPostLossMarketConsensus(candidate, postLossFreshQueue, lossStreak))
          : refreshedQueue
        const currentTarget = selectNextEligibleCandidate(postLossQueue, entryGuardRef.current, {
          postLossAt: postLossValidationAtRef.current,
          researchUpdatedAt: researchSnapshot.updatedAt,
          lastLiveAtBySymbol: lastLiveAtRef.current,
          liveTickCountBySymbol: liveTickCountRef.current,
          postLossTickCountsBySymbol: postLossLiveTickCountsRef.current,
          minimumPostLossTicks: 10,
          excludedCandidateKeys: rejectedCandidatesRef.current.keys
        })
        if (!currentTarget) {
          const activeFeeds = Number(researchSnapshot.marketCount || 0)
          const config = researchConfigRef.current
          const strategyStatus = getAdaptiveStrategyStatus({
            tradeType: config.tradeType, subTradeType: config.subTradeType,
            option: config.option, predictedDigit: config.predictedDigit,
            duration: config.duration, timeframeUnit: config.timeframeUnit
          })
          // No-entry scans and feed readiness are tracked in the background, not printed.
          await new Promise(r => setTimeout(r, 1000))
          continue
        }
        hasLoggedScanningRef.current = false
        const signal = {
          ...currentTarget.signal,
          setupScore: currentTarget.score,
          growthRate: 0.01, multiplier: 100, takeProfit: Math.max(0.01, (parseFloat(targetProfit) || 0) - sessionPLRef.current), contractStopLoss: Math.max(0.01, (parseFloat(stopLoss) || 0) + sessionPLRef.current)
        }
        const liveTicksAtSelection = liveTickCountRef.current[currentTarget.symbol] || 0
        // Loss history is tracked for diagnostics, but setup score is not a
        // calibrated probability and must not impose arbitrary entry delays.
        const adaptiveGate = getAdaptiveStrategyStatus(signal, Date.now())
        if (adaptiveGate.blocked) {
          // Do not wait on one blocked market while other ranked candidates exist.
          rejectedCandidatesRef.current.keys.add(candidateExecutionKey(currentTarget))
          continue
        }
        const accountRisk = evaluateAccountRisk({ balance: accountBalanceRef.current, sessionPL: sessionPLRef.current, targetProfit, stopLoss, nextStake: currentStakeRef.current })
        if (!accountRisk.allowEntry) {
          if (accountRisk.balanceUnavailable) { if (!balanceWaitLoggedRef.current) addLog('Waiting for account balance confirmation.'); balanceWaitLoggedRef.current = true; await new Promise(resolve => setTimeout(resolve, 1000)); continue }
          addLog(`${accountRisk.message}; new entries stopped.`); isRunningRef.current = false; setIsRunning(false); break
        }
        balanceWaitLoggedRef.current = false
        setBestMarket(currentTarget.marketName); setConfluenceScore(currentTarget.score)
        
        // Reprice a bounded number of times because payout can vary with stake.
        // Do not mutate the live stake until one quote agrees with its recovery size.
        let requestedStake = roundStake(currentStakeRef.current)
        let proposalRes = null
        let quoteRecovery = null
        let quoteConverged = false
        for (let quoteAttempt = 0; quoteAttempt < 3; quoteAttempt++) {
          const proposalWait = Math.max(0, 1100 - (Date.now() - lastProposalAtRef.current))
          if (proposalWait) await new Promise(resolve => setTimeout(resolve, proposalWait))
          const proposalFreshness = validateLiveOpportunity(signal, {
            prices: liveTickDataRef.current[currentTarget.symbol] || [],
            lastLiveAt: lastLiveAtRef.current[currentTarget.symbol] || 0
          }, { now: Date.now(), maxSignalAgeMs: 1500 })
          if (!proposalFreshness.valid) {
            rejectedCandidatesRef.current.keys.add(candidateExecutionKey(currentTarget))
            break
          }
          lastProposalAtRef.current = Date.now()
          proposalRes = await wsRequest(buildProposal(signal, requestedStake))
          if (!isRunningRef.current) break
          const quoteAsk = Number(proposalRes.proposal?.ask_price)
          const quotePayout = Number(proposalRes.proposal?.payout)
          const quoteNetRate = quoteAsk > 0 && quotePayout > quoteAsk ? (quotePayout - quoteAsk) / quoteAsk : 0
          const configuredBaseStake = parseFloat(stake) || 1
          const configuredFactor = parseFloat(martingaleFactor) || 1
          // currentStakeRef already holds the permitted stake for this trade.
          // Pass its prior-step equivalent so quote validation checks that
          // amount against the strict configured progression instead of
          // multiplying it a second time.
          quoteRecovery = nextRecoveryStake(recoveryLedgerRef.current, {
            baseStake: configuredBaseStake,
            currentStake: Math.max(configuredBaseStake, requestedStake / configuredFactor),
            martingaleFactor: configuredFactor,
            netProfitPerUnit: quoteNetRate
          })
          if (!quoteRecovery.allowed) {
            // Keep researching; skip this quote rather than exceeding the
            // configured progression or permanently stopping on one payout.
            break
          }
          if (Math.abs(quoteRecovery.stake - requestedStake) < 0.01) {
            quoteConverged = true
            break
          }
          const riskAtRecoveryStake = evaluateAccountRisk({ balance: accountBalanceRef.current, sessionPL: sessionPLRef.current, targetProfit, stopLoss, nextStake: quoteRecovery.stake })
          if (!riskAtRecoveryStake.allowEntry) {
            addLog('Recovery stake exceeds the account risk limit; trading stopped.')
            isRunningRef.current = false; setIsRunning(false); break
          }
          requestedStake = roundStake(quoteRecovery.stake)
        }
        if (!isRunningRef.current) break
        if (!quoteConverged || !proposalRes?.proposal || !quoteRecovery) {
          // A stale/uneconomic quote is a rejection of this candidate for this
          // scan, not a reason to retry the same top-ranked market indefinitely.
          rejectedCandidatesRef.current.keys.add(candidateExecutionKey(currentTarget))
          await new Promise(resolve => setTimeout(resolve, 100))
          continue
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
          rejectedCandidatesRef.current.keys.add(candidateExecutionKey(currentTarget))
          continue
        }
        const entryCheck = validateEntryWindow(signal, { maxSignalAgeMs: 1500, proposalBudgetMs: 300, minimumRemainingMs: 250 })
        if (!entryCheck.valid) { rejectedCandidatesRef.current.keys.add(candidateExecutionKey(currentTarget)); continue }
        
        const buyRes = await wsRequest({ buy: proposalRes.proposal.id, price: proposalRes.proposal.ask_price })
        // Keep the post-loss gate active through research, quote and final checks.
        // Clear it only after Deriv confirms that a new contract was purchased.
        postLossValidationAtRef.current = 0
        postLossLiveTickCountsRef.current = {}
        postLossLivePricesRef.current = {}
        addLog(`Trade opened: ${signal.market} — ${signal.option} — ${requestedStake.toFixed(2)}.`)
        
        const contractResult = await monitorContract(buyRes.buy.contract_id); if (!contractResult) break
        const profit = parseFloat(contractResult.profit || 0); const isWin = profit > 0
        recordTradeResult({ bot: 'Automated Bot', accountId, accountType, contractId: contractResult.contract_id, market: signal.market || signal.symbol, contractType: signal.tradeType, option: signal.option, stake: currentStakeRef.current, profit, currency: proposalRes.proposal.currency || 'USD' })
        recordContractOutcome(signal, { profit, stake: currentStakeRef.current, contractId: contractResult.contract_id, bot: 'Automated Bot', accountType, quote: proposalRes.proposal })
        recordAdaptiveOutcome(signal, { profit, stake: currentStakeRef.current, score: currentTarget.score, bot: 'Automated Bot' })
        
        
        totalTradesRef.current += 1
        sessionPLRef.current += profit
        const settledLiveTickCount = liveTickCountRef.current[currentTarget.symbol] || liveTicksAtSelection
        if (isWin) {
          winsRef.current += 1
          consecutiveLossesRef.current = 0
          recordSettledSetup(entryGuardRef.current, signal, settledLiveTickCount, true)
        } else {
          lossesRef.current += 1
          consecutiveLossesRef.current++
          recordSettledSetup(entryGuardRef.current, signal, settledLiveTickCount, false)
          postLossValidationAtRef.current = Date.now()
          postLossLiveTickCountsRef.current = { ...liveTickCountRef.current }
          postLossLivePricesRef.current = {}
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
        const configuredBaseStake = parseFloat(stake) || 1
        const configuredFactor = parseFloat(martingaleFactor) || 1
        // Progress exactly by the configured multiplier while a deficit remains.
        // The next live quote separately proves whether that stake can satisfy
        // the recovery requirement; an inadequate quote is skipped, not upsized.
        currentStakeRef.current = recoveryLedgerRef.current.deficit <= 0.005
          ? roundStake(configuredBaseStake)
          : roundStake(currentStakeRef.current * configuredFactor)
        setCurrentStake(currentStakeRef.current)
        if (sessionPLRef.current >= parseFloat(targetProfit)) { addLog(`Profit target reached (${sessionPLRef.current.toFixed(2)}); new trades stopped.`); setIsRunning(false); isRunningRef.current = false; break }
        if (sessionPLRef.current <= -parseFloat(stopLoss)) { addLog(`Configured loss limit reached (${sessionPLRef.current.toFixed(2)}); new trades stopped.`); setIsRunning(false); isRunningRef.current = false; break }
        await new Promise(r => setTimeout(r, 250))
      } catch (error) {
        if (!isRunningRef.current) break
        const message = String(error?.message || error || '')
        if (/rate.?limit|too many requests|proposal.*limit/i.test(message)) {
          const waitMs = Math.min(30000, Math.max(3000, proposalBackoffMsRef.current))
          proposalBackoffMsRef.current = Math.min(30000, waitMs * 2)
          addLog('Deriv proposal rate limit; pausing new quotes for ' + (waitMs / 1000).toFixed(0) + 's and refreshing the market signal.')
          await new Promise(resolve => setTimeout(resolve, waitMs))
          continue tradeLoop
        }
        proposalBackoffMsRef.current = 3000
        addLog('Trading cycle error; retrying after a pause.')
        await new Promise(r => setTimeout(r, 2000))
      }
    }
    researchInFlightRef.current = false
  }

  const startBot = () => {
    setValidationError('')
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) { setValidationError('Not connected to the selected account. Wait for the account connection to recover.'); return }
    if (balanceAccountIdRef.current !== accountId || !Number.isFinite(accountBalanceRef.current)) { setValidationError('Waiting for balance confirmation from the selected account. Trading has not started.'); return }
    isRunningRef.current = true; setIsRunning(true); sessionPLRef.current = 0; totalTradesRef.current = 0; winsRef.current = 0; lossesRef.current = 0
    currentStakeRef.current = parseFloat(stake); recoveryLedgerRef.current = createRecoveryLedger(parseFloat(stake) || 1); hasLoggedScanningRef.current = false; reconnectAttemptsRef.current = 0
    consecutiveLossesRef.current = 0
    entryGuardRef.current = createEntryExecutionGuard()
    lastProposalAtRef.current = 0
    proposalBackoffMsRef.current = 3000
    postLossValidationAtRef.current = 0
    postLossLiveTickCountsRef.current = {}
    postLossLivePricesRef.current = {}
    rejectedCandidatesRef.current = { researchUpdatedAt: 0, keys: new Set() }
    lastCalibrationNoticeRef.current = ''
    balanceWaitLoggedRef.current = false
    setCurrentPL(0); setTotalTrades(0); setWins(0); setLosses(0); setCurrentStake(parseFloat(stake)); setConfluenceScore(0)
    addLog(`Bot started — monitoring 13 markets. Selected: ${tradeType}${subTradeType ? ` / ${subTradeType}` : ''}. ${accountType === 'demo' ? 'Demo trades will validate this exact profile.' : 'Real entries require validated demo evidence for this contract setup.'}`); runTradeCycle()
  }

  const stopBot = () => { isRunningRef.current = false; setIsRunning(false); addLog('New entries stopped; live research continues silently in the background.', true) }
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
    setLogs([])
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
        {tradeType !== 'Multipliers' && tradeType !== 'Accumulators' && (<div className="grid grid-cols-2 gap-2 mb-2"><div><label className="text-[10px] text-gray-400 uppercase font-bold">Timeframe Unit</label><select value={activeTimeframeUnit} onChange={e => { const unit=e.target.value; setTimeframeUnit(unit); setDurationValue(getTimeframeRule(tradeType,subTradeType).ranges[unit][0]) }} disabled={isRunning} className="w-full bg-black border border-gray-700 rounded px-2 py-1.5 text-xs mt-0.5 text-white">{activeRule.units.map(unit=><option key={unit}>{unit}</option>)}</select></div><div><label className="text-[10px] text-gray-400 uppercase font-bold">Value Space ({activeRule.ranges[activeTimeframeUnit][0]}–{activeRule.ranges[activeTimeframeUnit][1]})</label><input type="number" min={activeRule.ranges[activeTimeframeUnit][0]} max={activeRule.ranges[activeTimeframeUnit][1]} step="1" value={durationValue} onChange={e=>setDurationValue(e.target.value)} disabled={isRunning || activeTimeframeUnit==='Auto'} className="w-full bg-black border border-gray-700 rounded px-2 py-1.5 text-xs mt-0.5 text-white"/></div></div>)}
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
  <div className="mb-1 flex justify-between items-center bg-black/50 rounded p-1"><span className="text-[9px] text-gray-400">Confluence Score:</span><span className={`text-[10px] font-bold ${confluenceScore >= 70 ? 'text-green-400' : 'text-orange-400'}`}>{confluenceScore.toFixed(0)}%</span></div>
  <details className="mb-2 bg-black/40 border border-gray-800 rounded p-2 flex-shrink-0">
    <summary className="text-[10px] text-sky-300 font-bold cursor-pointer">13-market live research evidence ({researchDiagnostics.filter(row => row.analysisComplete).length}/13 fully evaluated)</summary>
    <div className="mt-2 overflow-x-auto"><table className="w-full text-[9px] text-left"><thead><tr className="text-gray-500 border-b border-gray-800"><th className="py-1 pr-2">Market</th><th className="py-1 pr-2">Status</th><th className="py-1 pr-2">Ticks</th><th className="py-1 pr-2">Profiles</th><th className="py-1 pr-2">Rank</th><th className="py-1 pr-2">Score</th><th className="py-1">Last analysed</th></tr></thead><tbody>
      {researchDiagnostics.map(row => <tr key={row.symbol} className="border-b border-gray-900"><td className="py-1 pr-2 text-gray-300">{row.marketName}</td><td className={`py-1 pr-2 ${row.status === 'STALE_FEED' || row.status === 'INSUFFICIENT_LIVE_TICKS' ? 'text-orange-400' : row.analysisComplete ? 'text-green-400' : 'text-sky-300'}`}>{row.status}</td><td className="py-1 pr-2 tabular-nums">{row.liveTicks}/{row.liveBufferSize}</td><td className="py-1 pr-2 tabular-nums">{row.profileEvaluations}/{row.profileCount}</td><td className="py-1 pr-2 tabular-nums">{row.rank ?? '—'}</td><td className="py-1 pr-2 tabular-nums">{row.score == null ? '—' : row.score.toFixed(0)}</td><td className="py-1 tabular-nums">{row.evaluationCompletedAt ? new Date(row.evaluationCompletedAt).toLocaleTimeString() : '—'}</td></tr>)}
    </tbody></table></div>
    {researchCycle && <p className="mt-1 text-[9px] text-gray-500">Cycle {new Date(researchCycle.cycleStartedAt).toLocaleTimeString()}–{new Date(researchCycle.cycleCompletedAt).toLocaleTimeString()} · {researchCycle.rankingCount} ranked opportunities · {researchCycle.best ? `Leader: ${researchCycle.best.marketName} (${researchCycle.best.score.toFixed(0)})` : 'No current candidate'}.</p>}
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
 