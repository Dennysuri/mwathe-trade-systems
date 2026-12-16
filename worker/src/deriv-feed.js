import WebSocket from 'ws'

export const MARKETS = [
  'R_10', '1HZ10V', 'R_25', '1HZ25V', 'R_50', '1HZ50V',
  'R_75', '1HZ75V', 'R_100', '1HZ100V', '1HZ15V', '1HZ30V', '1HZ90V',
]

const OTP_ENDPOINT = accountId => `https://api.derivws.com/trading/v1/options/accounts/${encodeURIComponent(accountId)}/otp`

export class DerivFeed {
  constructor({ session, onStatus = () => {}, onTick = () => {}, onHistory = () => {}, onBalance = () => {} }) {
    this.session = session
    this.onStatus = onStatus
    this.onTick = onTick
    this.onHistory = onHistory
    this.onBalance = onBalance
    this.socket = null
    this.retryTimer = null
    this.stopped = false
    this.retryMs = 1000
    this.generation = 0
  }

  async start() {
    this.stopped = false
    await this.connect()
  }

  async connect() {
    if (this.stopped || this.socket?.readyState === WebSocket.OPEN || this.socket?.readyState === WebSocket.CONNECTING) return
    const generation = ++this.generation
    try {
      const response = await fetch(OTP_ENDPOINT(this.session.accountId), {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.session.token}`, 'Content-Type': 'application/json' },
      })
      if (!response.ok) throw new Error(`Deriv OTP request failed (${response.status})`)
      const payload = await response.json()
      const url = payload.data?.url
      if (!url) throw new Error('Deriv did not return a WebSocket URL')
      if (this.stopped || generation !== this.generation) return
      const socket = new WebSocket(url)
      this.socket = socket
      socket.on('open', () => {
        if (this.socket !== socket) return socket.close()
        this.retryMs = 1000
        socket.send(JSON.stringify({ balance: 1, subscribe: 1 }))
        MARKETS.forEach((symbol, index) => socket.send(JSON.stringify({
          ticks_history: symbol, count: 500, end: 'latest', style: 'ticks', subscribe: 1, req_id: 910000 + index,
        })))
        this.onStatus({ state: 'connected', marketsRequested: MARKETS.length })
      })
      socket.on('message', raw => {
        if (this.socket !== socket) return
        let message
        try { message = JSON.parse(raw.toString()) } catch { return }
        if (message.msg_type === 'history' && message.history) {
          const symbol = message.echo_req?.ticks_history
          const prices = message.history.prices || []
          const times = message.history.times || []
          if (symbol && prices.length === times.length) {
            this.onHistory({ symbol, prices, times, pip_size: message.pip_size })
            this.onStatus({ state: 'history_received', symbol, ticks: prices.length })
          }
        }
        if (message.msg_type === 'tick' && message.tick?.symbol) this.onTick(message.tick)
        if (message.msg_type === 'balance' && message.balance) this.onBalance(message.balance)
        if (message.error) this.onStatus({ state: 'feed_error', message: message.error.message })
      })
      socket.on('error', error => this.onStatus({ state: 'socket_error', message: error.message }))
      socket.on('close', () => {
        if (this.socket !== socket) return
        this.socket = null
        this.onStatus({ state: 'reconnecting' })
        this.scheduleReconnect()
      })
    } catch (error) {
      this.onStatus({ state: 'reconnecting', message: error.message })
      this.scheduleReconnect()
    }
  }

  scheduleReconnect() {
    if (this.stopped || this.retryTimer) return
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      void this.connect()
    }, this.retryMs)
    this.retryMs = Math.min(this.retryMs * 2, 30000)
  }

  stop() {
    this.stopped = true
    this.generation++
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = null
    const socket = this.socket
    this.socket = null
    if (socket) socket.close()
    this.onStatus({ state: 'stopped' })
  }
}
