function chineseRateLimit(account, { compact = false, recoveryAt = null } = {}) {
  const minutes = account.availability.rateLimit.minutesRemaining
  if (compact) {
    if (minutes && recoveryAt) return `${minutes}分@${recoveryAt}`
    if (minutes) return `${minutes}分`
    if (recoveryAt) return `@${recoveryAt}`
    return '限流'
  }
  if (minutes && recoveryAt) return `限流 ${minutes}分钟 | 恢复 ${recoveryAt}`
  if (minutes) return `限流 ${minutes}分钟后恢复`
  if (recoveryAt) return `限流 | 恢复 ${recoveryAt}`
  return '账户当前处于限流状态'
}

function englishRateLimit(account, { compact = false, recoveryAt = null } = {}) {
  const minutes = account.availability.rateLimit.minutesRemaining
  if (compact) {
    if (minutes && recoveryAt) return `${minutes}m@${recoveryAt}`
    if (minutes) return `${minutes}m`
    if (recoveryAt) return `@${recoveryAt}`
    return 'LIMIT'
  }
  if (minutes && recoveryAt) return `LIMIT ${minutes}m | RESET ${recoveryAt}`
  if (minutes) return `LIMIT ${minutes}m`
  if (recoveryAt) return `LIMIT | RESET ${recoveryAt}`
  return 'Rate limited'
}

const translations = {
  'zh-CN': {
    title: 'CRS // 账户概览',
    accountCount: (count) => `${count} 个账户`,
    data: '快照',
    summary: {
      ok: '正常',
      warning: '警告',
      error: '异常',
      disabled: '停用',
      stale: '过期',
      missing: '无数据',
      source: '源错误'
    },
    status: {
      OK: '正常',
      LIMIT: '限流',
      AUTH: '认证',
      ERROR: '异常',
      OFF: '停用',
      PAUSE: '暂停',
      CHECK: '检查',
      BUSY: '繁忙',
      STALE: '过期',
      'NO DATA': '无数据'
    },
    shortStatus: {
      OK: '正常',
      LIMIT: '限流',
      AUTH: '认证',
      ERROR: '异常',
      OFF: '停用',
      PAUSE: '暂停',
      CHECK: '检查',
      BUSY: '繁忙',
      STALE: '过期',
      'NO DATA': '无'
    },
    reset: (value) => `重置 ${value}`,
    used: (value) => `已用 ${value}%`,
    left: (value) => `剩余 ${value}%`,
    snapshot: (value) => `快照 ${value}`,
    health: {
      disabled: () => '账户已停用',
      rate_limited: chineseRateLimit,
      auth_error: (account) =>
        `认证异常：${account.availability.providerDetail || account.availability.detail}`,
      error: (account) =>
        `账户异常：${account.availability.providerDetail || account.availability.detail}`,
      paused: () => '账户已暂停调度',
      overloaded: () => '上游服务繁忙',
      unknown: (account) => `未知状态：${account.availability.rawStatus}`
    },
    staleDetail: '快照已超过新鲜度阈值',
    missingDetail: '等待首次额度快照',
    emptyTitle: '尚未选择账户',
    emptyDetail: '请运行 crs-ink setup 选择账户'
  },
  en: {
    title: 'CRS // ACCOUNT PULSE',
    accountCount: (count) => `${count} ACCOUNT${count === 1 ? '' : 'S'}`,
    data: 'DATA',
    summary: {
      ok: 'OK',
      warning: 'WARN',
      error: 'ERR',
      disabled: 'OFF',
      stale: 'OLD',
      missing: 'N/A',
      source: 'SRC'
    },
    status: {},
    shortStatus: {
      'NO DATA': 'N/A',
      STALE: 'OLD',
      LIMIT: 'LIM',
      ERROR: 'ERR',
      PAUSE: 'PAU',
      CHECK: 'CHK'
    },
    reset: (value) => `R ${value}`,
    used: (value) => `${value}% USED`,
    left: (value) => `${value}% LEFT`,
    snapshot: (value) => `Snapshot ${value}`,
    health: {
      rate_limited: englishRateLimit
    },
    staleDetail: 'Snapshot older than configured threshold',
    missingDetail: 'Waiting for first quota snapshot',
    emptyTitle: 'NO ACCOUNTS SELECTED',
    emptyDetail: 'RUN CRS-INK SETUP TO CHOOSE ACCOUNTS'
  }
}

export function getLabels(language = 'zh-CN') {
  return translations[language] || translations[language.split('-')[0]] || translations.en
}
