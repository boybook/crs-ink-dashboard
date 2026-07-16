import { createWindow, getFreshness, PlatformAdapter } from './base-adapter.js'
import { enrichHealthWithHistory, normalizeHealth } from './account-health.js'
import { maskEmail } from '../utils/redact.js'

export class ClaudeAdapter extends PlatformAdapter {
  id = 'claude'
  label = 'Claude'

  constructor(client, options = {}) {
    super(client, options)
    this.refreshPolicy = options.claudeRefreshPolicy || 'cache-only'
  }

  async fetchSnapshots() {
    const [accounts, tempUnavailable] = await Promise.all([
      this.client.getClaudeAccounts(),
      this.client.getTempUnavailable().catch(() => ({}))
    ])
    const usageMap =
      this.refreshPolicy === 'refresh-if-stale' ? await this.client.getClaudeUsage() : {}

    const snapshots = accounts.map((account) =>
      this.normalize(
        account,
        usageMap[account.id] || account.claudeUsage || null,
        tempUnavailable[`claude:${account.id}`]
      )
    )

    await Promise.all(
      snapshots.map(async (snapshot) => {
        if (this.selectedAccountKeys && !this.selectedAccountKeys.has(snapshot.key)) return
        if (!['warning', 'error'].includes(snapshot.availability.level)) return
        try {
          const history = await this.client.getErrorHistory('claude', snapshot.identity.id, 1)
          snapshot.availability = enrichHealthWithHistory(snapshot.availability, history)
        } catch {
          // Error history is best-effort supplemental data.
        }
      })
    )
    return snapshots
  }

  normalize(account, usage, tempUnavailable = null) {
    const observedAt = usage?.updatedAt || null
    return {
      key: `claude:${account.id}`,
      platform: this.id,
      platformLabel: this.label,
      identity: {
        id: account.id,
        name: account.name || maskEmail(account.email) || account.id,
        email: account.email ? maskEmail(account.email) : null,
        plan: account.accountType || account.subscriptionType || null
      },
      availability: normalizeHealth(account, tempUnavailable),
      quota: {
        observedAt,
        freshness: getFreshness(observedAt, this.staleAfterMinutes),
        windows: [
          createWindow({
            id: 'five-hour',
            label: '5H',
            usedPercent: usage?.fiveHour?.utilization,
            resetAt: usage?.fiveHour?.resetsAt,
            remainingSeconds: usage?.fiveHour?.remainingSeconds
          }),
          createWindow({
            id: 'seven-day',
            label: '7D',
            usedPercent: usage?.sevenDay?.utilization,
            resetAt: usage?.sevenDay?.resetsAt,
            remainingSeconds: usage?.sevenDay?.remainingSeconds
          }),
          createWindow({
            id: 'seven-day-opus',
            label: '7D-S',
            usedPercent: usage?.sevenDayOpus?.utilization,
            resetAt: usage?.sevenDayOpus?.resetsAt,
            remainingSeconds: usage?.sevenDayOpus?.remainingSeconds
          })
        ],
        note: 'Claude usage may be a cached snapshot when upstream refresh fails.'
      },
      source: {
        endpoint:
          this.refreshPolicy === 'refresh-if-stale'
            ? '/admin/claude-accounts/usage'
            : '/admin/claude-accounts',
        semantics:
          this.refreshPolicy === 'refresh-if-stale'
            ? 'crs-managed-oauth-usage-refresh'
            : 'passive-crs-cache-snapshot'
      }
    }
  }
}
