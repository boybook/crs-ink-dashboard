import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import sharp from 'sharp'
import { CodexAdapter } from '../src/platforms/codex-adapter.js'
import {
  getCompactRowOffsets,
  getGrid,
  renderDashboard
} from '../src/render/dashboard-renderer.js'
import { getPlatformIconLayout } from '../src/render/platform-icons.js'

function makeConfig(pageId = 1) {
  return {
    platforms: { enabled: ['codex'] },
    accounts: { include: [] },
    display: { width: 400, height: 300, pageId },
    locale: { language: 'zh-CN', timeZone: 'Asia/Taipei' }
  }
}

function makeSnapshot(index, overrides = {}) {
  const adapter = new CodexAdapter({}, { staleAfterMinutes: 30 })
  return adapter.normalize({
    id: `account-${index}`,
    name: index === 2 ? 'A very long account name that must be clipped safely' : `Account ${index}`,
    isActive: true,
    schedulable: true,
    status: 'active',
    rateLimitStatus: { status: 'normal', isRateLimited: false },
    codexUsage: {
      updatedAt: new Date().toISOString(),
      primary: {
        usedPercent: 20 + index,
        windowMinutes: 300,
        resetAt: '2026-07-12T18:00:00.000Z',
        remainingSeconds: 1000
      },
      secondary: {
        usedPercent: 40 + index,
        windowMinutes: 10080,
        resetAt: '2026-07-18T18:00:00.000Z',
        remainingSeconds: 500000
      }
    },
    ...overrides
  })
}

test('renderer creates one 400x300 strictly binary PNG', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'crs-ink-render-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))

  const pages = await renderDashboard({
    accounts: [makeSnapshot(1, { name: '生产主账号' }), makeSnapshot(2), makeSnapshot(3)],
    config: makeConfig(),
    outputDir: directory
  })

  assert.equal(pages.length, 1)
  for (const page of pages) {
    const image = sharp(page.path)
    const metadata = await image.metadata()
    assert.equal(metadata.width, 400)
    assert.equal(metadata.height, 300)
    assert.ok((await fs.stat(page.path)).size < 2 * 1024 * 1024)

    const { data, info } = await image.removeAlpha().raw().toBuffer({ resolveWithObject: true })
    const values = new Set()
    for (let offset = 0; offset < data.length; offset += info.channels) {
      values.add(data[offset])
      values.add(data[offset + 1])
      values.add(data[offset + 2])
    }
    assert.deepEqual([...values].sort((a, b) => a - b), [0, 255])
  }
})

test('single-page grid changes density as account count grows', () => {
  assert.deepEqual(getGrid(1), { columns: 1, rows: 1, mode: 'hero' })
  assert.deepEqual(getGrid(2), { columns: 1, rows: 2, mode: 'full' })
  assert.deepEqual(getGrid(4), { columns: 2, rows: 2, mode: 'compact' })
  assert.deepEqual(getGrid(6), { columns: 2, rows: 3, mode: 'dense' })
  assert.deepEqual(getGrid(9), { columns: 3, rows: 3, mode: 'dense' })
  assert.deepEqual(getGrid(12), { columns: 3, rows: 4, mode: 'micro' })
  assert.deepEqual(getGrid(16), { columns: 4, rows: 4, mode: 'micro' })
})

test('compact quota rows balance the space between the header and detail line', () => {
  const [firstRow, secondRow] = getCompactRowOffsets(117, 20)
  const topGap = firstRow - 20
  const bottomGap = 117 - 13 - (secondRow + 10)

  assert.deepEqual([firstRow, secondRow], [45, 69])
  assert.equal(topGap, bottomGap)
})

test('renderer refuses to silently omit accounts over the single-page safety limit', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'crs-ink-overflow-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))

  await assert.rejects(
    renderDashboard({
      accounts: Array.from({ length: 17 }, (_, index) => makeSnapshot(index + 1)),
      config: makeConfig(),
      outputDir: directory
    }),
    /exceed the single-page 16-account limit/
  )
})

