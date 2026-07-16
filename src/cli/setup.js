import path from 'node:path'
import {
  checkbox,
  confirm,
  input,
  number,
  password,
  select
} from '@inquirer/prompts'
import { getDefaultConfig } from '../config/defaults.js'
import { ConfigStore } from '../config/store.js'
import { collectSnapshots } from '../core/collector.js'
import { createRuntime, executeCycle } from '../core/runtime.js'
import { createPlatformAdapters } from '../platforms/index.js'
import { MAX_ACCOUNTS } from '../render/dashboard-renderer.js'
import { CrsClient } from '../services/crs-client.js'
import { ZectrixClient } from '../services/zectrix-client.js'
import { getRelayCredentialScope, normalizeBaseUrl } from '../utils/url.js'

function isValidBaseUrl(value) {
  try {
    const url = new URL(value)
    if (url.username || url.password) return '服务地址中不能包含用户名或密码'
    if (url.search || url.hash) return '服务地址中不能包含查询参数或片段'
    return ['http:', 'https:'].includes(url.protocol) || '请输入有效的 HTTP(S) URL'
  } catch {
    return '请输入有效的 HTTP(S) URL'
  }
}

function integerBetween(min, max) {
  return (value) =>
    Number.isInteger(Number(value)) && Number(value) >= min && Number(value) <= max
      ? true
      : `请输入 ${min} 到 ${max} 之间的整数`
}

function accountChoice(snapshot) {
  const freshness = {
    missing: '无快照',
    stale: '快照过期',
    fresh: '快照正常',
    unknown: '时间未知'
  }[snapshot.quota.freshness]
  return {
    name: `[${snapshot.platformLabel}] ${snapshot.identity.name} - ${snapshot.availability.label}, ${freshness}`,
    value: snapshot.key,
    checked: true
  }
}

