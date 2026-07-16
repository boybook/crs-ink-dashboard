import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

function processIsRunning(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

function parseOwner(value) {
  try {
    const owner = JSON.parse(value)
    return { pid: Number(owner.pid), token: owner.token || null }
  } catch {
    return { pid: Number(value.trim()), token: null }
  }
}

async function acquirePidLock(lockPath, busyMessage) {
  await fs.mkdir(path.dirname(lockPath), { recursive: true, mode: 0o700 })

  for (;;) {
    const token = crypto.randomUUID()
    try {
      const handle = await fs.open(lockPath, 'wx', 0o600)
      await handle.writeFile(`${JSON.stringify({ pid: process.pid, token })}\n`)
      await handle.close()
      return token
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }

    const rawOwner = await fs.readFile(lockPath, 'utf8').catch(() => '')
    const owner = parseOwner(rawOwner)
    if (processIsRunning(owner.pid)) {
      throw new Error(`${busyMessage}，PID 为 ${owner.pid}`)
    }
    await fs.unlink(lockPath).catch((error) => {
      if (error.code !== 'ENOENT') throw error
    })
  }
}

async function releasePidLock(lockPath, token) {
  const rawOwner = await fs.readFile(lockPath, 'utf8').catch(() => '')
  if (parseOwner(rawOwner).token !== token) return
  await fs.unlink(lockPath).catch((error) => {
    if (error.code !== 'ENOENT') throw error
  })
}

export async function withPidLock(lockPath, callback, { busyMessage = '任务已在运行' } = {}) {
  const token = await acquirePidLock(lockPath, busyMessage)
  try {
    return await callback()
  } finally {
    await releasePidLock(lockPath, token)
  }
}

export function withCycleLock(configDir, callback) {
  return withPidLock(path.join(configDir, 'cycle.lock'), callback, {
    busyMessage: '已有另一个查询、渲染或推送任务正在运行'
  })
}
