import { ClaudeAdapter } from './claude-adapter.js'
import { CodexAdapter } from './codex-adapter.js'

const adapterFactories = {
  codex: (client, options) => new CodexAdapter(client, options),
  claude: (client, options) => new ClaudeAdapter(client, options)
}

export function createPlatformAdapters(enabled, client, options = {}) {
  return enabled.map((id) => {
    const factory = adapterFactories[id]
    if (!factory) throw new Error(`Unsupported platform adapter: ${id}`)
    return factory(client, options)
  })
}

export function getSupportedPlatforms() {
  return Object.keys(adapterFactories)
}
