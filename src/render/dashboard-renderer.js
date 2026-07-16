import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { escapeXml, formatAbsoluteMinute, formatClock } from '../utils/format.js'
import { getLabels } from './i18n.js'
import { pixelizeSvg } from './pixel-font.js'
import { renderPlatformIcon } from './platform-icons.js'

const WIDTH = 400
const HEIGHT = 300
const MAX_ACCOUNTS = 16
const CONTENT = { x: 4, y: 41, width: 392, height: 238, gap: 4 }

function stableSort(accounts, platformOrder, includeOrder = []) {
  const selectedRank = new Map(includeOrder.map((key, index) => [key, index]))
  const platformRank = new Map(platformOrder.map((id, index) => [id, index]))
  return [...accounts].sort((left, right) => {
    if (selectedRank.size > 0) {
      const selectedDifference =
        (selectedRank.get(left.key) ?? 9999) - (selectedRank.get(right.key) ?? 9999)
      if (selectedDifference !== 0) return selectedDifference
    }
    const platformDifference =
      (platformRank.get(left.platform) ?? 999) - (platformRank.get(right.platform) ?? 999)
    if (platformDifference !== 0) return platformDifference
    return left.key.localeCompare(right.key)
  })
}

function getGrid(count) {
  if (count <= 1) return { columns: 1, rows: 1, mode: 'hero' }
  if (count === 2) return { columns: 1, rows: 2, mode: 'full' }
  if (count <= 4) return { columns: 2, rows: 2, mode: 'compact' }
  if (count <= 6) return { columns: 2, rows: 3, mode: 'dense' }
  if (count <= 9) return { columns: 3, rows: 3, mode: 'dense' }
  if (count <= 12) return { columns: 3, rows: 4, mode: 'micro' }
  return { columns: 4, rows: 4, mode: 'micro' }
}

function integerTracks(start, total, gap, count) {
  const available = total - gap * (count - 1)
  const base = Math.floor(available / count)
  let remainder = available - base * count
  let cursor = start
  return Array.from({ length: count }, () => {
    const size = base + (remainder > 0 ? 1 : 0)
    remainder = Math.max(0, remainder - 1)
    const track = { start: cursor, size }
    cursor += size + gap
    return track
  })
}

function getCompactRowOffsets(height, headerHeight) {
  const rowGap = 24
  const blockHeight = rowGap + 10
  const footerTop = height - 13
  const blockTop = Math.round((headerHeight + footerTop - blockHeight) / 2)
  return [blockTop, blockTop + rowGap]
}

function statusCounts(accounts) {
  return accounts.reduce(
    (counts, account) => {
      counts.total += 1
      const level = account.availability.level
      if (level === 'ok') counts.ok += 1
      if (level === 'warning') counts.warning += 1
      if (level === 'error') counts.error += 1
      if (level === 'disabled') counts.disabled += 1
      if (account.quota.freshness === 'stale') counts.stale += 1
      if (account.quota.freshness === 'missing') counts.missing += 1
      return counts
    },
    { total: 0, ok: 0, warning: 0, error: 0, disabled: 0, stale: 0, missing: 0 }
  )
}

function observedTimestamp(accounts) {
  const timestamps = accounts
    .map((account) => Date.parse(account.quota.observedAt))
    .filter(Number.isFinite)
  return timestamps.length > 0 ? new Date(Math.max(...timestamps)) : null
}

function statusText(account, labels, short = false) {
  const health = account.availability
  let label = health.label
  if (health.level === 'ok' && account.quota.freshness === 'stale') label = 'STALE'
  if (health.level === 'ok' && account.quota.freshness === 'missing') label = 'NO DATA'
  const dictionary = short ? labels.shortStatus : labels.status
  return dictionary[label] || label
}

