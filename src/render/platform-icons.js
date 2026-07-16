const MODE_ICON_SIZE = Object.freeze({
  hero: 16,
  full: 12,
  compact: 12,
  dense: 10,
  micro: 10,
  tiny: 10
})

const PLATFORM_ICON_IDS = Object.freeze({
  codex: 'openai',
  claude: 'claude'
})

// Native pixel redraws preserve the supplied brand silhouettes without runtime scaling.
const PLATFORM_ICON_BITMAPS = Object.freeze({
  openai: Object.freeze({
    10: Object.freeze([
      '0001111000',
      '0011001110',
      '0110110010',
      '1101100111',
      '1011001001',
      '1001001101',
      '1110011011',
      '0100110110',
      '0111101100',
      '0000111100'
    ]),
    12: Object.freeze([
      '000011110000',
      '000110011100',
      '001100110010',
      '011001100010',
      '110011000111',
      '101110010001',
      '100010011101',
      '111000110011',
      '010001100110',
      '011001110110',
      '011110011000',
      '000001111000'
    ]),
    16: Object.freeze([
      '0000011110000000',
      '0000110011111000',
      '0001100011001100',
      '0011001100000110',
      '0111011001110010',
      '1101011111011110',
      '1101011001100110',
      '1101010000110011',
      '1100110000110011',
      '0110001101101011',
      '0111100110111011',
      '0110111001101110',
      '0110000011001100',
      '0011001100011000',
      '0001111100110000',
      '0000000111100000'
    ])
  }),
  claude: Object.freeze({
    10: Object.freeze([
      '0001001000',
      '0001001010',
      '0100101010',
      '0010111001',
      '1111111111',
      '0001111001',
      '0101111010',
      '0010101010',
      '0001010100',
      '0000010000'
    ]),
    12: Object.freeze([
      '001010010000',
      '001010010010',
      '100101010100',
      '011011010101',
      '000111111010',
      '111111111111',
      '000111111100',
      '011011111010',
      '100101011001',
      '001001010100',
      '010010010010',
      '000010010000'
    ]),
    16: Object.freeze([
      '0001001001000000',
      '0001001001000100',
      '0000101001001000',
      '1000100101001000',
      '0110010101010001',
      '0001101011100010',
      '1100010111100100',
      '0011111111111000',
      '1111111111111111',
      '0000011111111000',
      '0001100111100110',
      '0110001011010001',
      '1000010101001000',
      '0000100100100100',
      '0000100100100010',
      '0001000100010000'
    ])
  })
})

const MORE_BITMAP = Object.freeze(['010', '111', '010'])

function bitmapBounds(bitmap) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let y = 0; y < bitmap.length; y += 1) {
    for (let x = 0; x < bitmap[y].length; x += 1) {
      if (bitmap[y][x] !== '1') continue
      minX = Math.min(minX, x)
      minY = Math.min(minY, y)
      maxX = Math.max(maxX, x)
      maxY = Math.max(maxY, y)
    }
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null
}

function validateBitmap(bitmap, size) {
  if (bitmap.length !== size || bitmap.some((row) => row.length !== size || /[^01]/.test(row))) {
    throw new Error(`Invalid ${size}px platform icon bitmap`)
  }
  if (!bitmapBounds(bitmap)) throw new Error(`Empty ${size}px platform icon bitmap`)
}

for (const sizes of Object.values(PLATFORM_ICON_BITMAPS)) {
  for (const [size, bitmap] of Object.entries(sizes)) validateBitmap(bitmap, Number(size))
}

function bitmapPixels(bitmap, originX, originY) {
  const pixels = []
  for (let y = 0; y < bitmap.length; y += 1) {
    for (let x = 0; x < bitmap[y].length; x += 1) {
      if (bitmap[y][x] === '1') pixels.push({ x: originX + x, y: originY + y })
    }
  }
  return pixels
}

function pixelPath(pixels) {
  const rows = new Map()
  for (const pixel of pixels) {
    const row = rows.get(pixel.y) || []
    row.push(pixel.x)
    rows.set(pixel.y, row)
  }

  const commands = []
  for (const [y, xs] of [...rows.entries()].sort(([left], [right]) => left - right)) {
    xs.sort((left, right) => left - right)
    let start = xs[0]
    let end = xs[0]
    for (let index = 1; index < xs.length; index += 1) {
      const x = xs[index]
      if (x === end + 1) {
        end = x
        continue
      }
      const width = end - start + 1
      commands.push(`M${start} ${y}h${width}v1h-${width}z`)
      start = x
      end = x
    }
    const width = end - start + 1
    commands.push(`M${start} ${y}h${width}v1h-${width}z`)
  }
  return commands.join('')
}

function translatedBounds(bounds, originX, originY) {
  return {
    minX: originX + bounds.minX,
    minY: originY + bounds.minY,
    maxX: originX + bounds.maxX,
    maxY: originY + bounds.maxY
  }
}

export function getPlatformIconBitmap(platform, size) {
  const iconId = PLATFORM_ICON_IDS[platform]
  return PLATFORM_ICON_BITMAPS[iconId]?.[size] || null
}

export function getPlatformIconLayout({
  platform,
  mode,
  x,
  y,
  width,
  height,
  hasExtraWindow = false
}) {
  const size = MODE_ICON_SIZE[mode]
  const iconId = PLATFORM_ICON_IDS[platform]
  const bitmap = getPlatformIconBitmap(platform, size)
  if (!bitmap) return null

  const bounds = bitmapBounds(bitmap)
  const targetCenterX = x + (width - 1) / 2
  const targetCenterY = y + (height - 1) / 2
  const bitmapCenterX = (bounds.minX + bounds.maxX) / 2
  const bitmapCenterY = (bounds.minY + bounds.maxY) / 2
  let originX = Math.floor(targetCenterX - bitmapCenterX + 1e-6)
  const originY = Math.floor(targetCenterY - bitmapCenterY + 1e-6)
  const markerBounds = bitmapBounds(MORE_BITMAP)

  if (hasExtraWindow) {
    const mainWidth = bounds.maxX - bounds.minX + 1
    const markerWidth = markerBounds.maxX - markerBounds.minX + 1
    const groupWidth = mainWidth + 1 + markerWidth
    const groupLeft = Math.floor(targetCenterX - (groupWidth - 1) / 2 + 1e-6)
    originX = groupLeft - bounds.minX
  }

  const mainPixels = bitmapPixels(bitmap, originX, originY)
  const mainBounds = translatedBounds(bounds, originX, originY)
  const markerPixels = hasExtraWindow
    ? bitmapPixels(
        MORE_BITMAP,
        mainBounds.maxX + 2 - markerBounds.minX,
        mainBounds.maxY - markerBounds.maxY
      )
    : []

  return {
    iconId,
    size,
    mainBounds,
    mainPixels,
    markerPixels,
    svg: `<path d="${pixelPath(mainPixels)}" class="platform-icon" data-platform-icon="${iconId}" data-icon-size="${size}"/>${
      markerPixels.length > 0
        ? `<path d="${pixelPath(markerPixels)}" class="platform-icon-more" data-platform-icon-more="true"/>`
        : ''
    }`
  }
}

export function renderPlatformIcon(options) {
  return getPlatformIconLayout(options)?.svg || ''
}

export { MODE_ICON_SIZE, PLATFORM_ICON_BITMAPS, PLATFORM_ICON_IDS }
