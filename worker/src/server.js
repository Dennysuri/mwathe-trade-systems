import http from 'node:http'
import { randomUUID, timingSafeEqual } from 'node:crypto'
import { createClient } from 'redis'
import WebSocket, { WebSocketServer } from 'ws'
import { createSessionManager } from './session-manager.js'
import { DerivFeed } from './deriv-feed.js'

const port = Number(process.env.PORT || 8080)
const allowedOrigins = new Set((process.env.ALLOWED_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean))
if (!allowedOrigins.size) throw new Error('ALLOWED_ORIGINS is required; configure exact HTTPS app origins')
const bootstrapSecret = process.env.WORKER_BOOTSTRAP_SECRET
if (!bootstrapSecret || bootstrapSecret.length < 32) throw new Error('WORKER_BOOTSTRAP_SECRET (minimum 32 characters) is required')
const redisUrl = process.env.REDIS_URL
if (!redisUrl) throw new Error('REDIS_URL is required')
if (!process.env.SESSION_ENCRYPTION_KEY) throw new Error('SESSION_ENCRYPTION_KEY is required')

const redis = createClient({ url: redisUrl })
redis.on('error', error => console.error('[redis]', error.message))
await redis.connect()
const sessions = createSessionManager(redis)
const feeds = new Map()
const clients = new Map()

function send(client, payload) {
  if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify(payload))
}
function broadcast(id, payload) {
  for (const client of clients.get(id) || []) send(client, payload)
}
function startFeed(session) {
  if (feeds.has(session.id)) return feeds.get(session.id)
  const feed = new DerivFeed({
    session,
    onStatus: status => broadcast(session.id, { type: 'status', ...status }),
    onTick: tick => broadcast(session.id, { type: 'tick', tick }),
    onHistory: history => broadcast(session.id, { type: 'history', history }),
    onBalance: balance => broadcast(session.id, { type: 'balance', balance }),
  })
  feeds.set(session.id, feed)
  void feed.start()
  return feed
}

function json(response, status, payload) {
  response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  response.end(JSON.stringify(payload))
}
async function readJson(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > 16 * 1024) throw new Error('Request body too large')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
}
function hasBootstrapAuth(request) {
  const supplied = Buffer.from(request.headers['x-worker-bootstrap-secret'] || '')
  const expected = Buffer.from(bootstrapSecret)
  return supplied.length === expected.length && timingSafeEqual(supplied, expected)
}
const server = http.createServer(async (request, response) => {
  if (request.url === '/health' && request.method === 'GET') {
    return json(response, 200, { ok: true, activeSessions: feeds.size, uptimeSeconds: Math.floor(process.uptime()) })
  }
  if (request.url === '/internal/session/bootstrap' && request.method === 'POST') {
    if (!hasBootstrapAuth(request)) return json(response, 401, { error: 'Unauthorized' })
    try {
      const body = await readJson(request)
      const token = String(body.token || '')
      const accountId = String(body.accountId || '')
      if (!token || !accountId) return json(response, 400, { error: 'token and accountId are required' })
      const accountsResponse = await fetch('https://api.derivws.com/trading/v1/options/accounts', {
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      })
      const accountsPayload = await accountsResponse.json()
      if (!accountsResponse.ok) return json(response, accountsResponse.status === 401 ? 401 : 403, { error: 'Deriv account verification failed' })
      const accountRows = Array.isArray(accountsPayload.data) ? accountsPayload.data : accountsPayload.data ? [accountsPayload.data] : []
      const account = accountRows.find(item => String(item.account_id || item.loginid || '') === accountId)
      if (!account) return json(response, 403, { error: 'Requested account is not authorized by this Deriv token' })
      const created = await sessions.create({
        accountId,
        ownerId: String(account.account_id || account.loginid),
        token,
        currency: String(account.currency || 'USD'),
      })
      const session = await sessions.authenticate(created.id, created.sessionKey)
      startFeed({ ...session, id: created.id })
      return json(response, 201, { type: 'session.ready', ...created })
    } catch (error) {
      const status = error.message === 'Request body too large' ? 413 : 400
      return json(response, status, { error: status === 413 ? error.message : 'Invalid bootstrap request' })
    }
  }
  if (request.url?.startsWith('/internal/')) return json(response, 404, { error: 'Not found' })
  return json(response, 404, { error: 'Not found' })
})
const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 })
server.on('upgrade', (request, socket, head) => {
  const origin = request.headers.origin
  if (request.url !== '/ws' || !origin || !allowedOrigins.has(origin)) return socket.destroy()
  wss.handleUpgrade(request, socket, head, ws => wss.emit('connection', ws, request))
})
wss.on('connection', ws => {
  const clientId = randomUUID()
  let sessionId = null
  ws.on('message', async raw => {
    let message
    try { message = JSON.parse(raw.toString()) } catch { return send(ws, { type: 'error', message: 'Invalid JSON' }) }
    try {
      if (message.type === 'session.start') {
        return send(ws, { type: 'error', message: 'Direct token session creation is disabled; use the authenticated server bootstrap endpoint' })
      }
      if (message.type === 'session.resume') {
        const session = await sessions.authenticate(message.sessionId, message.sessionKey)
        if (!session) return send(ws, { type: 'error', message: 'Session authentication failed' })
        sessionId = message.sessionId
        if (!clients.has(sessionId)) clients.set(sessionId, new Set())
        clients.get(sessionId).add(ws)
        startFeed({ ...session, id: sessionId })
        return send(ws, { type: 'session.resumed', sessionId })
      }
      if (message.type === 'session.stop' && sessionId) {
        feeds.get(sessionId)?.stop()
        feeds.delete(sessionId)
        await sessions.remove(sessionId)
        send(ws, { type: 'session.stopped', sessionId })
        sessionId = null
      }
    } catch (error) {
      send(ws, { type: 'error', message: error.message })
    }
  })
  ws.on('close', () => {
    if (sessionId) {
      clients.get(sessionId)?.delete(ws)
      if (!clients.get(sessionId)?.size) clients.delete(sessionId)
    }
  })
})

for (const session of await sessions.list()) startFeed(session)
server.listen(port, '0.0.0.0', () => console.log(`Persistent trading worker listening on ${port}`))

async function shutdown() {
  for (const feed of feeds.values()) feed.stop()
  feeds.clear()
  await redis.quit()
  server.close(() => process.exit(0))
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