function resetLabel(window, timeZone, labels, compact = false) {
  if (!window?.resetAt) return '--'
  const date = new Date(window.resetAt)
  if (Number.isNaN(date.getTime())) return '--'
  const now = new Date()
  const dayFormatter = new Intl.DateTimeFormat('en-CA', { timeZone })
  const sameDay = dayFormatter.format(date) === dayFormatter.format(now)
  const options = sameDay
    ? { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }
    : { timeZone, month: '2-digit', day: '2-digit' }
  const formatted = new Intl.DateTimeFormat('en-GB', options).format(date)
  return compact ? formatted : labels.reset(formatted)
}

function percentage(window) {
  return Number.isFinite(window?.usedPercent) ? Math.round(window.usedPercent) : null
}

function bar(x, y, width, height, percent, className = '') {
  const fillWidth = percent === null ? 0 : Math.round((Math.min(100, Math.max(0, percent)) / 100) * width)
  return `
    <rect x="${x}" y="${y}" width="${width}" height="${height}" class="bar-frame ${className}"/>
    ${fillWidth > 0 ? `<rect x="${x}" y="${y}" width="${fillWidth}" height="${height}" class="bar-fill"/>` : ''}
    ${percent === null ? `<path d="M${x + 2} ${y + height - 1} l${Math.min(8, width / 3)} -${Math.max(2, height - 2)} m1 ${Math.max(2, height - 2)} l${Math.min(8, width / 3)} -${Math.max(2, height - 2)}" class="hatch"/>` : ''}`
}

function estimateTextWidth(text, fontSize) {
  return Array.from(text).reduce(
    (width, character) => width + (character.codePointAt(0) > 127 ? fontSize : fontSize * 0.58),
    0
  )
}

function cardHeader(account, x, y, width, mode, labels) {
  const short = mode === 'dense' || mode === 'micro' || mode === 'tiny'
  const headerHeight = mode === 'hero' ? 28 : mode === 'full' || mode === 'compact' ? 20 : 15
  const platformWidth = mode === 'hero' ? 40 : mode === 'full' || mode === 'compact' ? 30 : 20
  const fontSize = mode === 'hero' ? 12 : mode === 'full' || mode === 'compact' ? 10 : 8
  const platformFontSize = mode === 'hero' ? 10 : 8
  const statusFontSize = mode === 'hero' ? 10 : 8
  const hasExtraWindow = account.quota.windows.length > 2
  const platformIcon = renderPlatformIcon({
    platform: account.platform,
    mode,
    x,
    y,
    width: platformWidth,
    height: headerHeight,
    hasExtraWindow
  })
  const platformFallback = hasExtraWindow ? 'CRS+' : 'CRS'
  const label = statusText(account, labels, short)
  const statusWidth = Math.round(
    Math.max(
      short ? 20 : 35,
      Math.min(short ? 34 : 58, estimateTextWidth(label, statusFontSize) + 9)
    )
  )
  const nameWidth = Math.max(10, width - platformWidth - statusWidth - 7)
  const inverse = ['warning', 'error'].includes(account.availability.level)

  return {
    height: headerHeight,
    svg: `
      <rect x="${x}" y="${y}" width="${platformWidth}" height="${headerHeight}" class="platform"/>
      ${platformIcon || `<text x="${x + platformWidth / 2}" y="${y + headerHeight * 0.7}" text-anchor="middle" class="platform-text" style="font-size:${platformFontSize}px" data-center-box="${x} ${y} ${platformWidth} ${headerHeight}">${platformFallback}</text>`}
      <text x="${x + platformWidth + 5}" y="${y + headerHeight * 0.7}" class="account-name" style="font-size:${fontSize}px" data-max-width="${nameWidth}">${escapeXml(account.identity.name)}</text>
      <rect x="${x + width - statusWidth}" y="${y}" width="${statusWidth}" height="${headerHeight}" class="status ${inverse ? 'status-inverse' : ''}"/>
      <text x="${x + width - statusWidth / 2}" y="${y + headerHeight * 0.7}" text-anchor="middle" class="status-text ${inverse ? 'status-text-inverse' : ''}" style="font-size:${statusFontSize}px" data-max-width="${statusWidth - 4}" data-center-box="${x + width - statusWidth} ${y} ${statusWidth} ${headerHeight}">${escapeXml(label)}</text>`
  }
}

