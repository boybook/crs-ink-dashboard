import { clamp } from '../utils/format.js'

export function getFreshness(observedAt, staleAfterMinutes) {
  if (!observedAt) return 'missing'
  const timestamp = Date.parse(observedAt)
  if (Number.isNaN(timestamp)) return 'unknown'
  return Date.now() - timestamp > staleAfterMinutes * 60 * 1000 ? 'stale' : 'fresh'
}

export function createWindow({
  id,
  label,
  usedPercent,
  durationMinutes = null,
  resetAt = null,
  remainingSeconds = null
}) {
  const used = clamp(usedPercent)
  const duration =
    durationMinutes === null || durationMinutes === undefined || durationMinutes === ''
      ? null
      : Number(durationMinutes)
  const remaining =
    remainingSeconds === null || remainingSeconds === undefined || remainingSeconds === ''
      ? null
      : Number(remainingSeconds)
  return {
    id,
    label,
    usedPercent: used,
    remainingPercent: used === null ? null : 100 - used,
    durationMinutes: Number.isFinite(duration) ? duration : null,
    resetAt,
    remainingSeconds: Number.isFinite(remaining) ? Math.max(0, remaining) : null
  }
}

export class PlatformAdapter {
  constructor(client, options = {}) {
    if (new.target === PlatformAdapter) {
      throw new Error('PlatformAdapter is abstract')
    }
    this.client = client
    this.staleAfterMinutes = options.staleAfterMinutes || 30
    this.selectedAccountKeys = Array.isArray(options.selectedAccountKeys)
      ? new Set(options.selectedAccountKeys)
      : null
  }

  async fetchSnapshots() {
    throw new Error('fetchSnapshots() must be implemented by platform adapters')
  }
}