test('native pixel-font layouts render cleanly at 1, 4, 9, and 16 accounts', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'crs-ink-density-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))

  for (const count of [1, 4, 9, 16]) {
    const accounts = Array.from({ length: count }, (_, index) =>
      makeSnapshot(index + 1, {
        name: index === count - 1 ? '超长中文账户名称用于验证精确裁切不会跨越卡片边界' : `账户 ${index + 1}`
      })
    )
    accounts.at(-1).availability = {
      ...accounts.at(-1).availability,
      level: 'error',
      state: 'error',
      label: 'ERROR',
      detail: '异常详情很长并且包含不支持字符 😀，应安全替换和裁切'
    }
    const directory = path.join(root, String(count))
    const [page] = await renderDashboard({
      accounts,
      config: makeConfig(),
      outputDir: directory
    })
    const image = sharp(page.path)
    const metadata = await image.metadata()
    assert.deepEqual([metadata.width, metadata.height], [400, 300])
    const { data } = await image.greyscale().raw().toBuffer({ resolveWithObject: true })
    assert.deepEqual([...new Set(data)].sort((left, right) => left - right), [0, 255])
  }
})

test('one-pixel card strokes stay one physical pixel after rasterization', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'crs-ink-crisp-stroke-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const [page] = await renderDashboard({
    accounts: [makeSnapshot(1)],
    config: makeConfig(),
    outputDir: directory
  })
  const { data, info } = await sharp(page.path).greyscale().raw().toBuffer({ resolveWithObject: true })
  const pixel = (x, y) => data[y * info.width + x]

  assert.equal(pixel(3, 130), 0)
  assert.equal(pixel(4, 130), 255)
})

test('cards fill the space above a single bottom summary without divider lines', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'crs-ink-visual-hierarchy-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const [page] = await renderDashboard({
    accounts: [makeSnapshot(1)],
    config: makeConfig(),
    outputDir: directory
  })
  const { data, info } = await sharp(page.path).greyscale().raw().toBuffer({ resolveWithObject: true })
  const pixel = (x, y) => data[y * info.width + x]
  let summaryPixels = 0
  for (let y = 286; y <= 294; y += 1) {
    for (let x = 0; x < info.width; x += 1) {
      if (pixel(x, y) === 0) summaryPixels += 1
    }
  }

  assert.equal(pixel(200, 40), 0)
  assert.equal(pixel(200, 278), 0)
  assert.equal(pixel(399, 56), 255)
  assert.equal(pixel(200, 280), 255)
  assert.ok(summaryPixels > 20)
})

test('dense card titles use the full measured width before one ellipsis', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'crs-ink-title-width-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const accounts = Array.from({ length: 16 }, (_, index) =>
    makeSnapshot(index + 1, { name: '长中文账号名称用于验证裁切边界' })
  )
  const [page] = await renderDashboard({
    accounts,
    config: makeConfig(),
    outputDir: directory
  })
  const { data, info } = await sharp(page.path).greyscale().raw().toBuffer({ resolveWithObject: true })
  let titleRightEdge = -1
  for (let y = 41; y <= 55; y += 1) {
    for (let x = 29; x <= 72; x += 1) {
      if (data[y * info.width + x] === 0) titleRightEdge = Math.max(titleRightEdge, x)
    }
  }

  assert.equal(titleRightEdge, 67)
})

test('unusable accounts use dashed borders while stale usable accounts stay solid', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'crs-ink-unavailable-border-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const accounts = [
    makeSnapshot(1),
    makeSnapshot(2, {
      rateLimitStatus: {
        isRateLimited: true,
        minutesRemaining: 37,
        rateLimitResetAt: '2026-07-12T11:30:00.000Z'
      }
    }),
    makeSnapshot(3, { status: 'unauthorized', errorMessage: 'Refresh token expired' }),
    makeSnapshot(4, { isActive: false })
  ]
  const [page] = await renderDashboard({ accounts, config: makeConfig(), outputDir: directory })
  const { data, info } = await sharp(page.path).greyscale().raw().toBuffer({ resolveWithObject: true })
  const row = (y, startX, endX) =>
    Array.from({ length: endX - startX + 1 }, (_, offset) => data[y * info.width + startX + offset])

  assert.deepEqual([...new Set(row(157, 5, 196))], [0])
  assert.deepEqual([...new Set(row(157, 203, 394))].sort((a, b) => a - b), [0, 255])
  assert.deepEqual([...new Set(row(158, 203, 394))], [255])
  assert.deepEqual([...new Set(row(278, 5, 196))].sort((a, b) => a - b), [0, 255])
  assert.deepEqual([...new Set(row(278, 203, 394))].sort((a, b) => a - b), [0, 255])

  const staleDirectory = path.join(directory, 'stale')
  const stale = makeSnapshot(5)
  stale.quota.freshness = 'stale'
  const [stalePage] = await renderDashboard({
    accounts: [stale],
    config: makeConfig(),
    outputDir: staleDirectory
  })
  const staleImage = await sharp(stalePage.path).greyscale().raw().toBuffer()
  const staleBottom = Array.from(
    { length: 390 },
    (_, offset) => staleImage[278 * 400 + 5 + offset]
  )
  assert.deepEqual([...new Set(staleBottom)], [0])
})

