import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { getDefaultConfig } from '../src/config/defaults.js'
import { ConfigStore } from '../src/config/store.js'

function makeValidConfig(directory) {
  const config = getDefaultConfig(directory)
  config.device.deviceId = 'AA:BB:CC:DD:EE:FF'
  return config
}

test('new configurations do not contain a device identifier', () => {
  assert.equal(getDefaultConfig('/tmp/crs-ink-config').device.deviceId, '')
})

test('configuration and secrets are separated and saved with mode 0600', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'crs-ink-config-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const store = new ConfigStore(directory)
  const config = makeValidConfig(directory)
  const secrets = {
    relayToken: 'admin-session-secret',
    relayPassword: 'admin-password',
    deviceApiKey: 'zt_device-secret'
  }

  await store.save(config, secrets)
  const configText = await fs.readFile(store.configPath, 'utf8')
  const secretsText = await fs.readFile(store.secretsPath, 'utf8')
  assert.doesNotMatch(configText, /admin-session-secret|admin-password|zt_device-secret/)
  assert.match(secretsText, /admin-session-secret/)
  assert.equal((await fs.stat(store.configPath)).mode & 0o777, 0o600)
  assert.equal((await fs.stat(store.secretsPath)).mode & 0o777, 0o600)
})

test('legacy multi-page config migrates to its first page and drops pagination fields', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'crs-ink-migrate-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  await fs.writeFile(
    path.join(directory, 'config.json'),
    JSON.stringify({
      display: { width: 800, height: 480, pageIds: [3, 4], accountsPerPage: 4, maxPages: 2 },
      device: { deviceId: 'AA:BB:CC:DD:EE:FF' }
    })
  )
  const store = new ConfigStore(directory)
  const { config } = await store.load()

  assert.deepEqual(config.display, { width: 400, height: 300, pageId: 3 })
})

test('legacy empty account selection migrates to explicit all-account mode', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'crs-ink-account-migrate-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  await fs.writeFile(
    path.join(directory, 'config.json'),
    JSON.stringify({
      accounts: { include: [] },
      device: { deviceId: 'AA:BB:CC:DD:EE:FF' }
    })
  )

  const { config } = await new ConfigStore(directory).load()
  assert.equal(config.accounts.mode, 'all')
  assert.deepEqual(config.accounts.include, [])
})

test('invalid polling intervals and relay URL query strings are rejected', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'crs-ink-invalid-config-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const store = new ConfigStore(directory)

  const invalidInterval = makeValidConfig(directory)
  invalidInterval.polling.intervalMinutes = 0
  await assert.rejects(store.save(invalidInterval, {}), /polling\.intervalMinutes/)

  const invalidUrl = makeValidConfig(directory)
  invalidUrl.relay.baseUrl = 'https://relay.example/crs?target=other'
  await assert.rejects(store.save(invalidUrl, {}), /query or hash/)

  const booleanPage = makeValidConfig(directory)
  booleanPage.display.pageId = true
  await assert.rejects(store.save(booleanPage, {}), /display\.pageId/)

  const invalidMode = makeValidConfig(directory)
  invalidMode.accounts.mode = ''
  await assert.rejects(store.save(invalidMode, {}), /accounts\.mode/)
})

test('saved CRS credentials are bound to the normalized service path and username', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'crs-ink-credential-scope-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const store = new ConfigStore(directory)
  const config = makeValidConfig(directory)
  config.relay.baseUrl = 'https://relay.example/crs-a/'
  await store.save(config, {
    relayToken: 'session-a',
    relayPassword: 'password-a',
    deviceApiKey: 'device-key'
  })

  const changed = JSON.parse(await fs.readFile(store.configPath, 'utf8'))
  changed.relay.baseUrl = 'https://relay.example/crs-b'
  await fs.writeFile(store.configPath, `${JSON.stringify(changed, null, 2)}\n`)

  const { secrets } = await store.load({ includeEnvironment: false })
  assert.equal(secrets.relayToken, undefined)
  assert.equal(secrets.relayPassword, undefined)
  assert.equal(secrets.deviceApiKey, 'device-key')
})