function detailFor(account, timeZone, labels, { compact = false } = {}) {
  if (account.availability.level !== 'ok') {
    const formatter = labels.health[account.availability.state]
    const recoveryAt = formatAbsoluteMinute(account.availability.rateLimit?.resetAt, timeZone)
    return formatter ? formatter(account, { compact, recoveryAt }) : account.availability.detail
  }
  if (account.quota.freshness === 'stale') return labels.staleDetail
  if (account.quota.freshness === 'missing') return labels.missingDetail
  return labels.snapshot(formatClock(account.quota.observedAt, timeZone))
}

function renderHero(account, x, y, width, height, timeZone, header, labels) {
  const windows = account.quota.windows.slice(0, 2)
  while (windows.length < 2) windows.push(null)
  const rowTop = y + header.height + 22
  const rowGap = 51
  const rows = windows.map((window, index) => {
    const rowY = rowTop + index * rowGap
    const used = percentage(window)
    const remaining = used === null ? '--' : labels.left(100 - used)
    return `
      <text x="${x + 14}" y="${rowY}" class="hero-label" data-max-width="40">${escapeXml(window?.label || '--')}</text>
      ${bar(x + 58, rowY - 13, width - 175, 16, used)}
      <text x="${x + width - 105}" y="${rowY}" class="hero-value">${used === null ? '--%' : escapeXml(labels.used(used))}</text>
      <text x="${x + 58}" y="${rowY + 16}" class="hero-remaining">${remaining}</text>
      <text x="${x + width - 14}" y="${rowY + 16}" text-anchor="end" class="hero-reset" data-max-width="120">${escapeXml(resetLabel(window, timeZone, labels))}</text>`
  })
  return `${rows.join('')}
    <line x1="${x + 12}" y1="${y + height - 35}" x2="${x + width - 12}" y2="${y + height - 35}" class="hairline"/>
    <text x="${x + 12}" y="${y + height - 14}" class="hero-detail" data-max-width="${width - 24}">${escapeXml(detailFor(account, timeZone, labels))}</text>`
}

function renderFull(account, x, y, width, height, timeZone, header, labels) {
  const windows = account.quota.windows.slice(0, 2)
  while (windows.length < 2) windows.push(null)
  return windows
    .map((window, index) => {
      const rowY = y + header.height + 10 + index * 24
      const used = percentage(window)
      return `
        <text x="${x + 8}" y="${rowY + 9}" class="full-label" data-max-width="31">${escapeXml(window?.label || '--')}</text>
        ${bar(x + 43, rowY, width - 207, 11, used)}
        <text x="${x + width - 155}" y="${rowY + 9}" class="full-value">${used === null ? '--%' : `${used}%`}</text>
        <text x="${x + width - 8}" y="${rowY + 9}" text-anchor="end" class="full-reset">${escapeXml(resetLabel(window, timeZone, labels))}</text>`
    })
    .join('') +
    `<text x="${x + 8}" y="${y + height - 8}" class="full-detail" data-max-width="${width - 16}">${escapeXml(detailFor(account, timeZone, labels))}</text>`
}

function renderCompact(account, x, y, width, height, timeZone, header, labels) {
  const windows = account.quota.windows.slice(0, 2)
  while (windows.length < 2) windows.push(null)
  const rowOffsets = getCompactRowOffsets(height, header.height)
  const rows = windows.map((window, index) => {
    const rowY = y + rowOffsets[index]
    const used = percentage(window)
    return `
      <text x="${x + 7}" y="${rowY + 8}" class="compact-label" data-max-width="23">${escapeXml(window?.label || '--')}</text>
      ${bar(x + 34, rowY, width - 84, 10, used)}
      <text x="${x + width - 7}" y="${rowY + 8}" text-anchor="end" class="compact-value">${used === null ? '--%' : `${used}%`}</text>`
  })
  const reset = `${windows[0]?.label || '--'} ${resetLabel(windows[0], timeZone, labels, true)} | ${windows[1]?.label || '--'} ${resetLabel(windows[1], timeZone, labels, true)}`
  const detail =
    account.availability.level === 'ok' ? reset : detailFor(account, timeZone, labels)
  return `${rows.join('')}<text x="${x + 7}" y="${y + height - 7}" class="compact-detail" data-max-width="${width - 14}">${escapeXml(detail)}</text>`
}

