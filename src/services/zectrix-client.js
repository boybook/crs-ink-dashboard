import fs from 'node:fs/promises'
import path from 'node:path'
import { HttpError, getErrorMessage, parseResponseBody } from './http.js'
import { normalizeBaseUrl } from '../utils/url.js'

export class ZectrixClient {
  constructor({ config, apiKey, fetchImpl = globalThis.fetch }) {
    this.config = config
    this.apiKey = apiKey
    this.fetch = fetchImpl
    this.baseUrl = normalizeBaseUrl(config.device.apiBaseUrl)
  }

  async request(pathname, options = {}) {
    if (!this.apiKey) {
      throw new Error('Zectrix API key is missing. Run "crs-ink setup" again.')
    }

    const response = await this.fetch(`${this.baseUrl}${pathname}`, {
      ...options,
      headers: {
        'X-API-Key': this.apiKey,
        accept: 'application/json',
        ...options.headers
      },
      redirect: 'error',
      signal: options.signal || AbortSignal.timeout(this.config.device.timeoutMs || 30000)
    })
    const body = await parseResponseBody(response)
    if (!response.ok || body?.code !== 0) {
      throw new HttpError(getErrorMessage(body, `Zectrix request failed with ${response.status}`), {
        status: response.status,
        body,
        url: response.url
      })
    }
    return body
  }

  async listDevices() {
    const response = await this.request('/open/v1/devices')
    if (!Array.isArray(response?.data)) {
      throw new Error('Unexpected response from Zectrix device list')
    }
    return response.data
  }

  async pushImage(imagePath, { deviceId, pageId, dither = false } = {}) {
    const targetDeviceId = deviceId || this.config.device.deviceId
    if (!targetDeviceId) throw new Error('Zectrix device ID is missing')
    if (
      pageId !== undefined &&
      (!Number.isInteger(Number(pageId)) || Number(pageId) < 1 || Number(pageId) > 5)
    ) {
      throw new Error(`Invalid page ID ${pageId}; expected 1-5`)
    }

    const file = await fs.readFile(imagePath)
    if (file.byteLength > 2 * 1024 * 1024) {
      throw new Error(`${imagePath} exceeds the Zectrix 2 MB image limit`)
    }

    const form = new FormData()
    form.append('images', new Blob([file], { type: 'image/png' }), path.basename(imagePath))
    form.append('dither', String(Boolean(dither)))
    if (pageId !== undefined && pageId !== null) form.append('pageId', String(pageId))

    const response = await this.request(
      `/open/v1/devices/${encodeURIComponent(targetDeviceId)}/display/image`,
      { method: 'POST', body: form }
    )
    const expectedPageId = pageId === undefined || pageId === null ? null : String(pageId)
    const confirmedPageId = response?.data?.pageId
    const pushedPages = response?.data?.pushedPages
    if (pushedPages !== undefined && pushedPages !== 1) {
      throw new HttpError('Zectrix did not confirm the requested single persistent page', {
        body: response
      })
    }
    if (
      expectedPageId !== null &&
      confirmedPageId !== undefined &&
      confirmedPageId !== null &&
      String(confirmedPageId) !== expectedPageId
    ) {
      throw new HttpError(
        `Zectrix confirmed page ${confirmedPageId} instead of requested page ${expectedPageId}`,
        { body: response }
      )
    }

    const warnings = []
    if (pushedPages === undefined) warnings.push('响应未包含 pushedPages')
    if (expectedPageId !== null && (confirmedPageId === undefined || confirmedPageId === null)) {
      warnings.push('响应未回显 pageId')
    }
    return warnings.length > 0 ? { ...response, warnings } : response
  }

  async deletePages({ deviceId, pageId } = {}) {
    const targetDeviceId = deviceId || this.config.device.deviceId
    if (!targetDeviceId) throw new Error('Zectrix device ID is missing')
    if (
      pageId !== undefined &&
      pageId !== null &&
      (!Number.isInteger(Number(pageId)) || Number(pageId) < 1 || Number(pageId) > 5)
    ) {
      throw new Error(`Invalid page ID ${pageId}; expected 1-5`)
    }
    const suffix = pageId === undefined || pageId === null ? '' : `/${encodeURIComponent(pageId)}`
    return this.request(
      `/open/v1/devices/${encodeURIComponent(targetDeviceId)}/display/pages${suffix}`,
      { method: 'DELETE' }
    )
  }
}
