export function normalizeBaseUrl(value) {
  const url = new URL(value)
  url.pathname = url.pathname.replace(/\/+$/, '') || '/'
  return url.toString().replace(/\/$/, '')
}

export function getRelayCredentialScope(relay) {
  return JSON.stringify([normalizeBaseUrl(relay.baseUrl), String(relay.username || '').trim()])
}
