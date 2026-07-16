export async function collectSnapshots(adapters) {
  const results = await Promise.allSettled(adapters.map((adapter) => adapter.fetchSnapshots()))
  const accounts = []
  const sourceErrors = []

  results.forEach((result, index) => {
    const adapter = adapters[index]
    if (result.status === 'fulfilled') {
      accounts.push(...result.value)
    } else {
      sourceErrors.push({
        platform: adapter.id,
        message: result.reason?.message || String(result.reason)
      })
    }
  })

  if (sourceErrors.length === adapters.length) {
    throw new AggregateError(
      results.filter((item) => item.status === 'rejected').map((item) => item.reason),
      `All CRS platform queries failed: ${sourceErrors.map((error) => `${error.platform}: ${error.message}`).join('; ')}`
    )
  }

  return { accounts, sourceErrors, fetchedAt: new Date().toISOString() }
}

export function filterSnapshots(accounts, accountSelection = { mode: 'selected', include: [] }) {
  if (!accountSelection || typeof accountSelection !== 'object' || Array.isArray(accountSelection)) {
    throw new TypeError('Account selection must be an object with mode and include fields')
  }
  if (accountSelection.mode === 'all') return accounts
  if (accountSelection.mode !== 'selected' || !Array.isArray(accountSelection.include)) {
    throw new TypeError('Account selection mode must be selected or all')
  }
  const includeKeys = accountSelection.include || []
  const allowed = new Set(includeKeys)
  return accounts.filter((account) => allowed.has(account.key))
}
