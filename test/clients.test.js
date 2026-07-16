import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { CrsClient } from '../src/services/crs-client.js'
import { ZectrixClient } from '../src/services/zectrix-client.js'

async function listen(handler) {
  const server = http.createServer(handler)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    server,
    baseUrl: `http://127.0.0.1:${server.address().port}`
  }
}

function json(response, status, body) {
  response.writeHead(status, { 'content-type': 'application/json' })
  response.end(JSON.stringify(body))
}

test('CRS client logs in again once after an expired session', async (t) => {
  let loginCount = 0
  let accountCount = 0
  const { server, baseUrl } = await listen((request, response) => {
    if (request.url === '/web/auth/login') {
      loginCount += 1
      request.resume()
      return json(response, 200, { success: true, token: 'fresh-token' })
    }
    if (request.url === '/admin/openai-accounts') {
      accountCount += 1
      if (request.headers.authorization !== 'Bearer fresh-token') {
        return json(response, 401, { message: 'expired' })
      }
      return json(response, 200, { success: true, data: [{ id: 'one' }] })
    }
    return json(response, 404, { message: 'missing' })
  })
  t.after(() => server.close())

  const config = {
    relay: { baseUrl, username: 'admin', timeoutMs: 2000 }
  }
  const client = new CrsClient({
    config,
    secrets: { relayToken: 'expired-token', relayPassword: 'password' }
  })

  const accounts = await client.getCodexAccounts()
  assert.equal(accounts.length, 1)
  assert.equal(loginCount, 1)
  assert.equal(accountCount, 2)
})

test('concurrent expired CRS requests share one login refresh', async (t) => {
  let loginCount = 0
  const { server, baseUrl } = await listen((request, response) => {
    if (request.url === '/web/auth/login') {
      loginCount += 1
      request.resume()
      return setTimeout(
        () => json(response, 200, { success: true, token: 'shared-fresh-token' }),
        20
      )
    }
    if (request.url === '/admin/openai-accounts') {
      if (request.headers.authorization !== 'Bearer shared-fresh-token') {
        return json(response, 401, { message: 'expired' })
      }
      return json(response, 200, { success: true, data: [{ id: 'one' }] })
    }
    return json(response, 404, { message: 'missing' })
  })
  t.after(() => server.close())
  const client = new CrsClient({
    config: { relay: { baseUrl, username: 'admin', timeoutMs: 2000 } },
    secrets: { relayToken: 'expired-token', relayPassword: 'password' },
    onToken: async () => new Promise((resolve) => setTimeout(resolve, 10))
  })

  const results = await Promise.all(
    Array.from({ length: 20 }, () => client.getCodexAccounts())
  )
  assert.equal(results.length, 20)
  assert.equal(loginCount, 1)
})

test('a late 401 for an obsolete token reuses the token already refreshed by another request', async (t) => {
  let loginCount = 0
  let expiredRequestCount = 0
  const { server, baseUrl } = await listen((request, response) => {
    if (request.url === '/web/auth/login') {
      loginCount += 1
      request.resume()
      return setTimeout(() => json(response, 200, { success: true, token: 'fresh-token' }), 10)
    }
    if (request.url === '/admin/openai-accounts') {
      if (request.headers.authorization === 'Bearer fresh-token') {
        return json(response, 200, { success: true, data: [{ id: 'one' }] })
      }
      expiredRequestCount += 1
      if (expiredRequestCount === 1) return json(response, 401, { message: 'expired' })
      return setTimeout(() => json(response, 401, { message: 'late expired response' }), 50)
    }
    return json(response, 404, { message: 'missing' })
  })
  t.after(() => server.close())
  const client = new CrsClient({
    config: { relay: { baseUrl, username: 'admin', timeoutMs: 2000 } },
    secrets: { relayToken: 'expired-token', relayPassword: 'password' }
  })

  const results = await Promise.all([client.getCodexAccounts(), client.getCodexAccounts()])
  assert.equal(results.length, 2)
  assert.equal(loginCount, 1)
})