export async function runSetup({ configDir } = {}) {
  const store = new ConfigStore(configDir)
  const hasExisting = await store.exists()
  const existing = hasExisting ? await store.load({ includeEnvironment: false }) : null
  const config = existing?.config || getDefaultConfig(store.configDir)
  const secrets = { ...(existing?.secrets || {}) }

  process.stdout.write('\nCRS 墨水屏仪表盘配置向导\n')
  process.stdout.write('渲染分辨率固定为 400x300，输出严格的纯黑白 PNG。\n\n')

  const previousRelayScope = hasExisting ? getRelayCredentialScope(config.relay) : null
  config.relay.baseUrl = normalizeBaseUrl(await input({
    message: 'CRS 服务地址',
    default: config.relay.baseUrl,
    validate: isValidBaseUrl
  }))
  const relayUrl = new URL(config.relay.baseUrl)
  const isLoopback = ['localhost', '127.0.0.1', '::1'].includes(relayUrl.hostname)
  if (relayUrl.protocol === 'http:' && !isLoopback) {
    const allowInsecure = await confirm({
      message: '该地址使用未加密 HTTP，管理员密码可能被窃听。是否仍要继续？',
      default: false
    })
    if (!allowInsecure) throw new Error('已取消使用不安全的 CRS 地址')
  }
  config.relay.username = (await input({
    message: 'CRS 管理员用户名',
    default: config.relay.username || 'admin',
    validate: (value) => value.trim().length > 0 || '请输入管理员用户名'
  })).trim()
  if (previousRelayScope && getRelayCredentialScope(config.relay) !== previousRelayScope) {
    delete secrets.relayToken
    delete secrets.relayPassword
    delete secrets.relayCredentialScope
    process.stdout.write('检测到 CRS 服务路径或管理员用户名已变更，已丢弃旧会话和密码。\n')
  }

  const authMode = await select({
    message: 'CRS 登录方式',
    choices: [
      { name: '使用用户名和密码重新登录', value: 'password' },
      ...(secrets.relayToken
        ? [{ name: '继续使用已保存的管理员会话', value: 'session' }]
        : [])
    ],
    default: secrets.relayToken ? 'session' : 'password'
  })

  let enteredPassword = null
  if (authMode === 'password') {
    enteredPassword = await password({
      message: 'CRS 管理员密码',
      mask: '*',
      validate: (value) => value.length > 0 || '请输入管理员密码'
    })
    secrets.relayPassword = enteredPassword
    config.relay.storePassword = await confirm({
      message: '是否将密码保存到权限为 0600 的本地密钥文件，以便无人值守时自动重新登录？',
      default: config.relay.storePassword !== false
    })
    if (!config.relay.storePassword) delete secrets.relayPassword
  }

  const loginSecrets = {
    ...secrets,
    relayPassword: enteredPassword || secrets.relayPassword
  }
  const crsClient = new CrsClient({ config, secrets: loginSecrets })
  if (authMode === 'password') {
    process.stdout.write('正在登录 CRS...\n')
    await crsClient.login(config.relay.username, enteredPassword)
    secrets.relayToken = crsClient.secrets.relayToken
  }

  config.platforms.enabled = await checkbox({
    message: '选择需要显示的平台',
    choices: [
      {
        name: 'Codex / OpenAI 被动额度快照',
        value: 'codex',
        checked: config.platforms.enabled.includes('codex')
      },
      {
        name: 'Claude OAuth 使用量快照（可选适配器）',
        value: 'claude',
        checked: config.platforms.enabled.includes('claude')
      }
    ],
    validate: (values) => values.length > 0 || '请至少选择一个平台'
  })
  if (config.platforms.enabled.includes('claude')) {
    config.platforms.claudeRefreshPolicy = await select({
      message: 'Claude 快照读取策略',
      choices: [
        {
          name: '只读取 CRS 已保存的缓存快照（推荐，不触发上游查询）',
          value: 'cache-only'
        },
        {
          name: '调用 CRS usage 接口，允许 CRS 按其缓存策略刷新',
          value: 'refresh-if-stale'
        }
      ],
      default: config.platforms.claudeRefreshPolicy || 'cache-only'
    })
  }

  config.display.pageId = await select({
    message: '选择仪表盘使用的设备持久页面',
    choices: [1, 2, 3, 4, 5].map((pageId) => ({
      name: `页面 ${pageId}`,
      value: pageId
    })),
    default: Number(config.display.pageId) || 1
  })

  config.polling.intervalMinutes = await number({
    message: '定时查询间隔（分钟）',
    default: config.polling.intervalMinutes,
    validate: integerBetween(1, 1440)
  })
  config.polling.staleAfterMinutes = await number({
    message: '快照超过多少分钟后标记为过期？',
    default: config.polling.staleAfterMinutes,
    validate: integerBetween(1, 10080)
  })
  config.locale.language = await select({
    message: '墨水屏界面语言',
    choices: [
      { name: '简体中文', value: 'zh-CN' },
      { name: 'English', value: 'en' }
    ],
    default: config.locale.language || 'zh-CN'
  })
  config.locale.timeZone = await input({
    message: '墨水屏显示时区',
    default: config.locale.timeZone,
    validate: (value) => {
      try {
        new Intl.DateTimeFormat('en', { timeZone: value }).format()
        return true
      } catch {
        return '请输入有效的 IANA 时区，例如 Asia/Taipei'
      }
    }
  })

  const adapters = createPlatformAdapters(config.platforms.enabled, crsClient, {
    staleAfterMinutes: config.polling.staleAfterMinutes,
    claudeRefreshPolicy: config.platforms.claudeRefreshPolicy
  })
  process.stdout.write('正在发现 CRS 账户...\n')
  const collection = await collectSnapshots(adapters)
  if (collection.sourceErrors.length > 0) {
    throw new Error(
      `平台发现未完整完成，配置不会被保存：${collection.sourceErrors
        .map((error) => `${error.platform}: ${error.message}`)
        .join('; ')}`
    )
  }
  if (collection.accounts.length > 0) {
    const priorSelection = new Set(config.accounts.include || [])
    const choices = collection.accounts.map((snapshot) => ({
      ...accountChoice(snapshot),
      checked: priorSelection.size === 0 || priorSelection.has(snapshot.key)
    }))
    config.accounts.include = await checkbox({
      message: `选择要显示在单页中的账户（最多 ${MAX_ACCOUNTS} 个）`,
      choices,
      pageSize: 12,
      validate: (values) => {
        if (values.length === 0) return '请至少选择一个账户'
        if (values.length > MAX_ACCOUNTS) return `最多只能选择 ${MAX_ACCOUNTS} 个账户`
        return true
      }
    })
    config.accounts.mode = 'selected'
  } else {
    throw new Error('已启用的平台没有返回任何账户，配置不会被保存')
  }

  const enteredApiKey = await password({
    message: secrets.deviceApiKey
      ? 'Zectrix API 密钥（留空以继续使用已保存的密钥）'
      : 'Zectrix API 密钥',
    mask: '*',
    validate: (value) => {
      if (value.length > 0 || secrets.deviceApiKey) return true
      return '请输入 API 密钥'
    }
  })
  if (enteredApiKey) secrets.deviceApiKey = enteredApiKey

  const zectrixClient = new ZectrixClient({ config, apiKey: secrets.deviceApiKey })
  let devices = []
  try {
    process.stdout.write('正在查询 Zectrix 设备...\n')
    devices = await zectrixClient.listDevices()
  } catch (error) {
    process.stderr.write(`设备发现失败：${error.message}\n`)
    const continueManually = await confirm({
      message: '是否改为手动输入设备 ID 并继续？',
      default: false
    })
    if (!continueManually) throw error
  }

  if (devices.length > 0) {
    const preferred = devices.find((device) => device.deviceId === config.device.deviceId)
    const deviceId = await select({
      message: '选择 Zectrix 目标设备',
      choices: devices.map((device) => ({
        name: `${device.alias || '未命名设备'} (${device.deviceId}) [${device.board || '未知硬件'}]`,
        value: device.deviceId
      })),
      default: preferred?.deviceId || devices[0].deviceId
    })
    const selected = devices.find((device) => device.deviceId === deviceId)
    config.device.deviceId = deviceId
    config.device.alias = selected?.alias || ''
    config.device.board = selected?.board || ''
  } else {
    config.device.deviceId = await input({
      message: 'Zectrix 设备 ID（MAC 地址）',
      default: config.device.deviceId || undefined,
      validate: (value) => value.trim().length > 0 || '请输入设备 ID'
    })
  }

  config.device.dither = await confirm({
    message: '是否启用云端抖动？对于已二值化图片，建议关闭',
    default: false
  })
  config.output.directory = path.resolve(config.output.directory || path.join(store.configDir, 'output'))

  await store.save(config, secrets)
  process.stdout.write(`配置已保存到 ${store.configPath}\n`)
  process.stdout.write(`密钥已按 0600 权限保存到 ${store.secretsPath}\n`)

  const runtime = await createRuntime({ configDir: store.configDir })
  let preview = await executeCycle(runtime, { push: false })
  for (const page of preview.pages) process.stdout.write(`预览图片：${page.path}\n`)

  const pushNow = await confirm({
    message: `是否将预览推送到 ${config.device.alias || config.device.deviceId} 的页面 ${config.display.pageId}？`,
    default: false
  })
  if (pushNow) {
    preview = await executeCycle(runtime, { push: true, force: true })
    process.stdout.write('预览图片推送成功。\n')
  }

  return { config, accounts: preview.accounts, pages: preview.pages }
}
