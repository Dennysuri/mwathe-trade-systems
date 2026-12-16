import test from 'node:test'
import assert from 'node:assert/strict'
import { hasBootstrapSecret, findAuthorizedOptionsAccount } from '../src/bootstrap-security.js'

test('bootstrap secret comparison accepts only an exact matching secret', () => {
  const secret = 'a'.repeat(48)
  assert.equal(hasBootstrapSecret(secret, secret), true)
  assert.equal(hasBootstrapSecret('b'.repeat(48), secret), false)
  assert.equal(hasBootstrapSecret('short', secret), false)
  assert.equal(hasBootstrapSecret(undefined, secret), false)
})

test('account lookup supports Deriv account list response shapes and exact IDs', () => {
  const account = { account_id: 'OPTIONS-123', loginid: 'VRTC123', currency: 'USD' }
  assert.equal(findAuthorizedOptionsAccount({ data: [account] }, 'OPTIONS-123'), account)
  assert.equal(findAuthorizedOptionsAccount({ data: { accounts: [account] } }, 'VRTC123'), account)
  assert.equal(findAuthorizedOptionsAccount({ data: account }, 'VRTC123'), account)
  assert.equal(findAuthorizedOptionsAccount({ data: [account] }, 'VRTC12'), null)
  assert.equal(findAuthorizedOptionsAccount({ data: [account] }, ''), null)
})
