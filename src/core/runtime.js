import path from 'node:path'
import { ConfigStore } from '../config/store.js'
import { collectSnapshots, filterSnapshots } from './collector.js'
import { createPlatformAdapters } from '../platforms/index.js'
import { renderDashboard } from '../render/dashboard-renderer.js'
import { CrsClient } from '../services/crs-client.js'
import { DisplayPublisher } from '../services/display-publisher.js'
import { ZectrixClient } from '../services/zectrix-client.js'
import { logger as defaultLogger } from '../utils/logger.js'
import { getRelayCredentialScope } from '../utils/url.js'
import { withCycleLock } from './process-lock.js'

export async function createRuntime({ configDir, logger = defaultLogger } = {}) {
  const store = new ConfigStore(configDir)
  const { config, secrets } = await store.load()
  const crsClient = new CrsClient({
    config,
    secrets,
    onToken: async (token) =>
      store.updateSecrets({
        relayToken: token,
        relayCredentialScope: getRelayCredentialScope(config.relay)
      })
  })
  const adapters = createPlatformAdapters(config.platforms.enabled, crsClient, {
    staleAfterMinutes: config.polling.staleAfterMinutes,
    claudeRefreshPolicy: config.platforms.claudeRefreshPolicy,
    selectedAccountKeys: config.accounts.mode === 'selected' ? config.accounts.include : null
  })
  const zectrixClient = new ZectrixClient({
    config,
    apiKey: secrets.deviceApiKey
  })
  const publisher = new DisplayPublisher({
    client: zectrixClient,
    config,
    manifestPath: path.join(store.configDir, 'push-manifest.json'),
    logger
  })

  return { store, config, secrets, crsClient, adapters, zectrixClient, publisher, logger }
}

export async function fetchAndRender(runtime, { outputDir } = {}) {
  const collection = await collectSnapshots(runtime.adapters)
  const accounts = filterSnapshots(collection.accounts, runtime.config.accounts)
  const availableKeys = new Set(collection.accounts.map((account) => account.key))
  const missingSelected =
    runtime.config.accounts.mode === 'selected'
      ? (runtime.config.accounts.include || []).filter((key) => !availableKeys.has(key))
      : []
  const targetDir = outputDir ? path.resolve(outputDir) : runtime.config.output.directory
  const pages = await renderDashboard({
    accounts,
    config: runtime.config,
    outputDir: targetDir,
    sourceErrors: collection.sourceErrors
  })
  return { ...collection, accounts, missingSelected, pages, outputDir: targetDir }
}

async function executeCycleUnlocked(runtime, { outputDir, push = true, force = false } = {}) {
  runtime.logger.info('正在查询 CRS 账户快照')
  const result = await fetchAndRender(runtime, { outputDir })
  runtime.logger.info(
    `已将 ${result.accounts.length} 个账户渲染为单张图片：${result.outputDir}`
  )
  if (result.sourceErrors.length > 0) {
    for (const error of result.sourceErrors) {
      runtime.logger.warn(`${error.platform} 适配器失败：${error.message}`)
    }
  }
  if (push) {
    const requiredPlatforms =
      runtime.config.accounts.mode === 'all'
        ? new Set(runtime.config.platforms.enabled)
        : new Set(runtime.config.accounts.include.map((key) => key.split(':', 1)[0]))
    const blockingSourceErrors = result.sourceErrors.filter((error) =>
      requiredPlatforms.has(error.platform)
    )
    if (blockingSourceErrors.length > 0) {
      throw new Error('部分平台查询失败，为避免覆盖完整画面，本轮不推送设备')
    }
    if (result.missingSelected.length > 0) {
      throw new Error(
        `以下已选择账户未出现在 CRS 响应中，本轮不推送设备：${result.missingSelected.join(', ')}`
      )
    }
    result.publishResults = await runtime.publisher.publish(result.pages, { force })
  }
  return result
}

export async function executeCycle(runtime, options = {}) {
  if (!runtime.store?.configDir) return executeCycleUnlocked(runtime, options)
  return withCycleLock(runtime.store.configDir, () => executeCycleUnlocked(runtime, options))
}

export async function executeConfiguredCycle({ configDir, logger = defaultLogger } = {}, options = {}) {
  const resolvedConfigDir = new ConfigStore(configDir).configDir
  return withCycleLock(resolvedConfigDir, async () => {
    const runtime = await createRuntime({ configDir: resolvedConfigDir, logger })
    const result = await executeCycleUnlocked(runtime, options)
    return { runtime, result }
  })
}
