import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { DisplayPublisher } from '../src/services/display-publisher.js'

test('publisher uses one explicit page, skips unchanged images, and cleans a former page', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'crs-ink-publisher-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const calls = []
  const client = {
    async pushImage(imagePath, options) {
      calls.push({ type: 'push', imagePath, ...options })
      return { code: 0 }
    },
    async deletePages(options) {
      calls.push({ type: 'delete', ...options })
      return { code: 0 }
    }
  }
  const config = {
    device: { deviceId: 'AA:BB', dither: false },
    display: { pageId: 2 }
  }
  const publisher = new DisplayPublisher({
    client,
    config,
    manifestPath: path.join(directory, 'manifest.json'),
    logger: { info() {} }
  })
  const pages = [{ index: 0, path: '/tmp/one.png', hash: 'one', accountKeys: ['a'] }]

  await publisher.publish(pages)
  assert.deepEqual(
    calls.map((call) => [call.type, call.pageId]),
    [['push', '2']]
  )

  calls.length = 0
  await publisher.publish(pages)
  assert.equal(calls.length, 0)

  const movedPublisher = new DisplayPublisher({
    client,
    config: { ...config, display: { pageId: 4 } },
    manifestPath: path.join(directory, 'manifest.json'),
    logger: { info() {} }
  })
  await movedPublisher.publish([{ ...pages[0], hash: 'moved' }])
  assert.deepEqual(
    calls.map((call) => [call.type, call.pageId]),
    [
      ['push', '4'],
      ['delete', '2']
    ]
  )
})

test('publisher logs incomplete success confirmation as a warning without failing', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'crs-ink-publisher-warning-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const warnings = []
  const publisher = new DisplayPublisher({
    client: {
      async pushImage() {
        return { code: 0, warnings: ['响应未回显 pageId'] }
      }
    },
    config: {
      device: { deviceId: 'AA:BB', dither: false },
      display: { pageId: 5 }
    },
    manifestPath: path.join(directory, 'manifest.json'),
    logger: { info() {}, warn(message) { warnings.push(message) } }
  })

  const result = await publisher.publish([
    { index: 0, path: '/tmp/one.png', hash: 'one', accountKeys: ['a'] }
  ])
  assert.equal(result[0].status, 'pushed')
  assert.match(warnings[0], /仍按推送成功处理/)
  await fs.access(path.join(directory, 'manifest.json'))
})