function renderDense(account, x, y, width, height, timeZone, header, labels) {
  const windows = account.quota.windows.slice(0, 2)
  while (windows.length < 2) windows.push(null)
  const startY = y + header.height + 7
  const barWidth = Math.max(25, width - 68)
  const rows = windows
    .map((window, index) => {
      const rowY = startY + index * 18
      const used = percentage(window)
      return `
        <text x="${x + 5}" y="${rowY + 7}" class="dense-label" data-max-width="23">${escapeXml(window?.label || '--')}</text>
        ${bar(x + 29, rowY, barWidth, 8, used)}
        <text x="${x + width - 5}" y="${rowY + 7}" text-anchor="end" class="dense-value">${used === null ? '--' : `${used}%`}</text>`
    })
    .join('')
  const detail =
    account.availability.level === 'ok'
      ? ''
      : detailFor(account, timeZone, labels, { compact: true })
  return `${rows}${detail ? `<text x="${x + 5}" y="${y + height - 4}" class="dense-detail" data-max-width="${width - 10}">${escapeXml(detail)}</text>` : ''}`
}

function renderMicro(account, x, y, width, height, timeZone, header, labels, tiny = false) {
  const windows = account.quota.windows.slice(0, 2)
  while (windows.length < 2) windows.push(null)
  const first = percentage(windows[0])
  const second = percentage(windows[1])
  const lineY = y + header.height + (tiny ? 10 : 12)
  const firstLabel = escapeXml(windows[0]?.label || '--')
  const secondLabel = escapeXml(windows[1]?.label || '--')
  const metric = `${firstLabel} ${first === null ? '--' : `${first}%`}  ${secondLabel} ${second === null ? '--' : `${second}%`}`
  if (tiny) {
    return `<text x="${x + 4}" y="${lineY}" class="tiny-metric" data-max-width="${width - 8}">${metric}</text>`
  }
  const available = width - 12
  const gap = 4
  const each = Math.floor((available - gap) / 2)
  const secondWidth = available - gap - each
  const detail =
    account.availability.level === 'ok'
      ? ''
      : detailFor(account, timeZone, labels, { compact: true })
  return `
    <text x="${x + 5}" y="${lineY}" class="micro-metric" data-max-width="${width - 10}">${metric}</text>
    ${bar(x + 5, lineY + 5, each, 5, first)}
    ${bar(x + 5 + each + gap, lineY + 5, secondWidth, 5, second)}
    ${detail ? `<text x="${x + 5}" y="${y + height - 3}" class="micro-detail" data-max-width="${width - 10}">${escapeXml(detail)}</text>` : ''}`
}

function accountCard(account, x, y, width, height, mode, timeZone, labels) {
  const header = cardHeader(account, x, y, width, mode, labels)
  const borderClass = [
    'card',
    account.availability.state !== 'healthy' ? 'card-unavailable' : '',
    account.availability.state === 'rate_limited' ? 'card-rate-limited' : '',
    account.availability.level === 'error' ? 'card-error' : '',
    account.availability.level === 'disabled' ? 'card-disabled' : ''
  ]
    .filter(Boolean)
    .join(' ')
  let body = ''
  if (mode === 'hero') body = renderHero(account, x, y, width, height, timeZone, header, labels)
  if (mode === 'full') body = renderFull(account, x, y, width, height, timeZone, header, labels)
  if (mode === 'compact') body = renderCompact(account, x, y, width, height, timeZone, header, labels)
  if (mode === 'dense') body = renderDense(account, x, y, width, height, timeZone, header, labels)
  if (mode === 'micro') body = renderMicro(account, x, y, width, height, timeZone, header, labels)
  if (mode === 'tiny') body = renderMicro(account, x, y, width, height, timeZone, header, labels, true)

  const clipId = `card-${Math.round(x * 10)}-${Math.round(y * 10)}`
  return `<g>
    <defs><clipPath id="${clipId}"><rect x="${x}" y="${y}" width="${width}" height="${height}"/></clipPath></defs>
    <rect x="${x}" y="${y}" width="${width}" height="${height}" class="${borderClass}"/>
    <g clip-path="url(#${clipId})">${header.svg}${body}</g>
  </g>`
}

