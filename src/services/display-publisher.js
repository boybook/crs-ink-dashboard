import fs from 'node:fs/promises'
import path from 'node:path'

async function readManifest(filePath) {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

async function writeManifest(filePath, manifest) {
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  const tempPath = `${filePath}.${process.pid}.tmp`
  await fs.writeFile(tempPath, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 })
  await fs.rename(tempPath, filePath)
}

export class DisplayPublisher {
  constructor({ client, config, manifestPath, logger }) {
    this.client = client
    this.config = config
    this.manifestPath = manifestPath
    this.logger = logger
  }

  async publish(pages, { force = false } = {}) {
    const { deviceId, dither } = this.config.device
    const configuredPageId = String(this.config.display.pageId)
    if (
      !Number.isInteger(Number(configuredPageId)) ||
      Number(configuredPageId) < 1 ||
      Number(configuredPageId) > 5
    ) {
      throw new Error('Display pageId must be between 1 and 5')
    }
    if (pages.length !== 1) throw new Error('The 400x300 dashboard must render exactly one page')

    const previous = (await readManifest(this.manifestPath)) || {
      version: 1,
      deviceId,
      pages: {}
    }
    const manifest =
      previous.deviceId === deviceId
        ? previous
        : { version: 1, deviceId, pages: {}, updatedAt: null }
    const activePageIds = new Set()
    const results = []

    for (const page of pages) {
      const pageId = configuredPageId
      activePageIds.add(pageId)
      const prior = manifest.pages[pageId]
      if (!force && prior?.hash === page.hash) {
        this.logger.info(`页面 ${pageId} 内容未变化，跳过设备刷新`)
        results.push({ pageId, status: 'unchanged', hash: page.hash })
        continue
      }

      this.logger.info(`正在将 ${path.basename(page.path)} 推送到设备页面 ${pageId}`)
      const response = await this.client.pushImage(page.path, { deviceId, pageId, dither })
      for (const warning of response?.warnings || []) {
        this.logger.warn?.(`Zectrix 已返回成功，但${warning}；本次仍按推送成功处理`)
      }
      manifest.pages[pageId] = {
        hash: page.hash,
        accountKeys: page.accountKeys,
        pushedAt: new Date().toISOString()
      }
      manifest.updatedAt = new Date().toISOString()
      await writeManifest(this.manifestPath, manifest)
      this.logger.info(`设备页面 ${pageId} 推送成功`)
      results.push({ pageId, status: 'pushed', hash: page.hash, response })
    }

    for (const pageId of Object.keys(manifest.pages)) {
      if (!activePageIds.has(pageId)) {
        this.logger.info(`正在删除本仪表盘不再使用的设备页面 ${pageId}`)
        await this.client.deletePages({ deviceId, pageId })
        delete manifest.pages[pageId]
        manifest.updatedAt = new Date().toISOString()
        await writeManifest(this.manifestPath, manifest)
        results.push({ pageId, status: 'deleted' })
      }
    }

    return results
  }
}
