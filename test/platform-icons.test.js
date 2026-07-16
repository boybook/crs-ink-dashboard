import assert from 'node:assert/strict'
import test from 'node:test'
import {
  getPlatformIconBitmap,
  getPlatformIconLayout,
  MODE_ICON_SIZE,
  PLATFORM_ICON_BITMAPS,
  PLATFORM_ICON_IDS
} from '../src/render/platform-icons.js'

function pixelKey(pixel) {
  return `${pixel.x},${pixel.y}`
}

function bitmapPixels(bitmap) {
  const pixels = []
  for (let y = 0; y < bitmap.length; y += 1) {
    for (let x = 0; x < bitmap[y].length; x += 1) {
      if (bitmap[y][x] === '1') pixels.push({ x, y })
    }
  }
  return pixels
}

function isEightConnected(bitmap) {
  const pixels = bitmapPixels(bitmap)
  const remaining = new Set(pixels.map(pixelKey))
  const stack = [pixels[0]]
  remaining.delete(pixelKey(pixels[0]))
  while (stack.length > 0) {
    const pixel = stack.pop()
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const neighbor = { x: pixel.x + dx, y: pixel.y + dy }
        if (!remaining.delete(pixelKey(neighbor))) continue
        stack.push(neighbor)
      }
    }
  }
  return remaining.size === 0
}

test('platform IDs select native OpenAI and Claude icon families', () => {
  assert.deepEqual(PLATFORM_ICON_IDS, { codex: 'openai', claude: 'claude' })
  assert.equal(getPlatformIconBitmap('other', 10), null)

  for (const size of [10, 12, 16]) {
    const openai = getPlatformIconBitmap('codex', size)
    const claude = getPlatformIconBitmap('claude', size)
    assert.equal(openai.length, size)
    assert.equal(claude.length, size)
    assert.notDeepEqual(openai, claude)

    for (const bitmap of [openai, claude]) {
      assert.ok(bitmap.every((row) => row.length === size && /^[01]+$/.test(row)))
    }
  }

  assert.deepEqual(Object.keys(PLATFORM_ICON_BITMAPS).sort(), ['claude', 'openai'])
})

test('hand-redrawn marks keep intentional negative space without isolated noise', () => {
  for (const size of [10, 12, 16]) {
    const openai = getPlatformIconBitmap('codex', size)
    const claude = getPlatformIconBitmap('claude', size)
    const center = [size / 2 - 1, size / 2]

    assert.ok(center.every((y) => center.every((x) => openai[y][x] === '0')))
    assert.ok(center.every((y) => center.every((x) => claude[y][x] === '1')))
    for (const bitmap of [openai, claude]) {
      const density = bitmapPixels(bitmap).length / (size * size)
      assert.ok(density >= 0.35 && density <= 0.55)
      assert.equal(isEightConnected(bitmap), true)
    }
  }
})

test('10px, 12px, and 16px icon ink stays centered on integer pixels', () => {
  const layouts = [
    { mode: 'hero', width: 40, height: 28 },
    { mode: 'full', width: 30, height: 20 },
    { mode: 'compact', width: 30, height: 20 },
    { mode: 'dense', width: 20, height: 15 },
    { mode: 'micro', width: 20, height: 15 },
    { mode: 'tiny', width: 20, height: 15 }
  ]

  for (const platform of ['codex', 'claude']) {
    for (const box of layouts) {
      const x = 7
      const y = 11
      const layout = getPlatformIconLayout({ platform, x, y, ...box })
      const centerX = (layout.mainBounds.minX + layout.mainBounds.maxX) / 2
      const centerY = (layout.mainBounds.minY + layout.mainBounds.maxY) / 2
      const targetX = x + (box.width - 1) / 2
      const targetY = y + (box.height - 1) / 2

      assert.equal(layout.size, MODE_ICON_SIZE[box.mode])
      assert.ok(Math.abs(centerX - targetX) <= 0.5)
      assert.ok(Math.abs(centerY - targetY) <= 0.5)
      assert.ok(
        layout.mainPixels.every(
          (pixel) => Number.isInteger(pixel.x) && Number.isInteger(pixel.y)
        )
      )
      assert.ok(layout.mainPixels.every((pixel) => pixel.x >= x && pixel.x < x + box.width))
      assert.ok(layout.mainPixels.every((pixel) => pixel.y >= y && pixel.y < y + box.height))
      assert.doesNotMatch(layout.svg, /transform=|<text|\d+\.\d+/)
    }
  }
})

test('extra-window marker and provider icon form one centered pixel group', () => {
  const boxes = [
    { mode: 'hero', width: 40, height: 28 },
    { mode: 'full', width: 30, height: 20 },
    { mode: 'dense', width: 20, height: 15 }
  ]

  for (const box of boxes) {
    const x = 4
    const y = 41
    const layout = getPlatformIconLayout({
      platform: 'claude',
      x,
      y,
      ...box,
      hasExtraWindow: true
    })
    const main = new Set(layout.mainPixels.map(pixelKey))
    const allPixels = [...layout.mainPixels, ...layout.markerPixels]
    const minX = Math.min(...allPixels.map((pixel) => pixel.x))
    const maxX = Math.max(...allPixels.map((pixel) => pixel.x))
    const minMarkerX = Math.min(...layout.markerPixels.map((pixel) => pixel.x))

    assert.equal(layout.markerPixels.length, 5)
    assert.ok(layout.markerPixels.every((pixel) => !main.has(pixelKey(pixel))))
    assert.ok(
      layout.markerPixels.every((pixel) => pixel.x >= x && pixel.x < x + box.width)
    )
    assert.ok(
      layout.markerPixels.every((pixel) => pixel.y >= y && pixel.y < y + box.height)
    )
    assert.equal(minMarkerX - layout.mainBounds.maxX, 2)
    assert.equal((minX + maxX) / 2, x + (box.width - 1) / 2)
    assert.match(layout.svg, /data-platform-icon="claude"/)
    assert.match(layout.svg, /data-platform-icon-more="true"/)
  }
})
