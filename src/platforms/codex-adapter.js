import { createWindow, getFreshness, PlatformAdapter } from './base-adapter.js'
import { enrichHealthWithHistory, normalizeHealth } from './account-health.js'
import { formatWindowLabel } from '../utils/format.js'
import { maskEmail } from '../utils/redact.js'

export class CodexAdapter extends PlatformAdapter {
  id = 'codex'
  label = 'Codex'

  async fetchSnapshots() {
    const [accounts, tempUnavailable] = await Promise.all([
      this.client.getCodexAccounts(),
      this.client.getTempUnavailable().catch(() => ({}))
    ])

    const snapshots = accounts.map((account) =>
      this.normalize(account, tempUnavailable[`openai:${account.id}`])
    )

    await Promise.all(
      snapshots.map(async (snapshot) => {
        if (this.selectedAccountKeys && !this.selectedAccountKeys.has(snapshot.key)) return
        if (!['warning', 'error'].includes(snapshot.availability.level)) return
        try {
          const history = await this.client.getErrorHistory('openai', snapshot.identity.id, 1)
          snapshot.availability = enrichHealthWithHistory(snapshot.availability, history)
        } catch {
          // Error history is supplemental; the account list remains authoritative.
        }
      })
    )

    return snapshots
  }

  normalize(account, tempUnavailable = null) {
    const usage = account.codexUsage || null
    const observedAt = usage?.updatedAt || null
    const primary = usage?.primary || {}
    const secondary = usage?.secondary || {}

    return {
      key: `codex:${account.id}`,
      platform: this.id,
      platformLabel: this.label,
      identity: {
        id: account.id,
        name: account.name || maskEmail(account.email) || account.id,
        email: account.email ? maskEmail(account.email) : null,
        plan: account.planType || account.accountType || null
      },
      availability: normalizeHealth(account, tempUnavailable),
      quota: {
        observedAt,
        freshness: getFreshness(observedAt, this.staleAfterMinutes),
        windows: [
          createWindow({
            id: 'primary',
            label: formatWindowLabel(primary.windowMinutes, '5H'),
            usedPercent: primary.usedPercent,
            durationMinutes: primary.windowMinutes,
            resetAt: primary.resetAt,
            remainingSeconds: primary.remainingSeconds
          }),
          createWindow({
            id: 'secondary',
            label: formatWindowLabel(secondary.windowMinutes, 'WEEK'),
            usedPercent: secondary.usedPercent,
            durationMinutes: secondary.windowMinutes,
            resetAt: secondary.resetAt,
            remainingSeconds: secondary.remainingSeconds
          })
        ],
        note: usage?.primaryOverSecondaryPercent
          ? `Primary over weekly limit: ${usage.primaryOverSecondaryPercent}%`
          : null
      },
      source: {
        endpoint: '/admin/openai-accounts',
        semantics: 'passive-response-header-snapshot'
      }
    }
  }
}
