import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

const PREFIX = 'mwathe:worker:session:'

function keyFromEnv() {
  const raw = process.env.SESSION_ENCRYPTION_KEY
  if (!raw) throw new Error('SESSION_ENCRYPTION_KEY is required')
  const key = Buffer.from(raw, 'base64')
  if (key.length !== 32) throw new Error('SESSION_ENCRYPTION_KEY must be a base64-encoded 32-byte key')
  return key
}

function encrypt(value) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', keyFromEnv(), iv)
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64')
}

function decrypt(value) {
  const packed = Buffer.from(value, 'base64')
  const iv = packed.subarray(0, 12)
  const tag = packed.subarray(12, 28)
  const ciphertext = packed.subarray(28)
  const decipher = createDecipheriv('aes-256-gcm', keyFromEnv(), iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
}

export function createSessionManager(redis) {
  return {
    async create({ accountId, ownerId, token, currency = 'USD' }) {
      if (!accountId || !ownerId || !token) throw new Error('accountId, ownerId and Deriv token are required')
      const id = randomBytes(24).toString('base64url')
      const sessionKey = randomBytes(32).toString('base64url')
      const record = {
        accountId: String(accountId),
        ownerId: String(ownerId),
        currency: String(currency),
        encryptedToken: encrypt(token),
        sessionKeyHash: createHash('sha256').update(sessionKey).digest('hex'),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
      await redis.set(PREFIX + id, JSON.stringify(record))
      return { id, sessionKey, accountId: record.accountId, ownerId: record.ownerId, currency: record.currency }
    },

    async authenticate(id, sessionKey) {
      if (!id || !sessionKey) return null
      const raw = await redis.get(PREFIX + id)
      if (!raw) return null
      const record = JSON.parse(raw)
      const candidate = createHash('sha256').update(sessionKey).digest()
      const expected = Buffer.from(record.sessionKeyHash, 'hex')
      if (candidate.length !== expected.length || !candidate.equals(expected)) return null
      return { ...record, token: decrypt(record.encryptedToken) }
    },

    async list() {
      const sessions = []
      // node-redis v5 scanIterator yields arrays of keys per SCAN page.
      for await (const keys of redis.scanIterator({ MATCH: PREFIX + '*', COUNT: 100 })) {
        for (const key of keys) {
          const raw = await redis.get(key)
          if (!raw) continue
          const record = JSON.parse(raw)
          sessions.push({ id: key.slice(PREFIX.length), ...record, token: decrypt(record.encryptedToken) })
        }
      }
      return sessions
    },

    async remove(id) {
      await redis.del(PREFIX + id)
    },
  }
}
