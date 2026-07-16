#!/usr/bin/env node

import fs from 'node:fs/promises'
import path from 'node:path'
import { confirm } from '@inquirer/prompts'
import { Command } from 'commander'
import { ConfigStore } from './config/store.js'
import { collectSnapshots, filterSnapshots } from './core/collector.js'
import { createRuntime, executeConfiguredCycle } from './core/runtime.js'
import { runScheduler } from './core/scheduler.js'
import { withCycleLock } from './core/process-lock.js'
import { runSetup } from './cli/setup.js'
import { logger } from './utils/logger.js'

const program = new Command()

function commonOptions(command) {
  return command.option('--config-dir <path>', '指定配置目录')
}

function printAccounts(accounts, details = false) {
  if (accounts.length === 0) {
    process.stdout.write('尚未选择任何账户。\n')
    return
  }

  for (const account of accounts) {
    const windows = account.quota.windows
      .slice(0, 2)
      .map((window) => {
        const used = Number.isFinite(window.usedPercent) ? `${Math.round(window.usedPercent)}%` : '--'
        return `${window.label}:${used}`
      })
      .join('  ')
    const extraWindows = account.quota.windows.length > 2 ? `  +${account.quota.windows.length - 2}窗口` : ''
    process.stdout.write(
      `${account.platformLabel.padEnd(6)} ${account.availability.label.padEnd(7)} ` +
        `${account.identity.name}  ${windows}${extraWindows}  [${account.quota.freshness}]\n`
    )
    if (details && account.availability.detail) {
      process.stdout.write(`       ${account.availability.detail}\n`)
    }
  }
}

async function loadAccounts(runtime) {
  const result = await collectSnapshots(runtime.adapters)
  return {
    ...result,
    accounts: filterSnapshots(result.accounts, runtime.config.accounts)
  }
}

program
  .name('crs-ink')
  .description('将 CRS 账户额度快照渲染并推送到 400x300 纯黑白墨水屏')
  .version('0.1.0')

commonOptions(program.command('setup').description('运行交互式配置向导')).action(
  async (options) => runSetup({ configDir: options.configDir })
)

commonOptions(
  program
    .command('status')
    .description('查询并显示统一账户状态，不渲染也不推送')
    .option('--details', '显示最近可用的异常详情')
    .option('--json', '以 JSON 输出统一快照')
).action(async (options) => {
  const runtime = await createRuntime({ configDir: options.configDir })
  const result = await loadAccounts(runtime)
  if (options.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  } else {
    printAccounts(result.accounts, options.details)
    for (const error of result.sourceErrors) {
      process.stderr.write(`数据源错误（${error.platform}）：${error.message}\n`)
    }
  }
})

commonOptions(
  program
    .command('preview')
    .description('查询 CRS 并渲染一张本地 PNG，不修改设备')
    .option('-o, --output <path>', '指定预览输出目录')
).action(async (options) => {
  const { result } = await executeConfiguredCycle(
    { configDir: options.configDir },
    { push: false, outputDir: options.output }
  )
  result.pages.forEach((page) => process.stdout.write(`${page.path}\n`))
})

commonOptions(
  program
    .command('once')
    .description('执行一次查询、渲染，并在图片变化时推送')
    .option('-o, --output <path>', '指定渲染输出目录')
    .option('--force', '即使图片哈希未变化也强制推送')
    .option('--dry-run', '只渲染图片，不推送')
).action(async (options) => {
  const { result } = await executeConfiguredCycle(
    { configDir: options.configDir },
    {
      push: !options.dryRun,
      outputDir: options.output,
      force: options.force
    }
  )
  result.pages.forEach((page) => process.stdout.write(`${page.path}\n`))
})

commonOptions(
  program
    .command('run')
    .description('运行不会重叠执行的前台定时查询任务')
    .option('--force', '每轮都强制推送图片（不推荐）')
).action(async (options) => {
  const runtime = await createRuntime({ configDir: options.configDir })
  await runScheduler(runtime, { force: options.force })
})

commonOptions(program.command('devices').description('列出当前 API 密钥可访问的设备')).action(
  async (options) => {
    const runtime = await createRuntime({ configDir: options.configDir })
    const devices = await runtime.zectrixClient.listDevices()
    for (const device of devices) {
      const selected = device.deviceId === runtime.config.device.deviceId ? '*' : ' '
      process.stdout.write(
        `${selected} ${device.deviceId}  ${device.alias || '未命名设备'}  ${device.board || '未知硬件'}\n`
      )
    }
  }
)

commonOptions(
  program
    .command('delete-page [pageId]')
    .description('删除一个设备持久页面，或使用 --all 删除全部页面')
    .option('--all', '删除目标设备的全部持久页面')
    .option('-y, --yes', '跳过交互式确认')
).action(async (pageId, options) => {
  if (!options.all && pageId === undefined) throw new Error('请提供 pageId，或使用 --all')
  if (options.all && pageId !== undefined) throw new Error('pageId 与 --all 不能同时使用')
  if (
    pageId !== undefined &&
    (!Number.isInteger(Number(pageId)) || Number(pageId) < 1 || Number(pageId) > 5)
  ) {
    throw new Error('pageId 必须在 1 到 5 之间')
  }

  const runtime = await createRuntime({ configDir: options.configDir })
  const target = options.all ? '全部页面' : `页面 ${pageId}`
  const approved =
    options.yes ||
    (await confirm({
      message: `是否从 ${runtime.config.device.alias || runtime.config.device.deviceId} 删除${target}？`,
      default: false
    }))
  if (!approved) return

  await withCycleLock(runtime.store.configDir, async () => {
    const current = await createRuntime({ configDir: runtime.store.configDir })
    await current.zectrixClient.deletePages({
      deviceId: current.config.device.deviceId,
      pageId: options.all ? undefined : pageId
    })
    await fs.unlink(path.join(current.store.configDir, 'push-manifest.json')).catch(() => {})
  })
  process.stdout.write(`已删除${target}。下次推送将重新生成本地清单。\n`)
})

commonOptions(program.command('config-path').description('显示配置文件位置')).action(
  async (options) => {
    const store = new ConfigStore(options.configDir)
    process.stdout.write(`${JSON.stringify(store.describe(), null, 2)}\n`)
  }
)

commonOptions(program.command('config-show').description('显示不含密钥的配置内容')).action(
  async (options) => {
    const store = new ConfigStore(options.configDir)
    const { config } = await store.load()
    process.stdout.write(`${JSON.stringify(config, null, 2)}\n`)
  }
)

program.parseAsync(process.argv).catch((error) => {
  logger.error(error.message || String(error))
  logger.debug(error.stack || String(error))
  process.exitCode = 1
})