test('Zectrix client discovers devices and uploads multipart PNG data', async (t) => {
  const requests = []
  const { server, baseUrl } = await listen((request, response) => {
    const chunks = []
    request.on('data', (chunk) => chunks.push(chunk))
    request.on('end', () => {
      requests.push({
        method: request.method,
        url: request.url,
        headers: request.headers,
        body: Buffer.concat(chunks).toString('latin1')
      })
      if (request.method === 'GET') {
        return json(response, 200, {
          code: 0,
          data: [{ deviceId: 'AA:BB:CC:DD:EE:FF', alias: 'Desk', board: 'test' }]
        })
      }
      return json(response, 200, {
        code: 0,
        data: { totalPages: 5, pushedPages: 1, pageId: '2' }
      })
    })
  })
  t.after(() => server.close())

  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'crs-ink-upload-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const imagePath = path.join(directory, 'page.png')
  await fs.writeFile(imagePath, Buffer.from([0x89, 0x50, 0x4e, 0x47]))

  const config = {
    device: {
      apiBaseUrl: baseUrl,
      deviceId: 'AA:BB:CC:DD:EE:FF',
      timeoutMs: 2000
    }
  }
  const client = new ZectrixClient({ config, apiKey: 'zt_test' })
  const devices = await client.listDevices()
  assert.equal(devices[0].alias, 'Desk')
  await client.pushImage(imagePath, { pageId: 2, dither: false })

  assert.equal(requests[0].headers['x-api-key'], 'zt_test')
  assert.match(requests[1].url, /display\/image$/)
  assert.match(requests[1].headers['content-type'], /^multipart\/form-data; boundary=/)
  assert.match(requests[1].body, /name="images"; filename="page.png"/)
  assert.match(requests[1].body, /name="dither"\r\n\r\nfalse/)
  assert.match(requests[1].body, /name="pageId"\r\n\r\n2/)
})

test('Zectrix client rejects an image over 2 MB before sending it', async (t) => {
  let requests = 0
  const { server, baseUrl } = await listen((_request, response) => {
    requests += 1
    json(response, 200, { code: 0 })
  })
  t.after(() => server.close())
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'crs-ink-oversize-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const imagePath = path.join(directory, 'too-large.png')
  await fs.writeFile(imagePath, Buffer.alloc(2 * 1024 * 1024 + 1))

  const client = new ZectrixClient({
    config: {
      device: {
        apiBaseUrl: baseUrl,
        deviceId: 'AA:BB:CC:DD:EE:FF',
        timeoutMs: 2000
      }
    },
    apiKey: 'zt_test'
  })
  await assert.rejects(client.pushImage(imagePath, { pageId: 1 }), /exceeds the Zectrix 2 MB/)
  assert.equal(requests, 0)
})

test('Zectrix client requires a numeric zero API code', async (t) => {
  const { server, baseUrl } = await listen((_request, response) => {
    json(response, 200, { code: '0', data: [] })
  })
  t.after(() => server.close())
  const client = new ZectrixClient({
    config: { device: { apiBaseUrl: baseUrl, timeoutMs: 2000 } },
    apiKey: 'zt_test'
  })

  await assert.rejects(client.listDevices(), /Zectrix request failed/)
})

test('Zectrix client requires confirmation of the requested single page', async (t) => {
  const { server, baseUrl } = await listen((_request, response) => {
    json(response, 200, {
      code: 0,
      data: { totalPages: 1, pushedPages: 1, pageId: '5' }
    })
  })
  t.after(() => server.close())
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'crs-ink-wrong-page-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const imagePath = path.join(directory, 'page.png')
  await fs.writeFile(imagePath, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  const client = new ZectrixClient({
    config: {
      device: {
        apiBaseUrl: baseUrl,
        deviceId: 'AA:BB:CC:DD:EE:FF',
        timeoutMs: 2000
      }
    },
    apiKey: 'zt_test'
  })

  await assert.rejects(
    client.pushImage(imagePath, { pageId: 1, dither: false }),
    /confirmed page 5 instead of requested page 1/
  )
})

test('Zectrix code zero without optional confirmation fields returns warnings', async (t) => {
  const { server, baseUrl } = await listen((_request, response) => {
    json(response, 200, { code: 0, data: { totalPages: 5 } })
  })
  t.after(() => server.close())
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'crs-ink-push-warning-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const imagePath = path.join(directory, 'page.png')
  await fs.writeFile(imagePath, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  const client = new ZectrixClient({
    config: {
      device: {
        apiBaseUrl: baseUrl,
        deviceId: 'AA:BB:CC:DD:EE:FF',
        timeoutMs: 2000
      }
    },
    apiKey: 'zt_test'
  })

  const response = await client.pushImage(imagePath, { pageId: 5, dither: false })
  assert.deepEqual(response.warnings, ['响应未包含 pushedPages', '响应未回显 pageId'])
})
