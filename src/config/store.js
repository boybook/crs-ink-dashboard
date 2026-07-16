import fs from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { getConfigDir, getDefaultConfig } from './defaults.js'
import { validateConfig } from './validate.js'
import { getRelayCredentialScope } from '../utils/url.js'

async function readJson(filePath, fallback = null) {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') {
      return fallback
    }
    throw new Error(`Cannot read ${filePath}: ${error.message}`, { cause: error })
  }
}

async function writeJsonAtomic(filePath, value, mode) {
  await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 })
  const tempPath = `${filePath}.${process.pid}.${crypto.randomUUID()}.tmp`
  await fs.writeFile(tempPath, `${JSON.stringify(value, null, 2)}\n`, { mode })
  await fs.rename(tempPath, filePath)
  await fs.chmod(filePath, mode)
}

function mergeConfig(defaults, stored) {
  const display = {
    ...defaults.display,
    ...stored?.display,
    width: defaults.display.width,
    height: defaults.display.height,
    pageId: stored?.display?.pageId ?? stored?.display?.pageIds?.[0] ?? defaults.display.pageId
  }
  delete display.pageIds
  delete display.accountsPerPage
  delete display.maxPages
  delete display.pageStart

  const storedAccounts = stored?.accounts
  const accounts = storedAccounts
    ? {
        ...defaults.accounts,
        ...storedAccounts,
        mode:
          storedAccounts.mode === undefined
            ? Array.isArray(storedAccounts.include) && storedAccounts.include.length > 0
              ? 'selected'
              : 'all'
            : storedAccounts.mode
      }
    : defaults.accounts

  return {
    ...defaults,
    ...stored,
    relay: { ...defaults.relay, ...stored?.relay },
    platforms: { ...defaults.platforms, ...stored?.platforms },
    accounts,
    polling: { ...defaults.polling, ...stored?.polling },
    display,
    device: { ...defaults.device, ...stored?.device },
    output: { ...defaults.output, ...stored?.output },
    locale: { ...defaults.locale, ...stored?.locale }
  }
}

export class ConfigStore {
  constructor(configDir = getConfigDir()) {
    this.configDir = path.resolve(configDir)
    this.configPath = path.join(this.configDir, 'config.json')
    this.secretsPath = path.join(this.configDir, 'secrets.json')
  }

  async exists() {
    try {
      await fs.access(this.configPath)
      return true
    } catch {
      return false
    }
  }

  async load({ includeEnvironment = true } = {}) {
    const stored = await readJson(this.configPath)
    if (!stored) {
      throw new Error(`Configuration not found at ${this.configPath}. Run \"crs-ink setup\" first.`)
    }

    const config = validateConfig(mergeConfig(getDefaultConfig(this.configDir), stored))
    const savedSecrets = { ...((await readJson(this.secretsPath, {})) || {}) }
    const expectedRelayScope = getRelayCredentialScope(config.relay)
    if (
      savedSecrets.relayCredentialScope &&
      savedSecrets.relayCredentialScope !== expectedRelayScope
    ) {
      delete savedSecrets.relayToken
      delete savedSecrets.relayPassword
    }
    const secrets = includeEnvironment
      ? {
          ...savedSecrets,
          relayToken: process.env.CRS_ADMIN_TOKEN || savedSecrets.relayToken,
          relayPassword: process.env.CRS_ADMIN_PASSWORD || savedSecrets.relayPassword,
          deviceApiKey: process.env.ZECTRIX_API_KEY || savedSecrets.deviceApiKey
        }
      : savedSecrets

    return { config, secrets }
  }

  async save(config, secrets) {
    const normalized = validateConfig(mergeConfig(getDefaultConfig(this.configDir), config))
    const scopedSecrets = {
      ...secrets,
      relayCredentialScope: getRelayCredentialScope(normalized.relay)
    }
    await writeJsonAtomic(this.configPath, normalized, 0o600)
    await writeJsonAtomic(this.secretsPath, scopedSecrets, 0o600)
    return { configPath: this.configPath, secretsPath: this.secretsPath }
  }

  async updateSecrets(updates) {
    const current = (await readJson(this.secretsPath, {})) || {}
    const next = { ...current, ...updates }
    for (const [key, value] of Object.entries(next)) {
      if (value === undefined || value === null || value === '') {
        delete next[key]
      }
    }
    await writeJsonAtomic(this.secretsPath, next, 0o600)
    return next
  }

  describe() {
    return {
      directory: this.configDir,
      config: this.configPath,
      secrets: this.secretsPath
    }
  }
}
