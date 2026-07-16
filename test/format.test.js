import assert from 'node:assert/strict'
import test from 'node:test'
import { formatAbsoluteMinute } from '../src/utils/format.js'
import { getLabels } from '../src/render/i18n.js'

test('absolute recovery timestamps use the configured display time zone', () => {
  assert.equal(
    formatAbsoluteMinute('2026-07-12T11:30:00.000Z', 'Asia/Taipei'),
    '07/12 19:30'
  )
  assert.equal(formatAbsoluteMinute(1783855800, 'Asia/Taipei'), '07/12 19:30')
  assert.equal(formatAbsoluteMinute('not-a-date', 'Asia/Taipei'), null)
})

test('rate-limit labels include relative and absolute recovery times', () => {
  const account = { availability: { rateLimit: { minutesRemaining: 37 } } }
  const context = { recoveryAt: '07/12 19:30' }

  assert.equal(
    getLabels('zh-CN').health.rate_limited(account, context),
    '限流 37分钟 | 恢复 07/12 19:30'
  )
  assert.equal(
    getLabels('zh-CN').health.rate_limited(account, { ...context, compact: true }),
    '37分@07/12 19:30'
  )
  assert.equal(
    getLabels('en').health.rate_limited(account, context),
    'LIMIT 37m | RESET 07/12 19:30'
  )
  assert.equal(
    getLabels('en').health.rate_limited(account, { ...context, compact: true }),
    '37m@07/12 19:30'
  )
})
