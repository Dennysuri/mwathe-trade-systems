const DERIV_CLIENT_ID = '349eTg55tt6ZVaefjBIAH'

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  const { code, redirect_uri, code_verifier, account_id } = req.body || {}
  const expectedRedirect = process.env.DERIV_REDIRECT_URI
  const workerUrl = process.env.WORKER_INTERNAL_URL
  const workerSecret = process.env.WORKER_BOOTSTRAP_SECRET
  if (!expectedRedirect || !workerUrl || !workerSecret) {
    return res.status(503).json({ error: 'Secure worker handoff is not configured' })
  }
  if (!code || !code_verifier || !account_id || redirect_uri !== expectedRedirect) {
    return res.status(400).json({ error: 'Invalid OAuth handoff request' })
  }

  let workerBase
  try { workerBase = new URL(workerUrl) } catch { return res.status(503).json({ error: 'Worker URL is invalid' }) }
  if (workerBase.protocol !== 'https:') return res.status(503).json({ error: 'Worker must be reachable over HTTPS' })

  try {
    const tokenResponse = await fetch('https://auth.deriv.com/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: DERIV_CLIENT_ID,
        code,
        redirect_uri: expectedRedirect,
        code_verifier,
      }),
    })
    const tokenData = await tokenResponse.json()
    if (!tokenResponse.ok || !tokenData.access_token) {
      return res.status(401).json({ error: 'Deriv authorization exchange failed' })
    }

    const workerResponse = await fetch(new URL('/internal/session/bootstrap', workerUrl), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Worker-Bootstrap-Secret': workerSecret,
      },
      body: JSON.stringify({ token: tokenData.access_token, accountId: String(account_id) }),
    })
    const workerData = await workerResponse.json()
    if (!workerResponse.ok) {
      return res.status(workerResponse.status >= 500 ? 502 : workerResponse.status).json({
        error: workerData.error || 'Worker session bootstrap failed',
      })
    }

    return res.status(201).json({
      worker_session: {
        id: workerData.id,
        sessionKey: workerData.sessionKey,
        accountId: workerData.accountId,
        currency: workerData.currency,
      },
      expires_in: tokenData.expires_in,
    })
  } catch {
    return res.status(502).json({ error: 'Secure worker handoff unavailable' })
  }
}
