export function clamp(value, min = 0, max = 100) {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  if (!Number.isFinite(number)) return null
  return Math.min(max, Math.max(min, number))
}

export function asBoolean(value, fallback = false) {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    if (value.toLowerCase() === 'true') return true
    if (value.toLowerCase() === 'false') return false
  }
  if (typeof value === 'number') return value !== 0
  return fallback
}

export function truncate(value, maxLength) {
  const text = String(value ?? '')
  const characters = Array.from(text)
  if (characters.length <= maxLength) return text
  if (maxLength <= 3) return characters.slice(0, maxLength).join('')
  return `${characters.slice(0, Math.max(0, maxLength - 3)).join('')}...`
}

export function escapeXml(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

export function formatDuration(totalSeconds) {
  const seconds = Number(totalSeconds)
  if (!Number.isFinite(seconds) || seconds < 0) return '--'
  if (seconds < 60) return `${Math.ceil(seconds)}s`

  const minutes = Math.ceil(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  const remainingMinutes = minutes % 60
  if (hours < 24) return remainingMinutes ? `${hours}h${remainingMinutes}m` : `${hours}h`
  const days = Math.floor(hours / 24)
  const remainingHours = hours % 24
  return remainingHours ? `${days}d${remainingHours}h` : `${days}d`
}

export function formatClock(date, timeZone = 'UTC') {
  const parsed = date instanceof Date ? date : new Date(date)
  if (Number.isNaN(parsed.getTime())) return '--:--'
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(parsed)
}

function asDate(value) {
  if (value instanceof Date) return value
  if (typeof value === 'number' || (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value))) {
    const timestamp = Number(value)
    return new Date(timestamp < 1_000_000_000_000 ? timestamp * 1000 : timestamp)
  }
  return new Date(value)
}

export function formatAbsoluteMinute(value, timeZone = 'UTC') {
  if (value === null || value === undefined || value === '') return null
  const date = asDate(value)
  if (Number.isNaN(date.getTime())) return null
  const parts = new Intl.DateTimeFormat('en-CA-u-hc-h23', {
    timeZone,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date)
  const part = (type) => parts.find((item) => item.type === type)?.value || '--'
  return `${part('month')}/${part('day')} ${part('hour')}:${part('minute')}`
}

export function formatWindowLabel(windowMinutes, fallback) {
  const minutes = Number(windowMinutes)
  if (!Number.isFinite(minutes) || minutes <= 0) return fallback
  if (minutes % 10080 === 0) return `${minutes / 10080}W`
  if (minutes % 1440 === 0) return `${minutes / 1440}D`
  if (minutes % 60 === 0) return `${minutes / 60}H`
  return `${minutes}M`
}
