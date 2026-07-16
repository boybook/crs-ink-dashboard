import { HttpError, getErrorMessage, parseResponseBody } from './http.js'
import { normalizeBaseUrl } from '../utils/url.js'

export class CrsClient {
  constructor({ config, secrets = {}, fetchImpl = globalThis.fetch, onToken = null }) {
    this.config = config
    this.secrets = secrets
    this.fetch = fetchImpl
    this.onToken = onToken
    this.baseUrl = normalizeBaseUrl(config.relay.baseUrl)
    this.loginPromise = null
  }

  async login(username = this.config.relay.username, password = this.secrets.relayPassword) {
    if (this.loginPromise) return this.loginPromise
    this.loginPromise = this.performLogin(username, password)
    try {
      return await this.loginPromise
    } finally {
      this.loginPromise = null
    }
  }

  async performLogin(username, password) {
    if (!username || !password) {
      throw new Error('CRS username and password are required to log in')
    }

    const response = await this.fetch(`${this.baseUrl}/web/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ username, password }),
      redirect: 'error',
      signal: AbortSignal.timeout(this.config.relay.timeoutMs || 15000)
    })
    const body = await parseResponseBody(response)
    if (!response.ok || !body?.success || !body?.token) {
      throw new HttpError(getErrorMessage(body, 'CRS login failed'), {
        status: response.status,
        body,
        url: response.url
      })
    }

    this.secrets.relayToken = body.token
    if (this.onToken) await this.onToken(body.token)
    return body
  }

  async request(path, options = {}, allowRelogin = true) {
    if (!this.secrets.relayToken && this.secrets.relayPassword) {
      await this.login()
    }
    if (!this.secrets.relayToken) {
      throw new Error('CRS admin session is missing. Run "crs-ink setup" again.')
    }

    const tokenUsed = this.secrets.relayToken
    const response = await this.fetch(`${this.baseUrl}${path}`, {
      ...options,
      headers: {
        accept: 'application/json',
        authorization: `Bearer ${tokenUsed}`,
        ...options.headers
      },
      redirect: 'error',
      signal: options.signal || AbortSignal.timeout(this.config.relay.timeoutMs || 15000)
    })

    if (response.status === 401 && allowRelogin && this.secrets.relayPassword) {
      if (this.secrets.relayToken === tokenUsed) await this.login()
      return this.request(path, options, false)
    }

    const body = await parseResponseBody(response)
    if (!response.ok) {
      throw new HttpError(getErrorMessage(body, `CRS request failed with ${response.status}`), {
        status: response.status,
        body,
        url: response.url
      })
    }
    return body
  }

  async getCodexAccounts() {
    const response = await this.request('/admin/openai-accounts')
    if (!response?.success || !Array.isArray(response.data)) {
      throw new Error('Unexpected response from /admin/openai-accounts')
    }
    return response.data
  }

  async getClaudeAccounts() {
    const response = await this.request('/admin/claude-accounts')
    if (!response?.success || !Array.isArray(response.data)) {
      throw new Error('Unexpected response from /admin/claude-accounts')
    }
    return response.data
  }

  async getClaudeUsage() {
    const response = await this.request('/admin/claude-accounts/usage')
    if (!response?.success || !response.data || typeof response.data !== 'object') {
      throw new Error('Unexpected response from /admin/claude-accounts/usage')
    }
    return response.data
  }

  async getTempUnavailable() {
    const response = await this.request('/admin/temp-unavailable')
    return response?.success && response.data && typeof response.data === 'object'
      ? response.data
      : {}
  }

  async getErrorHistory(accountType, accountId, limit = 1) {
    const query = new URLSearchParams({ offset: '0', limit: String(limit) })
    const response = await this.request(
      `/admin/accounts/${encodeURIComponent(accountType)}/${encodeURIComponent(accountId)}/error-history?${query}`
    )
    return response?.success && Array.isArray(response.data) ? response.data : []
  }
}
