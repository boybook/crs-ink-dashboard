import assert from 'node:assert/strict'
import test from 'node:test'
import { getPixelFonts, pixelizeSvg } from '../src/render/pixel-font.js'

test('bundled Fusion Pixel fonts render Chinese SVG text as self-contained paths', async () => {
  const fonts = await getPixelFonts()
  assert.deepEqual([...fonts.keys()].sort((a, b) => a - b), [8, 10, 12])

  const output = await pixelizeSvg(
    '<svg><text x="100" y="20" text-anchor="middle" class="header-title">账户概览</text></svg>'
  )
  assert.doesNotMatch(output, /<text/)
  assert.match(output, /<path d="M/)
  assert.match(output, /fill="#fff"/)
  assert.doesNotMatch(output, /\d\.\d/)
})

test('all three native design sizes render without transforms or fractional paths', async () => {
  for (const size of [8, 10, 12]) {
    const output = await pixelizeSvg(
      `<svg><text x="1" y="${size}" style="font-size:${size}px">像素 ${size}</text></svg>`
    )
    assert.doesNotMatch(output, /<text|transform=/)
    assert.doesNotMatch(output, /\d\.\d/)
  }
})

test('unsupported characters use a visible ASCII fallback instead of glyph zero', async () => {
  const unsupported = await pixelizeSvg(
    '<svg><text x="0" y="12" style="font-size:12px">😀</text></svg>'
  )
  const fallback = await pixelizeSvg(
    '<svg><text x="0" y="12" style="font-size:12px">?</text></svg>'
  )
  assert.equal(unsupported, fallback)
})

test('text fitting uses exact pixel width and one native ellipsis glyph', async () => {
  const fitted = await pixelizeSvg(
    '<svg><text x="0" y="8" style="font-size:8px" data-max-width="43">长中文账号名称</text></svg>'
  )
  const expected = await pixelizeSvg(
    '<svg><text x="0" y="8" style="font-size:8px">长中文账…</text></svg>'
  )

  assert.equal(fitted, expected)
})

test('non-standard Fusion Pixel sizes are rejected instead of resampled', async () => {
  await assert.rejects(
    pixelizeSvg('<svg><text x="0" y="10" style="font-size:9px">禁止抽样</text></svg>'),
    /expected 8, 10, or 12/
  )
})
