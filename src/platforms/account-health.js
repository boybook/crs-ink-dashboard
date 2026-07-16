import { asBoolean, formatDuration, truncate } from '../utils/format.js'
import { redactSensitive } from '../utils/redact.js'

const ERROR_STATUSES = new Set([
  'blocked',
  'error',
  'expired',
  'invalid',
  'quota_exceeded',
  'unauthorized'
])
const NORMAL_STATUSES = new Set(['active', 'normal', 'ready', 'connected'])

function getTempDetail(tempUnavailable) {
  if (!tempUnavailable) return null
  const code = tempUnavailable.statusCode ? `HTTP ${tempUnavailable.statusCode}` : 'UPSTREAM'
  const type = tempUnavailable.errorType || 'temporary error'
  const reset = formatDuration(tempUnavailable.remainingSeconds)
  return `${code} ${type}; retry ${reset}`
}

export function normalizeHealth(account, tempUnavailable = null) {
  const enabled = asBoolean(account.isActive, true)
  const schedulable = asBoolean(account.schedulable, true)
  const rawStatus = String(account.status || 'active').toLowerCase()
  const rate = account.rateLimitStatus || {}
  const tempRateLimited =
    Number(tempUnavailable?.statusCode) === 429 ||
    String(tempUnavailable?.errorType || '').toLowerCase().includes('rate')
  const isRateLimited = rate.isRateLimited === true || tempRateLimited
  const isOverloaded =
    asBoolean(account.overloadStatus?.isOverloaded, false) ||
    String(account.overloadStatus || '').toLowerCase() === 'overloaded'
  const reasons = []

  if (!enabled) reasons.push('Account disabled')
  if (!schedulable) reasons.push('Scheduling paused')
  if (rawStatus !== 'active' && rawStatus !== 'normal') reasons.push(`Status: ${rawStatus}`)
  if (isRateLimited) {
    const reset = rate.minutesRemaining ? ` (${rate.minutesRemaining}m)` : ''
    reasons.push(`Rate limited${reset}`)
  }
  if (isOverloaded) reasons.push('Upstream overloaded')
  if (tempUnavailable) reasons.push(getTempDetail(tempUnavailable))
  if (account.errorMessage) reasons.push(String(account.errorMessage))
  if (account.stoppedReason) reasons.push(String(account.stoppedReason))

  let state = 'healthy'
  let label = 'OK'
  let level = 'ok'

  if (!enabled) {
    state = 'disabled'
    label = 'OFF'
    level = 'disabled'
  } else if (rawStatus === 'unauthorized') {
    state = 'auth_error'
    label = 'AUTH'
    level = 'error'
  } else if (ERROR_STATUSES.has(rawStatus) || (tempUnavailable && !isRateLimited)) {
    state = 'error'
    label = 'ERROR'
    level = 'error'
  } else if (isRateLimited) {
    state = 'rate_limited'
    label = 'LIMIT'
    level = 'warning'
  } else if (isOverloaded) {
    state = 'overloaded'
    label = 'BUSY'
    level = 'warning'
  } else if (!schedulable) {
    state = 'paused'
    label = 'PAUSE'
    level = 'warning'
  } else if (!NORMAL_STATUSES.has(rawStatus)) {
    state = 'unknown'
    label = 'CHECK'
    level = 'warning'
  }

  const directRateMinutes = Number(rate.minutesRemaining)
  const tempRemainingSeconds = Number(tempUnavailable?.remainingSeconds)
  const rateMinutes =
    Number.isFinite(directRateMinutes) && directRateMinutes > 0
      ? Math.ceil(directRateMinutes)
      : tempRateLimited && Number.isFinite(tempRemainingSeconds) && tempRemainingSeconds > 0
        ? Math.ceil(tempRemainingSeconds / 60)
        : 0
  const rateLimitResetAt =
    rate.rateLimitResetAt ||
    (tempRateLimited && Number.isFinite(tempRemainingSeconds) && tempRemainingSeconds > 0
      ? new Date(Date.now() + tempRemainingSeconds * 1000).toISOString()
      : rateMinutes > 0
        ? new Date(Date.now() + rateMinutes * 60 * 1000).toISOString()
        : null)
  const providerDetail = redactSensitive(account.errorMessage || account.stoppedReason || null)
  const detailByState = {
    disabled: 'Account disabled',
    auth_error: providerDetail || 'Account authentication failed',
    error: providerDetail || getTempDetail(tempUnavailable) || `Status: ${rawStatus}`,
    rate_limited: rateMinutes ? `Rate limited (${rateMinutes}m)` : 'Rate limited',
    overloaded: 'Upstream overloaded',
    paused: 'Scheduling paused',
    unknown: `Status: ${rawStatus}`,
    healthy: 'Available'
  }

  return {
    enabled,
    schedulable,
    state,
    label,
    level,
    rawStatus,
    reasons: [...new Set(reasons.filter(Boolean).map((reason) => redactSensitive(reason)))],
    detail: truncate(detailByState[state] || reasons.find(Boolean) || 'Available', 120),
    providerDetail,
    rateLimit: {
      active: isRateLimited,
      resetAt: rateLimitResetAt,
      minutesRemaining: rateMinutes
    },
    tempUnavailable
  }
}

export function enrichHealthWithHistory(health, history = []) {
  if (!Array.isArray(history) || history.length === 0) return health
  const latest = history[0]
  const context = latest.context || {}
  const body = context.errorBody
  const bodyMessage =
    typeof body === 'string'
      ? body
      : body?.message || body?.error?.message || body?.error || null
  const detail = redactSensitive(
    bodyMessage || context.message || context.errorMessage || latest.errorType || health.detail
  )

  return {
    ...health,
    detail: truncate(`${latest.status || 'ERR'} ${detail}`, 120),
    latestError: {
      time: latest.time,
      status: latest.status,
      errorType: latest.errorType || null
    }
  }
}
