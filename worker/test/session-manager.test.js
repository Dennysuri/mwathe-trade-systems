import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createSessionManager } from '../src/session-manager.js'

class MemoryRedis {
  values = new Map()
  async set(key, value) { this.values.set(key, value) }
  async get(key) { return this.values.get(key) ?? null }
  async del(key) { this.values.delete(key) }
  async *scanIterator({ MATCH }) {
    const prefix = MATCH.replace('*', '')
    const keys = [...this.values.keys()].filter(key => key.startsWith(prefix))
    if (keys.length) yield keys
  }
}

test('session credentials are encrypted, authenticated and revocable', async () => {
  process.env.SESSION_ENCRYPTION_KEY = randomBytes(32).toString('base64')
  const redis = new MemoryRedis()
  const manager = createSessionManager(redis)
  const created = await manager.create({ accountId: 'VRTC123', ownerId: 'VRTC123', token: 'deriv-secret-token', currency: 'USD' })
  const stored = [...redis.values.values()][0]
  assert.equal(stored.includes('deriv-secret-token'), false)
  assert.equal((await manager.authenticate(created.id, 'wrong-key')), null)
  const restored = await manager.authenticate(created.id, created.sessionKey)
  assert.equal(restored.token, 'deriv-secret-token')
  assert.equal(restored.accountId, 'VRTC123')
  assert.equal(restored.ownerId, 'VRTC123')
  assert.equal((await manager.list()).length, 1)
  await manager.remove(created.id)
  assert.equal(await manager.authenticate(created.id, created.sessionKey), null)
})

test('session manager rejects a malformed encryption key', async () => {
  process.env.SESSION_ENCRYPTION_KEY = 'not-a-32-byte-key'
  const manager = createSessionManager(new MemoryRedis())
  await assert.rejects(manager.create({ accountId: 'VRTC123', ownerId: 'VRTC123', token: 'secret' }), /32-byte/)
})
