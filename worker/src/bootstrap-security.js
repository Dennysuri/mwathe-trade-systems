import { timingSafeEqual } from 'node:crypto'

export function hasBootstrapSecret(suppliedValue, expectedValue) {
  const supplied = Buffer.from(typeof suppliedValue === 'string' ? suppliedValue : '')
  const expected = Buffer.from(expectedValue)
  return supplied.length === expected.length && timingSafeEqual(supplied, expected)
}

export function findAuthorizedOptionsAccount(payload, requestedAccountId) {
  const data = payload?.data
  const rows = Array.isArray(data)
    ? data
    : Array.isArray(data?.accounts)
      ? data.accounts
      : data && typeof data === 'object'
        ? [data]
        : []
  const requested = String(requestedAccountId || '')
  if (!requested) return null
  return rows.find(account => [account?.account_id, account?.loginid]
    .some(value => value !== undefined && value !== null && String(value) === requested)) || null
}
