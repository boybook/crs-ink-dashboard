const SECRET_KEY =
  '(?:access_?token|refresh_?token|relay_?token|session_?(?:id|token)|session|token|x-?api-?key|device_?api_?key|api_?key|password|passwd|client_?secret|secret|cookie|authorization)'
const SECRET_ASSIGNMENT = new RegExp(
  `(["']?${SECRET_KEY}["']?\\s*[:=]\\s*)(["']?)([^"'\\s,;&}\\]]+)\\2`,
  'gi'
)
const SECRET_QUERY = new RegExp(`([?&]${SECRET_KEY}=)[^&#\\s]+`, 'gi')
const SECRET_HEADER =
  /\b((?:authorization|proxy-authorization|cookie|set-cookie|x-api-key)\s*:\s*)[^\r\n]+/gi

export function redactSensitive(value) {
  if (value === undefined || value === null) return null
  return String(value)
    .replace(SECRET_HEADER, '$1[REDACTED]')
    .replace(/(Bearer\s+)[^\s,;]+/gi, '$1[REDACTED]')
    .replace(/\b(?:sk|zt)_[A-Za-z0-9_-]{8,}\b/g, '[REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED]')
    .replace(SECRET_QUERY, '$1[REDACTED]')
    .replace(SECRET_ASSIGNMENT, (_, prefix, quote) => `${prefix}${quote}[REDACTED]${quote}`)
}

export function maskEmail(value) {
  const email = String(value || '')
  const separator = email.indexOf('@')
  if (separator <= 0) return email
  const local = email.slice(0, separator)
  const domain = email.slice(separator + 1)
  const visible = local.slice(0, Math.min(2, local.length))
  return `${visible}${'*'.repeat(Math.max(2, local.length - visible.length))}@${domain}`
}
