import path from 'node:path'
import { executeConfiguredCycle } from './runtime.js'
import { withPidLock } from './process-lock.js'

function waitForDelay(milliseconds, state) {
  return new Promise((resolve) => {
    if (state.stopping) return resolve()
    state.resolveWait = resolve
    state.timer = setTimeout(resolve, milliseconds)
  })
}

export async function runScheduler(runtime, { force = false } = {}) {
  const lockPath = path.join(runtime.store.configDir, 'scheduler.lock')
  return withPidLock(
    lockPath,
    async () => {
      const state = { stopping: false, timer: null, resolveWait: null }
      const stop = () => {
        state.stopping = true
        if (state.timer) clearTimeout(state.timer)
        if (state.resolveWait) state.resolveWait()
      }
      process.once('SIGINT', stop)
      process.once('SIGTERM', stop)

      let normalDelay = runtime.config.polling.intervalMinutes * 60 * 1000
      let consecutiveFailures = 0
      runtime.logger.info(
        `定时任务已启动，查询间隔为 ${runtime.config.polling.intervalMinutes} 分钟`
      )

      try {
        while (!state.stopping) {
          try {
            const cycle = await executeConfiguredCycle(
              { configDir: runtime.store.configDir, logger: runtime.logger },
              { push: true, force }
            )
            normalDelay = cycle.runtime.config.polling.intervalMinutes * 60 * 1000
            consecutiveFailures = 0
          } catch (error) {
            consecutiveFailures += 1
            runtime.logger.error(error.message || String(error))
            runtime.logger.debug?.(error.stack || String(error))
          }

          if (state.stopping) break
          const retryDelay = Math.min(normalDelay, 60_000 * 2 ** Math.min(consecutiveFailures - 1, 5))
          const delay = consecutiveFailures === 0 ? normalDelay : retryDelay
          const jitteredDelay = Math.round(delay * (0.95 + Math.random() * 0.1))
          runtime.logger.info(`${Math.round(jitteredDelay / 1000)} 秒后进行下一次刷新`)
          await waitForDelay(jitteredDelay, state)
        }
      } finally {
        process.removeListener('SIGINT', stop)
        process.removeListener('SIGTERM', stop)
        runtime.logger.info('定时任务已停止')
      }
    },
    { busyMessage: '已有另一个定时任务正在运行' }
  )
}
