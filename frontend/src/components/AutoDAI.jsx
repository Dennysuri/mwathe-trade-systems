import { useState, useRef, useEffect } from 'react'
import { Play, Square, RefreshCw, Terminal, AlertCircle, TrendingUp, Target, ShieldCheck, Activity, Lock } from 'lucide-react'
import { boundedNextStake, buildProposal, MARKET_SYMBOLS, VOLATILITY_MARKETS } from '../services/tradingCore'
import { createRecoveryLedger, nextRecoveryStake, recordRecoveryOutcome } from '../services/recoveryAccounting'
import { evaluateStrategyEnsemble, validateEntryWindow } from '../services/strategyIntelligence'
import { recordContractOutcome, getForwardContractCalibration } from '../services/contractOutcomeIntelligence'
import { evaluateAccountRisk, getAdaptiveStrategyStatus, recordAdaptiveOutcome } from '../services/adaptiveTradingIntelligence'
import { evaluateAutoExit } from '../services/autoExitManager'
import { resolveAutoContractTiming } from '../services/autoTimeframe'
import { validateProposalQuote } from '../services/derivContractValidation.js'
import { seedMarketHistory, recordMarketTick, getMarketBehaviorProfile, isMarketFresh, resetMarketBehaviorProfiles } from '../services/marketBehaviorIntelligence'
import { assessCandidateConfidence, rankValidatedCandidates } from '../services/candidateDecisionIntelligence'
import { evaluateAutoDAI } from '../services/independentSystemStrategies.js'
import { recordSystemOutcome } from '../services/systemOutcomeLedger.js'
import { TRADING_SYSTEMS } from '../services/systemIntelligenceBoundary.js'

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

const VOLATILITY_INDICES = ['Volatility 10 (1s) Index', 'Volatility 10 Index', 'Volatility 15 (1s) Index', 'Volatility 25 (1s) Index', 'Volatility 25 Index', 'Volatility 30 (1s) Index', 'Volatility 50 (1s) Index', 'Volatility 50 Index', 'Volatility 75 (1s) Index', 'Volatility 75 Index', 'Volatility 90 (1s) Index', 'Volatility 100 (1s) Index', 'Volatility 100 Index']
const SYMBOL_MAP = Object.fromEntries(VOLATILITY_MARKETS)
const MARTINGALE_FACTOR = 1.5
const TRADE_TYPES = ['Digits', 'Ups & Downs', 'Touch & No Touch', 'Multipliers', 'Accumulators', 'Vanillas', 'Turbos']
const SUB_TRADE_TYPES = { 'Digits': ['Over/Under', 'Matches/Differs', 'Even/Odd'], 'Ups & Downs': ['Rise/Fall', 'Higher/Lower'], 'Touch & No Touch': ['Touch/No Touch'], 'Multipliers': ['Multipliers'], 'Accumulators': [], 'Vanillas': ['Call/Put'], 'Turbos': ['Turbos'] }
const OPTIONS = { 'Over/Under': ['Over', 'Under', 'Both'], 'Even/Odd': ['Even', 'Odd', 'Both'], 'Matches/Differs': ['Matches', 'Differs', 'Both'], 'Rise/Fall': ['Rise', 'Fall', 'Both'], 'Higher/Lower': ['Higher', 'Lower', 'Both'], 'Touch/No Touch': ['Touch', 'No Touch', 'Both'], 'Multipliers': ['Up', 'Down', 'Both'], 'Call/Put': ['Call', 'Put', 'Both'], 'Turbos': ['Up', 'Down', 'Both'] }
const TIMEFRAME_RULES = { 'Digits': { units: ['Ticks'], defaultUnit: 'Ticks', min: 1, max: 10, fixed: false } }

const MARKET_LABEL_BY_SYMBOL = Object.fromEntries(Object.entries(SYMBOL_MAP).map(([label,symbol])=>[symbol,label]))