test('provider icons and status badges are pixel-centered in both Chinese and English', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'crs-ink-badge-center-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))

  function pixelBounds(data, width, area, value) {
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (let y = area.y1; y <= area.y2; y += 1) {
      for (let x = area.x1; x <= area.x2; x += 1) {
        if (data[y * width + x] !== value) continue
        minX = Math.min(minX, x)
        minY = Math.min(minY, y)
        maxX = Math.max(maxX, x)
        maxY = Math.max(maxY, y)
      }
    }
    return { centerX: (minX + maxX) / 2, centerY: (minY + maxY) / 2 }
  }

  const layouts = [
    { count: 1, cardWidth: 392, platformWidth: 40, headerHeight: 28 },
    { count: 4, cardWidth: 194, platformWidth: 30, headerHeight: 20 },
    { count: 9, cardWidth: 128, platformWidth: 20, headerHeight: 15 },
    { count: 16, cardWidth: 95, platformWidth: 20, headerHeight: 15 }
  ]
  const contentY = 41
  for (const language of ['zh-CN', 'en']) {
    for (const layout of layouts) {
      const config = makeConfig()
      config.locale.language = language
      const accounts = Array.from({ length: layout.count }, (_, index) =>
        makeSnapshot(index + 1)
      )
      const [page] = await renderDashboard({
        accounts,
        config,
        outputDir: path.join(root, `${language}-${layout.count}`)
      })
      const { data, info } = await sharp(page.path)
        .greyscale()
        .raw()
        .toBuffer({ resolveWithObject: true })
      const statusWidth = layout.count >= 9 ? (language === 'zh-CN' ? 25 : 20) : 35
      const statusX = 4 + layout.cardWidth - statusWidth
      const platformIcon = pixelBounds(
        data,
        info.width,
        {
          x1: 4,
          y1: contentY,
          x2: 4 + layout.platformWidth - 1,
          y2: contentY + layout.headerHeight - 1
        },
        255
      )
      const statusText = pixelBounds(
        data,
        info.width,
        {
          x1: statusX,
          y1: contentY,
          x2: statusX + statusWidth - 2,
          y2: contentY + layout.headerHeight - 2
        },
        0
      )
      const expectedY = contentY + (layout.headerHeight - 1) / 2

      assert.ok(
        Math.abs(platformIcon.centerX - (4 + (layout.platformWidth - 1) / 2)) <= 0.5
      )
      assert.ok(Math.abs(platformIcon.centerY - expectedY) <= 0.5)
      assert.ok(
        Math.abs(statusText.centerX - (statusX + (statusWidth - 1) / 2)) <= 0.5
      )
      assert.ok(Math.abs(statusText.centerY - expectedY) <= 0.5)
    }
  }
})

test('renderer draws OpenAI and Claude provider marks from the platform registry', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'crs-ink-platform-icons-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const openai = makeSnapshot(1)
  const claude = makeSnapshot(2)
  claude.platform = 'claude'
  claude.platformLabel = 'Claude'
  claude.quota.windows.push({ id: 'third', label: '7D-S', usedPercent: 12, resetAt: null })

  const [page] = await renderDashboard({
    accounts: [openai, claude],
    config: { ...makeConfig(), platforms: { enabled: ['codex', 'claude'] } },
    outputDir: directory
  })
  const { data, info } = await sharp(page.path)
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const openaiLayout = getPlatformIconLayout({
    platform: 'codex',
    mode: 'full',
    x: 4,
    y: 41,
    width: 30,
    height: 20
  })
  const claudeLayout = getPlatformIconLayout({
    platform: 'claude',
    mode: 'full',
    x: 4,
    y: 162,
    width: 30,
    height: 20,
    hasExtraWindow: true
  })
  const pixel = ({ x, y }) => data[y * info.width + x]

  assert.equal(openaiLayout.iconId, 'openai')
  assert.equal(claudeLayout.iconId, 'claude')
  assert.ok(openaiLayout.mainPixels.every((point) => pixel(point) === 255))
  assert.ok(claudeLayout.mainPixels.every((point) => pixel(point) === 255))
  assert.ok(claudeLayout.markerPixels.every((point) => pixel(point) === 255))
})
