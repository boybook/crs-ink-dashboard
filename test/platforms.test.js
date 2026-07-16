import assert from 'node:assert/strict'
import test from 'node:test'
import { ClaudeAdapter } from '../src/platforms/claude-adapter.js'
import { CodexAdapter } from '../src/platforms/codex-adapter.js'

const now = new Date().toISOString()

function account(overrides = {}) {
  return {
    id: 'acct-1',
    name: 'Primary account',
    isActive: true,
    schedulable: true,
    status: 'active',
    rateLimitStatus: {
      status: 'normal',
      isRateLimited: false,
      minutesRemaining: 0
    },
    codexUsage: {
      updatedAt: now,
      primary: {
        usedPercent: 37.4,
        windowMinutes: 300,
        resetAt: '2026-07-12T18:00:00.000Z',
        remainingSeconds: 3000
      },
      secondary: {
        usedPercent: 12,
        windowMinutes: 10080,
        resetAt: '2026-07-18T18:00:00.000Z',
        remainingSeconds: 500000
      }
    },
    ...overrides
  }
}

test('Codex adapter normalizes passive quota windows', () => {
  const adapter = new CodexAdapter({}, { staleAfterMinutes: 30 })
  const snapshot = adapter.normalize(account())

  assert.equal(snapshot.platform, 'codex')
  assert.equal(snapshot.availability.state, 'healthy')
  assert.equal(snapshot.quota.freshness, 'fresh')
  assert.deepEqual(
    snapshot.quota.windows.map((window) => [window.label, window.usedPercent]),
    [
      ['5H', 37.4],
      ['1W', 12]
    ]
  )
})

test('an explicit null quota percentage remains missing instead of becoming zero', () => {
  const adapter = new CodexAdapter({}, { staleAfterMinutes: 30 })
  const raw = account()
  raw.codexUsage.primary.usedPercent = null
  const snapshot = adapter.normalize(raw)

  assert.equal(snapshot.quota.windows[0].usedPercent, null)
  assert.equal(snapshot.quota.windows[0].remainingPercent, null)
})

test('missing window duration and reset countdown remain null instead of becoming zero', () => {
  const adapter = new CodexAdapter({}, { staleAfterMinutes: 30 })
  const raw = account()
  raw.codexUsage.primary.windowMinutes = null
  raw.codexUsage.primary.remainingSeconds = null
  const window = adapter.normalize(raw).quota.windows[0]

  assert.equal(window.durationMinutes, null)
  assert.equal(window.remainingSeconds, null)
})

test('current rate-limit state wins over paused scheduling state', () => {
  const adapter = new CodexAdapter({}, { staleAfterMinutes: 30 })
  const snapshot = adapter.normalize(
    account({
      schedulable: false,
      rateLimitStatus: {
        status: 'limited',
        isRateLimited: true,
        minutesRemaining: 23,
        rateLimitResetAt: '2026-07-12T11:30:00.000Z'
      }
    })
  )

  assert.equal(snapshot.availability.state, 'rate_limited')
  assert.equal(snapshot.availability.label, 'LIMIT')
  assert.equal(snapshot.availability.rateLimit.resetAt, '2026-07-12T11:30:00.000Z')
  assert.match(snapshot.availability.detail, /Scheduling paused|Rate limited/)
})

test('disabled and unauthorized accounts expose distinct health', () => {
  const adapter = new CodexAdapter({}, { staleAfterMinutes: 30 })
  const disabled = adapter.normalize(account({ isActive: false, codexUsage: null }))
  const unauthorized = adapter.normalize(
    account({ status: 'unauthorized', errorMessage: 'Refresh token expired' })
  )

  assert.equal(disabled.availability.state, 'disabled')
  assert.equal(disabled.quota.freshness, 'missing')
  assert.equal(unauthorized.availability.state, 'auth_error')
  assert.match(unauthorized.availability.reasons.join(' '), /Refresh token expired/)
})

test('temporary 429 is normalized as a rate limit', () => {
  const adapter = new CodexAdapter({}, { staleAfterMinutes: 30 })
  const before = Date.now()
  const snapshot = adapter.normalize(account(), {
    statusCode: 429,
    errorType: 'rate_limit',
    remainingSeconds: 120
  })
  const after = Date.now()

  assert.equal(snapshot.availability.state, 'rate_limited')
  assert.equal(snapshot.availability.rateLimit.minutesRemaining, 2)
  assert.ok(Date.parse(snapshot.availability.rateLimit.resetAt) >= before + 120_000)
  assert.ok(Date.parse(snapshot.availability.rateLimit.resetAt) <= after + 120_000)
})

test('Claude adapter defaults to passive cached snapshots', async () => {
  let usageRequests = 0
  const cachedUsage = {
    updatedAt: now,
    fiveHour: { utilization: 25 },
    sevenDay: { utilization: 10 }
  }
  const client = {
    async getClaudeAccounts() {
      return [
        {
          id: 'claude-1',
          name: 'Claude account',
          isActive: true,
          schedulable: true,
          status: 'active',
          rateLimitStatus: { isRateLimited: false },
          claudeUsage: cachedUsage
        }
      ]
    },
    async getClaudeUsage() {
      usageRequests += 1
      return { 'claude-1': cachedUsage }
    },
    async getTempUnavailable() {
      return {}
    }
  }
  const adapter = new ClaudeAdapter(client, { staleAfterMinutes: 30 })
  const snapshots = await adapter.fetchSnapshots()

  assert.equal(usageRequests, 0)
  assert.equal(snapshots[0].quota.windows[0].usedPercent, 25)
  assert.equal(snapshots[0].source.semantics, 'passive-crs-cache-snapshot')
})