export default function AutoDAI({ token, accountId, balanceReady = false, onBalanceUpdate }) {
  const [isAuthenticated, setIsAuthenticated] = useState(false)
  const [password, setPassword] = useState('')
  const [passwordError, setPasswordError] = useState('')
  const [selectedMarket, setSelectedMarket] = useState('Volatility 100 (1s) Index')
  const [tradeType, setTradeType] = useState('Digits')
  const [subTradeType, setSubTradeType] = useState('Over/Under')
  const [option, setOption] = useState('Over')
  const [predictedDigit, setPredictedDigit] = useState('5')
  const [timeframeUnit, setTimeframeUnit] = useState('Auto')
  const [durationValue, setDurationValue] = useState(1)
  const [stake, setStake] = useState('0.35')
  const [targetProfit, setTargetProfit] = useState('20.00')
  const [stopLoss, setStopLoss] = useState('10.00')
  const [isRunning, setIsRunning] = useState(false)
  const [validationError, setValidationError] = useState('')
  const [logs, setLogs] = useState(() => { try { return JSON.parse(localStorage.getItem('mwathe:autod-ai-logs:v1') || 'null') || ['AI Core initialized.'] } catch { return ['AI Core initialized.'] } })
  const [currentPL, setCurrentPL] = useState(0.00)
  const [accountBalance, setAccountBalance] = useState(null)
  const [totalTrades, setTotalTrades] = useState(0)
  const [wins, setWins] = useState(0)
  const [losses, setLosses] = useState(0)
  const [currentStake, setCurrentStake] = useState(0.35)
  const [consecutiveLosses, setConsecutiveLosses] = useState(0)
  const [ws, setWs] = useState(null)
  const [currentContract, setCurrentContract] = useState(null)

  const logRef = useRef(null)
  const shouldAutoScrollRef = useRef(true)
  const accountCurrencyRef = useRef('USD')
  const accountBalanceRef = useRef(null)
  const nextTradeTimer = useRef(null)
  const isRunningRef = useRef(false)
  const wsRef = useRef(null)
  const tickHistoryRef = useRef({})
  const historySeededRef = useRef(new Set())
  const pendingLiveTicksRef = useRef({})
  const lastLiveTickAtRef = useRef({})
  const pipSizeBySymbolRef = useRef({})
  const pendingProposalRef = useRef(null)
  const pendingEntryRef = useRef(null)
  const autoExitRequestedRef = useRef(new Set())
  const contractUnavailableUntilRef = useRef({})
  const lastScanStatusRef = useRef('')
  const lastCalibrationBlockRef = useRef({})
  const researchTimerRef = useRef(null)
  const researchGenerationRef = useRef(0)
  const researchInFlightRef = useRef(null)
  const latestOpportunityRef = useRef(null)
  const sessionRef = useRef({totalTrades:0,wins:0,losses:0,lossStreak:0,stake:0.35,pl:0})
  const recoveryLedgerRef = useRef(createRecoveryLedger(0.35))
  const configRef = useRef({stake,targetProfit,stopLoss})
  configRef.current = {stake,targetProfit,stopLoss,selectedMarket,tradeType,subTradeType,option,predictedDigit,timeframeUnit:'Auto',timeframeMode:'Auto',durationValue:1}


  const addLog = (msg) => setLogs(prev => [...prev, `[${new Date().toLocaleTimeString()}] ${msg}`].slice(-2000))
  useEffect(() => { try { localStorage.setItem('mwathe:autod-ai-logs:v1', JSON.stringify(logs)) } catch {} }, [logs])
  useEffect(() => { if (logRef.current && shouldAutoScrollRef.current) logRef.current.scrollTop = logRef.current.scrollHeight }, [logs])
  useEffect(() => { if (SUB_TRADE_TYPES[tradeType]?.length > 0) setSubTradeType(SUB_TRADE_TYPES[tradeType][0]); else setSubTradeType('') }, [tradeType])
  useEffect(() => { if (subTradeType && OPTIONS[subTradeType]) setOption(OPTIONS[subTradeType][0]) }, [subTradeType])
  useEffect(() => { setTimeframeUnit('Auto'); setDurationValue(1) }, [tradeType])
  useEffect(() => { if (!isRunning) setCurrentStake(parseFloat(stake) || 0.35) }, [stake, isRunning])

  const handleLogin = async () => { setPasswordError(''); try { const response = await fetch('/api/autod-auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) }); const result = await response.json(); if (!response.ok || !result.authenticated) throw new Error(result.error || 'Authentication failed'); setIsAuthenticated(true); setPassword('') } catch (error) { setPasswordError(error.message || 'Authentication failed') } }

  useEffect(() => {
    let disposed = false
    accountBalanceRef.current = null; setAccountBalance(null)
    if (!isAuthenticated || !token || !accountId) return undefined
    const connectWS = async () => {
      try {
        const response = await fetch(`https://api.derivws.com/trading/v1/options/accounts/${accountId}/otp`, { method: 'POST', headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' } })
        const data = await response.json()
        if (disposed) return
        const wsUrl = data.data?.url
        if (!wsUrl) throw new Error('No WebSocket URL')
        const websocket = new WebSocket(wsUrl)
        wsRef.current = websocket
        websocket.onopen = () => { addLog('✅ AI Connected to Deriv'); websocket.send(JSON.stringify({ balance: 1, subscribe: 1, req_id: 1 })) }
        websocket.onmessage = (message) => {
          if (disposed || wsRef.current !== websocket) return
          try {
            const msg = JSON.parse(message.data)
            if (msg.msg_type === 'balance' && msg.balance?.currency) accountCurrencyRef.current = msg.balance.currency
            if (msg.msg_type === 'balance' && msg.balance?.balance !== undefined) { accountBalanceRef.current = Number(msg.balance.balance); setAccountBalance(accountBalanceRef.current) }
            if (msg.msg_type === 'balance' && onBalanceUpdate) onBalanceUpdate(parseFloat(msg.balance.balance))
            if (msg.msg_type === 'history' && msg.history?.prices) {
              const symbol = msg.echo_req?.ticks_history || msg.history.symbol
              if (symbol) {
                const historical = msg.history.prices.map(Number).filter(Number.isFinite).slice(-500)
                const historyPipSize = msg.pip_size ?? msg.history.pip_size
                if (historyPipSize !== null && historyPipSize !== undefined && Number.isInteger(Number(historyPipSize))) pipSizeBySymbolRef.current[symbol] = Number(historyPipSize)
                seedMarketHistory(symbol, historical, historyPipSize)
                const queuedTicks = pendingLiveTicksRef.current[symbol] || []
                tickHistoryRef.current[symbol] = [...historical, ...queuedTicks.map(tick => tick.quote)].slice(-500)
                historySeededRef.current.add(symbol)
                queuedTicks.forEach(tick => recordMarketTick(symbol, tick.quote, tick.timestamp, tick.pipSize ?? historyPipSize))
                if (queuedTicks.length) lastLiveTickAtRef.current[symbol] = queuedTicks.at(-1).timestamp
                delete pendingLiveTicksRef.current[symbol]
              }
            }
            if (msg.msg_type === 'tick' && msg.tick?.quote !== undefined) {
              const symbol = msg.tick.symbol
              const liveTick = { quote: Number(msg.tick.quote), timestamp: Date.now(), pipSize: msg.tick.pip_size }
              if (!historySeededRef.current.has(symbol)) {
                const queued = pendingLiveTicksRef.current[symbol] || []
                pendingLiveTicksRef.current[symbol] = [...queued, liveTick].slice(-500)
                return
              }
              const current = tickHistoryRef.current[symbol] || []
              tickHistoryRef.current[symbol] = [...current, liveTick.quote].slice(-500)
              if (liveTick.pipSize !== null && liveTick.pipSize !== undefined && Number.isInteger(Number(liveTick.pipSize))) pipSizeBySymbolRef.current[symbol] = Number(liveTick.pipSize)
              lastLiveTickAtRef.current[symbol] = liveTick.timestamp
              recordMarketTick(symbol, liveTick.quote, liveTick.timestamp, liveTick.pipSize)
            }
            if (msg.msg_type === 'contracts_for' && pendingProposalRef.current?.reqId === msg.req_id) {
              const pending = pendingProposalRef.current; pendingProposalRef.current = null
              if (!isRunningRef.current) { pendingEntryRef.current = null; return }
              const offered = Array.isArray(msg.contracts_for?.available) ? msg.contracts_for.available : []
              const offeredTypes = offered.map(item => item.contract_type).filter(Boolean)
              const exactContractAvailable = offeredTypes.includes(pending.proposal.contract_type)
              if (msg.error || !exactContractAvailable) {
                const rejectedSymbol = pending.proposal.underlying_symbol
                contractUnavailableUntilRef.current[rejectedSymbol] = Date.now() + 60000
                pendingEntryRef.current = null
                const reason = msg.error?.message || (offeredTypes.length ? `available: ${offeredTypes.join(', ')}` : 'Deriv returned no available contracts')
                addLog(`⛔ ${pending.proposal.contract_type} unavailable on ${rejectedSymbol} (${reason}). Skipping this market for 60s; no order sent.`)
                if (isRunningRef.current) nextTradeTimer.current = setTimeout(() => executeTrade(), 300)
              } else {
                const quoteRequestedAt=Date.now()
                if(pendingEntryRef.current){pendingEntryRef.current.quoteRequestedAt=quoteRequestedAt;pendingEntryRef.current.proposalContractType=pending.proposal.contract_type}
                websocket.send(JSON.stringify({...pending.proposal,req_id:Date.now()}))
              }
            }
            if (msg.msg_type === 'proposal') {
              if (!isRunningRef.current) { pendingEntryRef.current = null; return }
              if (msg.error) {
                pendingEntryRef.current = null
                addLog(`❌ Proposal failed: ${msg.error.message || 'Deriv rejected the proposal'}`)
                if (isRunningRef.current) nextTradeTimer.current = setTimeout(() => executeTrade(), 1000)
              } else {
                const signal = pendingEntryRef.current
                const quoteValidation=validateProposalQuote(msg,{
                  receivedAt:Number(signal?.quoteRequestedAt),now:Date.now(),maxAgeMs:5000,
                  expectedSymbol:signal?.symbol,
                  expectedContractType:signal?.proposalContractType
                })
                if(!quoteValidation.valid){
                  pendingEntryRef.current=null
                  addLog(`⛔ Proposal rejected: ${quoteValidation.reason}. No purchase sent.`)
                  if(isRunningRef.current)nextTradeTimer.current=setTimeout(()=>executeTrade(),500)
                  return
                }
                const isDemoAccount = /^VRTC/i.test(String(accountId || ''))
                const calibration = getForwardContractCalibration(
                  signal, msg.proposal.currency || accountCurrencyRef.current, msg.proposal
                )
                if (!calibration.calibrated && !isDemoAccount) {
                  pendingEntryRef.current = null
                  const signature = `${calibration.trades}:${Number(calibration.currentBreakEvenRate ?? 0).toFixed(4)}`
                  if (lastCalibrationBlockRef.current[calibration.key] !== signature) {
                    addLog(`🛡️ Real-account entry withheld for ${signal.tradeType}/${signal.subTradeType} ${signal.option} on ${signal.symbol}: ${calibration.trades}/200 exact-market demo settlements; accuracy and quote edge not yet validated.`)
                    lastCalibrationBlockRef.current[calibration.key] = signature
                  }
                  if (isRunningRef.current) nextTradeTimer.current = setTimeout(() => executeTrade(), 1000)
                  return
                }
                const recoverySignal = pendingEntryRef.current
                const baseStake = Math.max(0.01, parseFloat(configRef.current.stake) || 0.35)
                const quoteAsk = Number(msg.proposal.ask_price)
                const quotePayout = Number(msg.proposal.payout)
                const netProfitPerUnit = quoteAsk > 0 && quotePayout > quoteAsk ? (quotePayout - quoteAsk) / quoteAsk : null
                const priorStake = Number(recoverySignal?.recoveryPreviousStake ?? recoverySignal?.stake ?? sessionRef.current.stake) || baseStake
                const recoveryPlan = netProfitPerUnit > 0
                  ? nextRecoveryStake(recoveryLedgerRef.current, { baseStake, currentStake: priorStake, martingaleFactor: MARTINGALE_FACTOR, netProfitPerUnit })
                  : { allowed: true, recovered: recoveryLedgerRef.current.deficit <= 0.005, stake: recoveryLedgerRef.current.deficit > 0.005 ? boundedNextStake(baseStake, priorStake, MARTINGALE_FACTOR, 1) : baseStake, requiredStake: null, deficit: recoveryLedgerRef.current.deficit }
                if (!recoveryPlan.allowed) {
                  pendingEntryRef.current = null
                  addLog(`🛡️ Recovery entry withheld: ${recoveryPlan.reason}`)
                  if (isRunningRef.current) nextTradeTimer.current = setTimeout(() => executeTrade(), 1000)
                  return
                }
                const quotedStake = Number(recoverySignal?.stake ?? sessionRef.current.stake) || baseStake
                if (Math.abs(recoveryPlan.stake - quotedStake) > 0.005) {
                  if (recoverySignal?.recoveryStakeLocked) {
                    pendingEntryRef.current = null
                    addLog('🛡️ Recovery quote changed after stake adjustment; rescanning for a fresh quote.')
                    if (isRunningRef.current) nextTradeTimer.current = setTimeout(() => executeTrade(), 1000)
                    return
                  }
                  pendingEntryRef.current = { ...recoverySignal, stake: recoveryPlan.stake, recoveryStakeLocked: true, recoveryPreviousStake: priorStake }
                  const adjustedProposal = buildProposal(pendingEntryRef.current, recoveryPlan.stake, accountCurrencyRef.current)
                  pendingEntryRef.current.quoteRequestedAt=Date.now()
                  websocket.send(JSON.stringify(adjustedProposal))
                  return
                }
                const recoveryRisk = evaluateAccountRisk({ balance: accountBalanceRef.current, sessionPL: sessionRef.current.pl, targetProfit: configRef.current.targetProfit, stopLoss: configRef.current.stopLoss, nextStake: recoveryPlan.stake })
                if (!recoveryRisk.allowEntry) {
                  pendingEntryRef.current = null
                  addLog(`🛡️ Account guard: ${recoveryRisk.message}. New entries stopped.`)
                  isRunningRef.current = false; setIsRunning(false)
                  return
                }
                const baseStakeWinProfit = netProfitPerUnit > 0 ? baseStake * netProfitPerUnit : 0
                pendingEntryRef.current = { ...recoverySignal, stake: recoveryPlan.stake, baseStakeWinProfit, quote: { ask_price: msg.proposal.ask_price, payout: msg.proposal.payout, currency: msg.proposal.currency } }
                sessionRef.current.stake = recoveryPlan.stake
                setCurrentStake(recoveryPlan.stake)
                setTimeout(() => {
                  if (!isRunningRef.current) {
                    const prior = Number(pendingEntryRef.current?.recoveryPreviousStake ?? pendingEntryRef.current?.stake ?? sessionRef.current.stake)
                    sessionRef.current.stake = prior
                    setCurrentStake(prior)
                    pendingEntryRef.current = null
                    return
                  }
                  const gate = validateEntryWindow(pendingEntryRef.current, { maxSignalAgeMs: 2500, proposalBudgetMs: 300, minimumRemainingMs: 250, latestTickAt: lastLiveTickAtRef.current[pendingEntryRef.current?.symbol] })
                  if (!gate.valid) {
                    addLog(`⛔ Entry expired before purchase: ${gate.reason}`)
                    const prior = Number(pendingEntryRef.current?.recoveryPreviousStake ?? pendingEntryRef.current?.stake ?? sessionRef.current.stake)
                    sessionRef.current.stake = prior
                    setCurrentStake(prior)
                    pendingEntryRef.current = null
                    if (isRunningRef.current) nextTradeTimer.current = setTimeout(() => executeTrade(), 1000)
                    return
                  }
                  websocket.send(JSON.stringify({ buy: msg.proposal.id, price: msg.proposal.ask_price, req_id: Date.now() }))
                }, 200)
              }
            }
            if (msg.msg_type === 'buy') { if (msg.error) { const prior = Number(pendingEntryRef.current?.recoveryPreviousStake ?? pendingEntryRef.current?.stake ?? sessionRef.current.stake); sessionRef.current.stake = prior; setCurrentStake(prior); pendingEntryRef.current = null; addLog(`❌ Buy failed: ${msg.error.message || 'Deriv rejected the purchase'}`); setCurrentContract(null); if (isRunningRef.current) nextTradeTimer.current=setTimeout(()=>executeTrade(),1000) } else { setCurrentContract({ id: msg.buy.contract_id }); addLog(`✅ Contract: ${msg.buy.contract_id}`); websocket.send(JSON.stringify({ proposal_open_contract: 1, contract_id: msg.buy.contract_id, subscribe: 1, req_id: Date.now() })) } }
            if (msg.msg_type === 'proposal_open_contract') {
              if (!msg.error && msg.proposal_open_contract) {
                const contract = msg.proposal_open_contract
                if (contract.is_sold || contract.is_expired) {
                  handleContractResult(parseFloat(contract.profit))
                  setCurrentContract(null)
                  autoExitRequestedRef.current.delete(contract.contract_id)
                } else {
                  const activeConfig = configRef.current
                  const exit = evaluateAutoExit({
                    contract,
                    sessionPL: sessionRef.current.pl,
                    targetProfit: activeConfig.targetProfit,
                    stopLoss: activeConfig.stopLoss
                  })
                  setCurrentPL(exit.projectedPL ?? parseFloat(contract.profit || 0))
                  if (exit.action === 'sell' && !autoExitRequestedRef.current.has(contract.contract_id)) {
                    autoExitRequestedRef.current.add(contract.contract_id)
                    addLog(`AUTO exit: configured ${exit.reason} reached; closing contract ${contract.contract_id}.`)
                    websocket.send(JSON.stringify({ ...exit.request, req_id: Date.now() }))
                  } else if (exit.action === 'settle' && isRunningRef.current) {
                    addLog(`AUTO exit: configured ${exit.reason} reached; contract cannot be sold early and will settle under Deriv rules.`)
                    isRunningRef.current = false
                    setIsRunning(false)
                    if (nextTradeTimer.current) clearTimeout(nextTradeTimer.current)
                  }
                }
              }
            }
          } catch (e) { console.error(e) }
        }
        websocket.onerror = () => { if (!disposed && wsRef.current === websocket) addLog('❌ WS Error') }
        websocket.onclose = () => { if (!disposed && wsRef.current === websocket) { wsRef.current = null; setWs(null); accountBalanceRef.current = null; setAccountBalance(null); addLog('🔌 Disconnected') } }
        setWs(websocket)
      } catch (err) { if (!disposed) addLog(`❌ Connection failed`) }
    }
    connectWS()
    return () => { disposed = true; isRunningRef.current = false; setIsRunning(false); researchGenerationRef.current += 1; if (nextTradeTimer.current) { clearTimeout(nextTradeTimer.current); nextTradeTimer.current = null }; if (researchTimerRef.current) { clearTimeout(researchTimerRef.current); researchTimerRef.current = null }; accountBalanceRef.current = null; if (wsRef.current) { const oldSocket = wsRef.current; wsRef.current = null; oldSocket.close() } }
  }, [isAuthenticated, token, accountId])

  // Market research runs independently of proposal validation and contract settlement.
  // This keeps all fresh market windows under continuous review while only one contract
  // at a time is allowed to proceed through the execution pipeline.
  const runResearchCycle = async (generation = researchGenerationRef.current) => {
    if (generation !== researchGenerationRef.current) return
    const socket = wsRef.current
    if (!socket || socket.readyState !== WebSocket.OPEN || !isRunningRef.current) return
    if (researchInFlightRef.current === generation) return
    researchInFlightRef.current = generation
    try {
      const config = configRef.current
      const now = Date.now()
      const opportunityMarkets=MARKET_SYMBOLS.map(symbol=>({
        symbol,name:MARKET_LABEL_BY_SYMBOL[symbol]||symbol,
        prices:tickHistoryRef.current[symbol]||[],
        lastLiveAt:lastLiveTickAtRef.current[symbol]||0,
        liveTicks:(tickHistoryRef.current[symbol]||[]).length
      }))
      const optionsForProfile=config.option==='Both'
        ? (config.subTradeType==='Over/Under'?['Over','Under']
          :config.subTradeType==='Matches/Differs'?['Matches','Differs']
          :config.subTradeType==='Even/Odd'?['Even','Odd']
          :config.subTradeType==='Rise/Fall'?['Rise','Fall']
          :config.subTradeType==='Higher/Lower'?['Higher','Lower']
          :config.subTradeType==='Touch/No Touch'?['Touch','No Touch']
          :config.subTradeType==='Multipliers'||config.subTradeType==='Turbos'?['Up','Down']
          :config.subTradeType==='Call/Put'?['Call','Put']:[]) : [config.option]
      const independentProfiles=optionsForProfile.map(option=>({...config,option,duration:Number(config.durationValue||config.duration||1),timeframeUnit:config.timeframeUnit||'Auto'}))
      const independentCandidates=evaluateAutoDAI(opportunityMarkets,independentProfiles,{minObservations:80})
      const independentByKey=new Map(independentCandidates.map(item=>[`${item.symbol}|${item.option}`,item]))
      const candidates = (await Promise.all(MARKET_SYMBOLS
        .filter(symbol => (contractUnavailableUntilRef.current[symbol] || 0) <= now
          && historySeededRef.current.has(symbol) && isMarketFresh(symbol, now))
        .map(async symbol => {
          const ticks = tickHistoryRef.current[symbol] || []
          const report = await evaluateStrategyEnsemble(ticks, {
            tradeType: config.tradeType, subTradeType: config.subTradeType,
            option: config.option, predictedDigit: Number(config.predictedDigit),
            duration: config.durationValue, timeframeUnit: config.timeframeUnit, symbol,
            pipSize: pipSizeBySymbolRef.current[symbol]
          })
          const candidate = report.candidate || report.watchCandidate
          if (!candidate) return null
          const independentDecision=independentByKey.get(`${symbol}|${candidate.option}`)
          if(!independentDecision)return null
          const selectedSignal = {
            symbol, tradeType: config.tradeType, subTradeType: config.subTradeType,
            option: config.option === 'Both' ? candidate.option : config.option,
            predictedDigit: Number(config.predictedDigit), duration: config.durationValue,
            timeframeUnit: config.timeframeUnit
          }
          const prices = ticks.slice(-21)
          const moves = prices.slice(1).map((value, index) => value - prices[index])
          const atr = moves.reduce((sum, value) => sum + Math.abs(value), 0) / Math.max(1, moves.length)
          const marketProfile = getMarketBehaviorProfile(symbol, now)
          const thamira = assessCandidateConfidence({
            candidate, report, marketProfile, signal: selectedSignal,
            ticks, pipSize: pipSizeBySymbolRef.current[symbol]
          })
          return {
            symbol, ticks, atr, drift: ticks.at(-1) - ticks.at(-16),
            score: candidate.score, edge: Number(candidate.evidence?.conservativeEdge ?? 0),
            marketProfile, thamira, signal: selectedSignal, report,
            option: candidate.option, qualified: Boolean(report.candidate),
            researchedAt: now, sourceTickAt: lastLiveTickAtRef.current[symbol],
            independentDecision
          }
        }))).filter(Boolean)

      if (generation !== researchGenerationRef.current || !isRunningRef.current) return
      const executableCandidates = rankValidatedCandidates(candidates.filter(item =>
        item.qualified && item.thamira?.qualified
        && !getAdaptiveStrategyStatus(item.signal, now).blocked
      ))
      latestOpportunityRef.current = executableCandidates[0] || null
      if (!executableCandidates.length) {
        const scanState = candidates.length ? 'awaiting-qualified-setup' : 'building-live-evidence'
        if (lastScanStatusRef.current !== scanState) {
          addLog(candidates.length
            ? 'Scanning 13 markets; no setup has cleared the evidence and contract checks yet.'
            : 'Scanning 13 markets; live market evidence is still building.')
          lastScanStatusRef.current = scanState
        }
      } else {
        lastScanStatusRef.current = ''
        // Research continues while a trade is open; execution is invoked only when
        // the current trade lifecycle has no pending proposal, entry or contract.
        if (!pendingProposalRef.current && !pendingEntryRef.current && !currentContract) {
          executeTrade()
        }
      }
    } catch (error) {
      console.error('AutoD research cycle failed:', error)
    } finally {
      if (researchInFlightRef.current === generation) researchInFlightRef.current = null
      if (isRunningRef.current && generation === researchGenerationRef.current) {
        researchTimerRef.current = setTimeout(() => runResearchCycle(generation), 500)
      }
    }
  }

  const executeTrade = async () => {
    const socket = wsRef.current
    const config = configRef.current
    if (!socket || socket.readyState !== WebSocket.OPEN || !isRunningRef.current
      || pendingProposalRef.current || pendingEntryRef.current || currentContract) return
    const best = latestOpportunityRef.current
    if (!best || Date.now() - best.researchedAt > 1500
      || best.sourceTickAt !== lastLiveTickAtRef.current[best.symbol]) return
    latestOpportunityRef.current = null
    const ticks = best.ticks, atr = best.atr, drift = best.drift, symbol = best.symbol
    const marketLabel = MARKET_LABEL_BY_SYMBOL[symbol] || symbol
    setSelectedMarket(marketLabel)
    const direction = drift > 0 ? 'up' : drift < 0 ? 'down' : 'flat'
    const selectedOption = config.option === 'Both' ? best.option : config.option
    const target = config.tradeType === 'Digits' ? (config.subTradeType === 'Over/Under' ? Math.max(1, Math.min(8, Number(config.predictedDigit) || 5)) : Math.max(0, Math.min(9, Number(config.predictedDigit) || 0))) : Number(config.predictedDigit)
    const opportunityLabel = `${config.tradeType} / ${config.subTradeType || 'default'} / ${selectedOption}`
    addLog(`Opportunity selected: ${opportunityLabel} | ${marketLabel} (${symbol}) | validation index ${best.thamira.confidenceIndex}/100 (not a win probability) | conservative edge ${(best.edge * 100).toFixed(1)} points | setup rank ${best.score}.`)
    const isDown = ['Fall','Lower','Down','Put','No Touch','Under','Odd','Differs'].includes(selectedOption)
    if (config.tradeType !== 'Digits' && config.tradeType !== 'Accumulators' && config.tradeType !== 'Touch & No Touch' && ((direction==='up' && isDown) || (direction==='down' && !isDown))) {
      addLog('Selected direction conflicts with current tick trend; no trade sent.')
      nextTradeTimer.current = setTimeout(() => runResearchCycle(), 250)
      return
    }

    const barrier = config.tradeType === 'Digits' ? (config.subTradeType==='Over/Under'||config.subTradeType==='Matches/Differs'?String(target):'')
      : (config.tradeType==='Touch & No Touch'||config.subTradeType==='Higher/Lower') ? ((config.tradeType==='Touch & No Touch'?direction==='down':isDown)?'-':'+')+Math.max(atr*(config.tradeType==='Touch & No Touch'?3:2),Math.abs(ticks.at(-1))*0.0001).toFixed(4) : ''
    try {
      const timing = resolveAutoContractTiming({tradeType:config.tradeType,subTradeType:config.subTradeType,prices:ticks})
      const signal = {symbol,tradeType:config.tradeType,subTradeType:config.subTradeType,option:selectedOption,predictedDigit:target,barrier,duration:timing.duration,timeframeUnit:timing.timeframeUnit,timeframeMode:'Auto',createdAt:Date.now(),sourceTickAt:lastLiveTickAtRef.current[symbol],expiryEpoch:timing.expiryEpoch,growthRate:0.01,multiplier:100,takeProfit:Math.max(0.01,(parseFloat(config.targetProfit)||0)-sessionRef.current.pl),contractStopLoss:Math.max(0.01,(parseFloat(config.stopLoss)||0)+sessionRef.current.pl)}
      const accountRisk = evaluateAccountRisk({ balance: accountBalanceRef.current, sessionPL: sessionRef.current.pl, targetProfit: config.targetProfit, stopLoss: config.stopLoss, nextStake: sessionRef.current.stake })
      if (!accountRisk.allowEntry) {
        if (accountRisk.balanceUnavailable) {
          addLog('⏳ Waiting for Deriv to confirm account balance before entry.')
          nextTradeTimer.current = setTimeout(() => runResearchCycle(), 1000)
          return
        }
        addLog(`🛡️ Account guard: ${accountRisk.message}. New entries stopped.`)
        isRunningRef.current = false; setIsRunning(false); return
      }
      const adaptiveStatus = getAdaptiveStrategyStatus(signal)
      if (adaptiveStatus.blocked) { addLog(`🧠 Strategy recovery pause: this exact strategy is cooling down across all markets.`); nextTradeTimer.current = setTimeout(() => runResearchCycle(), Math.max(500, adaptiveStatus.blockedUntil - Date.now())); return }
      const proposal = buildProposal(signal,sessionRef.current.stake,accountCurrencyRef.current)
      const reqId = Date.now()
      pendingProposalRef.current = {proposal,reqId}; pendingEntryRef.current = { ...signal, stake: sessionRef.current.stake, quoteRequestedAt: null }
      addLog(`🔎 Live setup ${selectedOption}; validating ${proposal.contract_type} with Deriv.`)
      socket.send(JSON.stringify({contracts_for:symbol,req_id:reqId}))
    } catch (error) { addLog(`⛔ ${error.message}`); nextTradeTimer.current = setTimeout(() => runResearchCycle(), 1000) }
  }

  const handleContractResult = (profit) => {
    const session = sessionRef.current
    const config = configRef.current
    session.totalTrades += 1
    const settledSignal = pendingEntryRef.current || {}
    const outcomeStats = recordContractOutcome(settledSignal, { profit, stake: session.stake, contractId: currentContract?.id, bot: 'AutoD AI', accountType: /^VRTC/i.test(String(accountId || '')) ? 'demo' : 'real', quote: settledSignal.quote })
    recordSystemOutcome({ systemId: TRADING_SYSTEMS.AUTOD_AI, accountId, profile: settledSignal, outcome: { contractId: currentContract?.id, profit, stake: settledSignal.stake ?? session.stake, askPrice: settledSignal.quote?.ask_price, payout: settledSignal.quote?.payout, settledAt: Date.now() } })
    recordAdaptiveOutcome(settledSignal, { profit, stake: session.stake, bot: 'AutoD AI' })
    recoveryLedgerRef.current = recordRecoveryOutcome(recoveryLedgerRef.current, { profit, baseStakeWinProfit: Number(settledSignal.baseStakeWinProfit) || 0 })
    if (outcomeStats) addLog(`Settled ${outcomeStats.trades} exact-profile contracts; ${outcomeStats.wins} wins, ${outcomeStats.losses} losses.`)
    pendingEntryRef.current = null
    if (profit > 0) {
      session.wins += 1; session.lossStreak = 0
      addLog(`✅ AI WON +${profit.toFixed(2)}`)
    } else {
      session.losses += 1; session.lossStreak += 1
      addLog(`❌ AI LOST -${profit.toFixed(2)}`)
    }
    const baseStake = Math.max(0.01, parseFloat(config.stake) || 0.35)
    if (recoveryLedgerRef.current.deficit <= 0.005) {
      session.stake = baseStake
      addLog('Cumulative recovery complete; base stake restored.')
    } else {
      addLog(`Cumulative recovery gap: ${recoveryLedgerRef.current.deficit.toFixed(2)}; next stake will be sized from the next live quote.`)
    }
    session.pl += profit
    setTotalTrades(session.totalTrades);setWins(session.wins);setLosses(session.losses);setConsecutiveLosses(session.lossStreak);setCurrentStake(session.stake);setCurrentPL(session.pl)
    if (session.pl >= parseFloat(config.targetProfit)) { addLog(`🎯 Target hit! $${session.pl.toFixed(2)}`); setIsRunning(false); isRunningRef.current=false; return }
    if (session.pl <= -parseFloat(config.stopLoss)) { addLog(`🛑 Stop loss $${session.pl.toFixed(2)}`); setIsRunning(false); isRunningRef.current=false; return }
    if (isRunningRef.current) { addLog(`P/L: ${session.pl.toFixed(2)} | Trades: ${session.totalTrades}`); nextTradeTimer.current=setTimeout(()=>executeTrade(),1000) }
  }

  const startBot = () => { setValidationError(''); if (!balanceReady || accountBalanceRef.current === null || !Number.isFinite(accountBalanceRef.current)) { setValidationError('Waiting for the selected account balance to be confirmed.'); return }; if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) { setValidationError('Not connected.'); return }; if (nextTradeTimer.current) clearTimeout(nextTradeTimer.current); setIsRunning(true); isRunningRef.current = true; setCurrentPL(0); setTotalTrades(0); setWins(0); setLosses(0); setCurrentStake(parseFloat(stake)); setConsecutiveLosses(0); sessionRef.current={totalTrades:0,wins:0,losses:0,lossStreak:0,stake:parseFloat(stake),pl:0}; recoveryLedgerRef.current=createRecoveryLedger(parseFloat(stake)||0.35); shouldAutoScrollRef.current=true; addLog(` AutoD AI Started`); addLog('Market: autonomous scan across volatility indices'); addLog(`Target: $${targetProfit} | Stop: $${stopLoss}`); tickHistoryRef.current={}; historySeededRef.current=new Set(); pendingLiveTicksRef.current={}; lastLiveTickAtRef.current={}; latestOpportunityRef.current=null; researchGenerationRef.current += 1; researchInFlightRef.current=null; if(researchTimerRef.current) clearTimeout(researchTimerRef.current); resetMarketBehaviorProfiles(); MARKET_SYMBOLS.forEach((symbol,index)=>ws.send(JSON.stringify({ ticks_history: symbol, count: 200, end: 'latest', style: 'ticks', subscribe: 1, req_id: Date.now()+index }))); runResearchCycle() }
  const stopBot = () => { setIsRunning(false); isRunningRef.current = false; researchGenerationRef.current += 1; if (nextTradeTimer.current) { clearTimeout(nextTradeTimer.current); nextTradeTimer.current = null }; if (researchTimerRef.current) { clearTimeout(researchTimerRef.current); researchTimerRef.current = null }; latestOpportunityRef.current = null; addLog(`⏹️ AI stopped new entries; any open contract remains monitored until settlement.`) }
  const resetBot = () => {
    if (isRunningRef.current || currentContract) return
    sessionRef.current = {totalTrades:0,wins:0,losses:0,lossStreak:0,stake:parseFloat(stake)||0.35,pl:0}
    recoveryLedgerRef.current = createRecoveryLedger(parseFloat(stake)||0.35)
    setCurrentPL(0); setTotalTrades(0); setWins(0); setLosses(0); setConsecutiveLosses(0); setCurrentStake(parseFloat(stake)||0.35)
    autoExitRequestedRef.current.clear()
    latestOpportunityRef.current = null
    setLogs([])
    try { localStorage.removeItem('mwathe:autod-ai-logs:v1') } catch {}
    shouldAutoScrollRef.current=true
    setValidationError('')
  }
  const rules = TIMEFRAME_RULES[tradeType]; const winRate = totalTrades > 0 ? ((wins / totalTrades) * 100).toFixed(1) : '0.0'
  if (!isAuthenticated) {
    return (
      <div className="h-full flex items-center justify-center bg-gray-950 p-4">
        <div className="bg-gray-900 rounded-xl p-6 border border-orange-500/30 w-full max-w-sm">
          <div className="w-16 h-16 bg-orange-500/20 rounded-full flex items-center justify-center mx-auto mb-4"><Lock className="text-orange-500" size={32} /></div>
          <h2 className="text-xl font-bold text-white mb-2 text-center">AutoD AI Security</h2>
          <p className="text-gray-400 text-sm mb-6 text-center">Enter password to access AI core.</p>
          <input type="password" value={password} onChange={(e) => { setPassword(e.target.value); setPasswordError('') }} className="w-full bg-black border border-gray-700 rounded-lg px-4 py-3 text-white text-center text-lg mb-3 focus:border-orange-500 outline-none" placeholder="Enter Password" />
          {passwordError && <p className="text-red-500 text-sm mb-3 text-center">{passwordError}</p>}
          <button onClick={handleLogin} className="w-full py-3 rounded-xl bg-gradient-to-r from-orange-500 to-green-500 text-white font-bold">Unlock AI</button>
        </div>
      </div>
    )
  }

  return (
    <div className="h-full flex flex-col bg-gray-950 text-white p-2 overflow-hidden">
      <div className="flex items-center gap-2 pb-1 border-b border-gray-800 mb-2 flex-shrink-0"><div className="w-7 h-7 bg-gradient-to-br from-orange-500 to-green-500 rounded-lg flex items-center justify-center"><Activity size={16} className="text-white" /></div><div><h2 className="text-base font-bold text-white">AutoD AI</h2><p className="text-[10px] text-gray-400 flex items-center gap-1"><ShieldCheck size={10} /> Risk-Limited Trading</p></div></div>
      {validationError && <div className="bg-red-900/20 border border-red-500/50 rounded-lg p-2 mb-2 flex items-center gap-2 flex-shrink-0"><AlertCircle size={12} className="text-red-500" /><p className="text-red-400 text-[10px] font-medium">{validationError}</p></div>}
      <div className="bg-gray-900 rounded-lg p-2 border border-gray-800 mb-2 flex-shrink-0 overflow-y-auto" style={{maxHeight: '28vh'}}>
        <h3 className="text-white font-bold text-xs flex items-center gap-1 mb-2"><Target size={12} className="text-orange-500" /> Parameters</h3>
  
        <div className="grid grid-cols-2 gap-2 mb-2"><div><label className="text-[10px] text-gray-400 uppercase font-bold">Type</label><select value={tradeType} onChange={e=>setTradeType(e.target.value)} disabled={isRunning} className="w-full bg-black border border-gray-700 rounded px-2 py-1.5 text-xs mt-0.5 text-white">{TRADE_TYPES.map(t=><option key={t}>{t}</option>)}</select></div>{SUB_TRADE_TYPES[tradeType]?.length>0&&<div><label className="text-[10px] text-gray-400 uppercase font-bold">Sub Type</label><select value={subTradeType} onChange={e=>setSubTradeType(e.target.value)} disabled={isRunning} className="w-full bg-black border border-gray-700 rounded px-2 py-1.5 text-xs mt-0.5 text-white">{SUB_TRADE_TYPES[tradeType].map(t=><option key={t}>{t}</option>)}</select></div>}</div>
        {tradeType === 'Digits' && (subTradeType === 'Over/Under' || subTradeType === 'Matches/Differs') && <div className="mb-2"><label className="text-[10px] text-gray-400 uppercase font-bold">Predicted Digit / Barrier (0–9)</label><input type="number" min={subTradeType === 'Over/Under' ? 1 : 0} max={subTradeType === 'Over/Under' ? 8 : 9} step="1" value={predictedDigit} onChange={e => setPredictedDigit(e.target.value)} disabled={isRunning} className="w-full bg-black border border-gray-700 rounded px-2 py-1.5 text-xs mt-0.5 text-white" /></div>}
        {subTradeType && OPTIONS[subTradeType] && <div className="mb-2"><label className="text-[10px] text-gray-400 uppercase font-bold mb-1 block">Option</label><div className="grid grid-cols-3 gap-1">{OPTIONS[subTradeType].map(opt => <button key={opt} onClick={() => setOption(opt)} disabled={isRunning} className={`py-1.5 rounded text-xs font-bold border ${option === opt ? 'bg-green-500/20 border-green-500 text-green-400' : 'bg-black border-gray-700 text-gray-400'}`}>{opt}</button>)}</div></div>}
        <div className="grid grid-cols-2 gap-2 mb-2"><div><label className="text-[10px] text-gray-400 uppercase font-bold">Stake</label><input type="number" step="0.01" value={stake} onChange={e => setStake(e.target.value)} disabled={isRunning} className="w-full bg-black border border-gray-700 rounded px-2 py-1.5 text-xs mt-0.5 text-white" /></div><div><label className="text-[10px] text-gray-400 uppercase font-bold">Martingale</label><input type="text" value="1.5x · bounded" disabled className="w-full bg-black/50 border border-gray-700 rounded px-2 py-1.5 text-xs mt-0.5 text-orange-400" /></div></div>
        <div className="grid grid-cols-2 gap-2"><div><label className="text-[10px] text-gray-400 uppercase font-bold">Target</label><input type="number" step="0.01" value={targetProfit} onChange={e => setTargetProfit(e.target.value)} disabled={isRunning} className="w-full bg-black border border-gray-700 rounded px-2 py-1.5 text-xs mt-0.5 text-white" /></div><div><label className="text-[10px] text-gray-400 uppercase font-bold">Stop Loss</label><input type="number" step="0.01" value={stopLoss} onChange={e => setStopLoss(e.target.value)} disabled={isRunning} className="w-full bg-black border border-gray-700 rounded px-2 py-1.5 text-xs mt-0.5 text-white" /></div></div>
      </div>
      <div className="bg-gray-900 rounded-lg p-2 border border-green-500/30 mb-2 flex-shrink-0">
  <h3 className="text-white font-bold text-xs mb-1 flex items-center gap-1"><TrendingUp size={12} className="text-green-500" /> Performance</h3>
  <div className="grid grid-cols-3 gap-1 text-center mb-1">
    <div className="bg-black/50 rounded p-1"><p className="text-[9px] text-gray-400">Balance</p><p className="text-white font-bold text-xs">{accountBalance === null ? 'Waiting…' : '$' + accountBalance.toFixed(2)}</p></div>
    <div className="bg-black/50 rounded p-1"><p className="text-[9px] text-gray-400">To target</p><p className="text-green-400 font-bold text-xs">{'$' + Math.max(0, (parseFloat(targetProfit) || 0) - currentPL).toFixed(2)}</p></div>
    <div className="bg-black/50 rounded p-1"><p className="text-[9px] text-gray-400">Loss allowance</p><p className="text-orange-400 font-bold text-xs">{'$' + Math.max(0, (parseFloat(stopLoss) || 0) + currentPL).toFixed(2)}</p></div>
  </div>
  <div className="grid grid-cols-4 gap-1 text-center">
    <div className="bg-black/50 rounded p-1"><p className="text-[9px] text-gray-400">P/L</p><p className={`font-bold text-xs ${currentPL >= 0 ? 'text-green-500' : 'text-red-500'}`}>{currentPL >= 0 ? '+' : ''}{currentPL.toFixed(2)}</p></div>
    <div className="bg-black/50 rounded p-1"><p className="text-[9px] text-gray-400">Win Rate</p><p className="text-sky-400 font-bold text-xs">{winRate}%</p></div>
    <div className="bg-black/50 rounded p-1"><p className="text-[9px] text-gray-400">Trades</p><p className="text-white font-bold text-xs">{totalTrades}</p></div>
    <div className="bg-black/50 rounded p-1"><p className="text-[9px] text-gray-400">Next</p><p className="text-orange-400 font-bold text-xs">{currentStake.toFixed(2)}</p></div>
  </div>
</div>
      <div className="grid grid-cols-3 gap-2 flex-shrink-0 mb-2"><button onClick={startBot} disabled={isRunning} className={`py-2 rounded-lg font-bold flex items-center justify-center gap-1 text-xs ${isRunning ? 'bg-gray-800 text-gray-500' : 'bg-green-500 text-black'}`}><Play size={14} /> Run</button><button onClick={stopBot} disabled={!isRunning} className={`py-2 rounded-lg font-bold flex items-center justify-center gap-1 text-xs ${!isRunning ? 'bg-gray-800 text-gray-500' : 'bg-red-500 text-white'}`}><Square size={14} /> Stop</button><button onClick={resetBot} disabled={isRunning || Boolean(currentContract)} className={`py-2 rounded-lg font-bold flex items-center justify-center gap-1 text-xs ${isRunning?'bg-gray-900 text-gray-600':'bg-gray-800 border border-gray-700 text-orange-400'}`}><RefreshCw size={14} /> Reset</button></div>
      <div className="bg-black rounded-lg border border-gray-800 overflow-hidden flex-1 min-h-0 flex flex-col"><div className="bg-gray-900 px-2 py-1 flex items-center justify-between gap-2 border-b border-gray-800 flex-shrink-0"><div className="flex items-center gap-1"><Terminal size={10} className="text-green-500" /><span className="text-[10px] text-gray-400 font-bold">AI LOG</span></div><button type="button" onClick={async()=>{const copied=await copyLogFeed(logs);addLog(copied?"📋 Complete log feed copied to clipboard.":"⚠️ Clipboard unavailable; try long-pressing a log entry.")}} className="text-[10px] font-semibold text-sky-300 px-2 py-1 rounded border border-gray-700 active:bg-gray-700">Copy all</button></div><div ref={logRef} onScroll={() => { const el=logRef.current; if(el) shouldAutoScrollRef.current=el.scrollHeight-el.scrollTop-el.clientHeight<60 }} className="log-selectable flex-1 p-2 overflow-y-auto font-mono text-[10px] space-y-0.5">{logs.map((log, i) => <p key={i} className={log.includes('✅') || log.includes('WON') ? 'text-green-400' : log.includes('❌') || log.includes('LOST') ? 'text-red-500' : log.includes('🤖') || log.includes('🚀') ? 'text-sky-400' : 'text-gray-400'}>{log}</p>)}</div></div>
    </div>
  )
}
 