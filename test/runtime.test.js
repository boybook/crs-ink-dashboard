import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { filterSnapshots } from '../src/core/collector.js'
import { executeCycle } from '../src/core/runtime.js'
import { CodexAdapter } from '../src/platforms/codex-adapter.js'

function snapshot() {
  return new CodexAdapter({}, { staleAfterMinutes: 30 }).normalize({
    id: 'one',
    name: '账户一',
    isActive: true,
    schedulable: true,
    status: 'active',
    rateLimitStatus: { isRateLimited: false },
    codexUsage: {
      updatedAt: new Date().toISOString(),
      primary: { usedPercent: 10, windowMinutes: 300 },
      secondary: { usedPercent: 20, windowMinutes: 10080 }
    }
  })
}

function runtime(directory, adapters, include = ['codex:one'], mode = 'selected') {
  let publishCalls = 0
  return {
    adapters,
    config: {
      platforms: { enabled: ['codex', 'claude'] },
      accounts: { mode, include },
      display: { width: 400, height: 300, pageId: 1 },
      output: { directory },
      locale: { language: 'zh-CN', timeZone: 'Asia/Taipei' }
    },
    publisher: {
      async publish() {
        publishCalls += 1
      }
    },
    logger: { info() {}, warn() {}, error() {} },
    get publishCalls() {
      return publishCalls
    }
  }
}

test('a partial platform result is rendered locally but never pushed over the complete display', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'crs-ink-partial-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const current = runtime(directory, [
    { id: 'codex', async fetchSnapshots() { return [snapshot()] } },
    { id: 'claude', async fetchSnapshots() { throw new Error('upstream unavailable') } }
  ], [], 'all')

  await assert.rejects(executeCycle(current, { push: true }), /部分平台查询失败/)
  assert.equal(current.publishCalls, 0)
  await fs.access(path.join(directory, 'crs-dashboard-page-1.png'))
})

test('a failed unselected platform does not block a selected-account device push', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'crs-ink-unselected-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const current = runtime(directory, [
    { id: 'codex', async fetchSnapshots() { return [snapshot()] } },
    { id: 'claude', async fetchSnapshots() { throw new Error('upstream unavailable') } }
  ])

  const result = await executeCycle(current, { push: true })
  assert.equal(current.publishCalls, 1)
  assert.deepEqual(result.accounts.map((account) => account.key), ['codex:one'])
})

test('a missing selected account prevents a device push', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'crs-ink-missing-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const current = runtime(
    directory,
    [{ id: 'codex', async fetchSnapshots() { return [snapshot()] } }],
    ['codex:one', 'codex:missing']
  )

  await assert.rejects(executeCycle(current, { push: true }), /codex:missing/)
  assert.equal(current.publishCalls, 0)
})

test('render and push cycles sharing a config directory cannot overlap', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'crs-ink-cycle-lock-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  let markStarted
  let releaseFetch
  const started = new Promise((resolve) => { markStarted = resolve })
  const fetchGate = new Promise((resolve) => { releaseFetch = resolve })
  const current = runtime(directory, [
    {
      id: 'codex',
      async fetchSnapshots() {
        markStarted()
        await fetchGate
        return [snapshot()]
      }
    }
  ])
  current.store = { configDir: directory }

  const firstCycle = executeCycle(current, { push: false })
  await started
  await assert.rejects(
    executeCycle(current, { push: false }),
    /已有另一个查询、渲染或推送任务正在运行/
  )
  releaseFetch()
  await firstCycle
  await assert.rejects(fs.access(path.join(directory, 'cycle.lock')), { code: 'ENOENT' })
})

test('snapshot filtering requires explicit selected or all semantics', () => {
  const accounts = [snapshot(), { ...snapshot(), key: 'codex:two' }]

  assert.deepEqual(
    filterSnapshots(accounts, { mode: 'selected', include: ['codex:two'] }).map(
      (account) => account.key
    ),
    ['codex:two']
  )
  assert.equal(filterSnapshots(accounts, { mode: 'all', include: [] }).length, 2)
  assert.throws(() => filterSnapshots(accounts, ['codex:one']), /must be an object/)
})
