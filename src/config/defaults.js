import os from 'node:os'
import path from 'node:path'

export const DISPLAY_WIDTH = 400
export const DISPLAY_HEIGHT = 300

export function getDefaultConfig(configDir) {
  return {
    version: 1,
    relay: {
      baseUrl: 'http://localhost:3000',
      username: 'admin',
      storePassword: true,
      timeoutMs: 15000
    },
    platforms: {
      enabled: ['codex'],
      claudeRefreshPolicy: 'cache-only'
    },
    accounts: {
      mode: 'selected',
      include: []
    },
    polling: {
      intervalMinutes: 15,
      staleAfterMinutes: 30
    },
    display: {
      width: DISPLAY_WIDTH,
      height: DISPLAY_HEIGHT,
      pageId: 1
    },
    device: {
      apiBaseUrl: 'https://cloud.zectrix.com',
      deviceId: '',
      alias: '',
      board: '',
      dither: false,
      timeoutMs: 30000
    },
    output: {
      directory: path.join(configDir, 'output')
    },
    locale: {
      language: 'zh-CN',
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
    }
  }
}

export function getConfigDir() {
  if (process.env.CRS_INK_CONFIG_DIR) {
    return path.resolve(process.env.CRS_INK_CONFIG_DIR)
  }

  return path.join(os.homedir(), '.config', 'crs-ink-dashboard')
}