function emptyState(labels) {
  const centerY = CONTENT.y + CONTENT.height / 2
  return `<g>
    <rect x="${CONTENT.x}" y="${CONTENT.y}" width="${CONTENT.width}" height="${CONTENT.height}" class="card"/>
    <text x="200" y="${centerY - 16}" text-anchor="middle" class="empty-title" data-max-width="360">${escapeXml(labels.emptyTitle)}</text>
    <text x="200" y="${centerY + 7}" text-anchor="middle" class="empty-detail" data-max-width="360">${escapeXml(labels.emptyDetail)}</text>
  </g>`
}

function renderSvg({ accounts, timeZone, sourceErrors, labels }) {
  const counts = statusCounts(accounts)
  const latest = observedTimestamp(accounts)
  const dataTime = latest ? formatClock(latest, timeZone) : 'NO SNAPSHOT'
  const errorMarker = sourceErrors.length ? ` | ${labels.summary.source} ${sourceErrors.length}` : ''
  const grid = getGrid(accounts.length)
  const columns = integerTracks(CONTENT.x, CONTENT.width, CONTENT.gap, grid.columns)
  const rows = integerTracks(CONTENT.y, CONTENT.height, CONTENT.gap, grid.rows)
  const cards =
    accounts.length === 0
      ? emptyState(labels)
      : accounts
          .map((account, index) => {
            const column = index % grid.columns
            const row = Math.floor(index / grid.columns)
            const columnTrack = columns[column]
            const rowTrack = rows[row]
            return accountCard(
              account,
              columnTrack.start,
              rowTrack.start,
              columnTrack.size,
              rowTrack.size,
              grid.mode,
              timeZone,
              labels
            )
          })
          .join('')

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" shape-rendering="crispEdges">
  <defs>
    <style>
      text { fill: #000; }
      .header { fill: #000; }
      .header-title { fill: #fff; font-size: 12px; font-weight: 800; letter-spacing: 1px; }
      .header-meta { fill: #fff; font-size: 8px; font-weight: 700; }
      .summary { font-size: 8px; font-weight: 700; letter-spacing: .2px; }
      .card { fill: #fff; stroke: #000; stroke-width: 1; }
      .card-unavailable { stroke-dasharray: 4 2; stroke-width: 2; }
      .card-rate-limited { stroke-width: 1; }
      .card-error { stroke-width: 3; }
      .card-disabled { stroke-dasharray: 3 2; }
      .platform { fill: #000; }
      .platform-text { fill: #fff; font-weight: 800; }
      .platform-icon, .platform-icon-more { fill: #fff; }
      .account-name { font-weight: 800; }
      .status { fill: #fff; stroke: #000; stroke-width: 1; }
      .status-inverse { fill: #000; }
      .status-text { font-weight: 800; }
      .status-text-inverse { fill: #fff; }
      .bar-frame { fill: #fff; stroke: #000; stroke-width: 1; }
      .bar-fill { fill: #000; }
      .hatch { stroke: #000; stroke-width: 1; fill: none; }
      .hairline { stroke: #000; stroke-width: 1; }
      .hero-label { font-size: 12px; font-weight: 800; }
      .hero-value { font-size: 10px; font-weight: 800; }
      .hero-reset { font-size: 8px; font-weight: 700; }
      .hero-remaining { font-size: 8px; font-weight: 700; }
      .hero-detail { font-size: 10px; font-weight: 700; }
      .full-label { font-size: 8px; font-weight: 800; }
      .full-value { font-size: 10px; font-weight: 800; }
      .full-reset { font-size: 8px; font-weight: 700; }
      .full-detail { font-size: 8px; font-weight: 600; }
      .compact-label { font-size: 8px; font-weight: 800; }
      .compact-value { font-size: 8px; font-weight: 800; }
      .compact-detail { font-size: 8px; font-weight: 700; }
      .dense-label, .dense-value { font-size: 8px; font-weight: 800; }
      .dense-detail { font-size: 8px; font-weight: 700; }
      .micro-metric { font-size: 8px; font-weight: 800; }
      .micro-detail { font-size: 8px; font-weight: 700; }
      .tiny-metric { font-size: 8px; font-weight: 800; }
      .empty-title { font-size: 12px; font-weight: 800; }
      .empty-detail { font-size: 8px; font-weight: 700; }
    </style>
  </defs>
  <rect width="400" height="300" fill="#fff"/>
  <rect width="400" height="37" class="header"/>
  <text x="10" y="23" class="header-title" data-max-width="240">${escapeXml(labels.title)}</text>
  <text x="390" y="14" text-anchor="end" class="header-meta" data-max-width="130">${escapeXml(labels.accountCount(counts.total))}</text>
  <text x="390" y="27" text-anchor="end" class="header-meta" data-max-width="150">${escapeXml(labels.data)} ${escapeXml(dataTime)}</text>
  ${cards}
  <text x="8" y="293" class="summary" data-max-width="384">${counts.ok} ${labels.summary.ok} | ${counts.warning} ${labels.summary.warning} | ${counts.error} ${labels.summary.error} | ${counts.disabled} ${labels.summary.disabled} | ${counts.stale} ${labels.summary.stale} | ${counts.missing} ${labels.summary.missing}${escapeXml(errorMarker)}</text>
</svg>`
}

async function cleanOldRenders(outputDir) {
  const entries = await fs.readdir(outputDir).catch(() => [])
  await Promise.all(
    entries
      .filter((name) => /^crs-dashboard-page-\d+\.png$/.test(name))
      .map((name) => fs.unlink(path.join(outputDir, name)))
  )
}

export async function renderDashboard({ accounts, config, outputDir, sourceErrors = [] }) {
  if (config.display.width !== WIDTH || config.display.height !== HEIGHT) {
    throw new Error(`This renderer is fixed at ${WIDTH}x${HEIGHT}`)
  }
  if (accounts.length > MAX_ACCOUNTS) {
    throw new Error(
      `${accounts.length} accounts exceed the single-page ${MAX_ACCOUNTS}-account limit. ` +
        'Run setup and select the accounts that should appear on the display.'
    )
  }

  const sorted = stableSort(
    accounts,
    config.platforms.enabled,
    config.accounts?.include || []
  )
  await fs.mkdir(outputDir, { recursive: true })
  await cleanOldRenders(outputDir)
  const svg = renderSvg({
    accounts: sorted,
    timeZone: config.locale.timeZone,
    sourceErrors,
    labels: getLabels(config.locale.language)
  })
  const filePath = path.join(outputDir, 'crs-dashboard-page-1.png')
  const pixelSvg = await pixelizeSvg(svg)
  await sharp(Buffer.from(pixelSvg))
    .flatten({ background: '#fff' })
    .greyscale()
    .threshold(128)
    .png({ palette: true, colours: 2, compressionLevel: 9 })
    .toFile(filePath)
  const buffer = await fs.readFile(filePath)
  return [
    {
      index: 0,
      path: filePath,
      hash: crypto.createHash('sha256').update(buffer).digest('hex'),
      accountKeys: sorted.map((account) => account.key)
    }
  ]
}

export { WIDTH, HEIGHT, MAX_ACCOUNTS, getCompactRowOffsets, getGrid }
