const KNOWN_PLATFORMS = new Set(['codex', 'claude'])
const CLAUDE_POLICIES = new Set(['cache-only', 'refresh-if-stale'])
const LANGUAGES = new Set(['zh-CN', 'en'])

function assert(condition, message) {
  if (!condition) throw new Error(`Invalid configuration: ${message}`)
}

function integerInRange(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max
}

function validateHttpUrl(value, label, { allowQuery = false } = {}) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error(`Invalid configuration: ${label} must be a valid URL`)
  }
  assert(['http:', 'https:'].includes(url.protocol), `${label} must use HTTP or HTTPS`)
  assert(!url.username && !url.password, `${label} must not contain credentials`)
  if (!allowQuery) assert(!url.search && !url.hash, `${label} must not contain a query or hash`)
}

export function validateConfig(config) {
  assert(config && typeof config === 'object', 'root must be an object')
  validateHttpUrl(config.relay?.baseUrl, 'relay.baseUrl')
  assert(typeof config.relay.username === 'string' && config.relay.username, 'relay.username is required')
  assert(integerInRange(config.relay.timeoutMs, 1000, 300000), 'relay.timeoutMs must be 1000-300000')

  assert(Array.isArray(config.platforms?.enabled) && config.platforms.enabled.length > 0, 'at least one platform is required')
  assert(config.platforms.enabled.every((id) => KNOWN_PLATFORMS.has(id)), 'platforms.enabled contains an unknown platform')
  assert(CLAUDE_POLICIES.has(config.platforms.claudeRefreshPolicy), 'invalid Claude refresh policy')

  assert(['selected', 'all'].includes(config.accounts?.mode), 'accounts.mode must be selected or all')
  assert(Array.isArray(config.accounts.include), 'accounts.include must be an array')
  assert(config.accounts.include.every((key) => typeof key === 'string' && key), 'accounts.include contains an invalid key')
  assert(new Set(config.accounts.include).size === config.accounts.include.length, 'accounts.include contains duplicates')
  assert(config.accounts.include.length <= 16, 'accounts.include cannot exceed 16 entries')

  assert(integerInRange(config.polling?.intervalMinutes, 1, 1440), 'polling.intervalMinutes must be 1-1440')
  assert(integerInRange(config.polling?.staleAfterMinutes, 1, 10080), 'polling.staleAfterMinutes must be 1-10080')

  assert(config.display?.width === 400 && config.display?.height === 300, 'display size must be 400x300')
  assert(integerInRange(config.display.pageId, 1, 5), 'display.pageId must be 1-5')

  validateHttpUrl(config.device?.apiBaseUrl, 'device.apiBaseUrl')
  assert(typeof config.device.deviceId === 'string' && config.device.deviceId, 'device.deviceId is required')
  assert(typeof config.device.dither === 'boolean', 'device.dither must be boolean')
  assert(integerInRange(config.device.timeoutMs, 1000, 300000), 'device.timeoutMs must be 1000-300000')

  assert(typeof config.output?.directory === 'string' && config.output.directory, 'output.directory is required')
  assert(LANGUAGES.has(config.locale?.language), 'locale.language must be zh-CN or en')
  try {
    new Intl.DateTimeFormat('en', { timeZone: config.locale?.timeZone }).format()
  } catch {
    throw new Error('Invalid configuration: locale.timeZone is not a valid IANA time zone')
  }
  return config
}
