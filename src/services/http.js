export class HttpError extends Error {
  constructor(message, { status = null, body = null, url = null } = {}) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.body = body
    this.url = url
  }
}

export async function parseResponseBody(response) {
  const contentType = response.headers.get('content-type') || ''
  if (contentType.includes('application/json')) {
    return response.json()
  }

  const text = await response.text()
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

export function getErrorMessage(body, fallback) {
  if (typeof body === 'string' && body.trim()) return body.trim()
  return body?.message || body?.error || body?.msg || fallback
}
