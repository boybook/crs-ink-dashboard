import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import opentype from 'opentype.js'

const FONT_SIZES = [8, 10, 12]
const fontDirectory = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../assets/fonts'
)

const classSizes = {
  'header-title': 12,
  'header-meta': 8,
  summary: 8,
  'hero-label': 12,
  'hero-value': 10,
  'hero-reset': 8,
  'hero-remaining': 8,
  'hero-detail': 10,
  'full-label': 8,
  'full-value': 10,
  'full-reset': 8,
  'full-detail': 8,
  'compact-label': 8,
  'compact-value': 8,
  'compact-detail': 8,
  'dense-label': 8,
  'dense-value': 8,
  'dense-detail': 8,
  'micro-metric': 8,
  'micro-detail': 8,
  'tiny-metric': 8,
  'empty-title': 12,
  'empty-detail': 8
}

let fontPromise = null

function toArrayBuffer(buffer) {
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength)
}

async function loadFonts() {
  const entries = await Promise.all(
    FONT_SIZES.map(async (size) => {
      const filePath = path.join(
        fontDirectory,
        `fusion-pixel-${size}px-proportional-zh_hans.otf`
      )
      const buffer = await fs.readFile(filePath)
      return [size, opentype.parse(toArrayBuffer(buffer))]
    })
  )
  return new Map(entries)
}

export function getPixelFonts() {
  if (!fontPromise) fontPromise = loadFonts()
  return fontPromise
}

function decodeXml(value) {
  return value
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&')
}

function attribute(attributes, name) {
  const match = attributes.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`))
  return match?.[1] ?? null
}

function resolveSize(attributes, classes) {
  const inlineSize = attribute(attributes, 'style')?.match(/font-size\s*:\s*(\d+(?:\.\d+)?)px/i)?.[1]
  const requested = inlineSize ? Number(inlineSize) : classes.map((name) => classSizes[name]).find(Boolean) || 8
  if (!FONT_SIZES.includes(requested)) {
    throw new Error(`Unsupported Fusion Pixel size ${requested}px; expected 8, 10, or 12`)
  }
  return requested
}

function resolveFill(classes) {
  return classes.some((name) =>
    ['header-title', 'header-meta', 'platform-text', 'status-text-inverse'].includes(name)
  )
    ? '#fff'
    : '#000'
}

function fitText(font, text, size, maxWidth) {
  if (!Number.isFinite(maxWidth) || maxWidth <= 0) return text
  if (font.getAdvanceWidth(text, size, { kerning: true }) <= maxWidth) return text
  const suffix = '…'
  const characters = Array.from(text)
  while (characters.length > 0) {
    const candidate = `${characters.join('')}${suffix}`
    if (font.getAdvanceWidth(candidate, size, { kerning: true }) <= maxWidth) return candidate
    characters.pop()
  }
  return font.getAdvanceWidth(suffix, size, { kerning: true }) <= maxWidth ? suffix : ''
}

function replaceMissingGlyphs(font, text) {
  return Array.from(text, (character) =>
    font.charToGlyphIndex(character) === 0 ? '?' : character
  ).join('')
}

function parseCenterBox(attributes) {
  const value = attribute(attributes, 'data-center-box')
  if (!value) return null
  const values = value.trim().split(/\s+/).map(Number)
  if (values.length !== 4 || values.some((item) => !Number.isFinite(item))) return null
  const [x, y, width, height] = values
  if (width <= 0 || height <= 0) return null
  return { x, y, width, height }
}

function centerPixelGlyph(font, text, size, box) {
  const bounds = font.getPath(text, 0, 0, size, { kerning: true }).getBoundingBox()
  const targetX = box.x + (box.width - 1) / 2
  const targetY = box.y + (box.height - 1) / 2
  const glyphCenterX = (bounds.x1 + bounds.x2 - 1) / 2
  const glyphCenterY = (bounds.y1 + bounds.y2 - 1) / 2
  return {
    x: Math.floor(targetX - glyphCenterX + 1e-6),
    y: Math.floor(targetY - glyphCenterY + 1e-6)
  }
}

function renderTextPath(content, attributes, fonts) {
  const x = Number(attribute(attributes, 'x') || 0)
  const y = Number(attribute(attributes, 'y') || 0)
  const anchor = attribute(attributes, 'text-anchor') || 'start'
  const classes = (attribute(attributes, 'class') || '').split(/\s+/).filter(Boolean)
  const size = resolveSize(attributes, classes)
  const font = fonts.get(size)
  const maxWidth = Number(attribute(attributes, 'data-max-width'))
  const text = fitText(font, replaceMissingGlyphs(font, decodeXml(content)), size, maxWidth)
  if (!text) return ''
  const width = font.getAdvanceWidth(text, size, { kerning: true })
  const rawOriginX = anchor === 'middle' ? x - width / 2 : anchor === 'end' ? x - width : x
  const centerBox = parseCenterBox(attributes)
  const centered = centerBox ? centerPixelGlyph(font, text, size, centerBox) : null
  const originX = centered?.x ?? Math.round(rawOriginX)
  const baselineY = centered?.y ?? Math.round(y)
  const pathData = font.getPath(text, originX, baselineY, size, { kerning: true }).toPathData(0)
  if (!pathData) return ''
  return `<path d="${pathData}" fill="${resolveFill(classes)}"/>`
}

export async function pixelizeSvg(svg) {
  const fonts = await getPixelFonts()
  return svg.replace(/<text\s+([^>]*)>([\s\S]*?)<\/text>/g, (_match, attributes, content) =>
    renderTextPath(content, attributes, fonts)
  )
}
