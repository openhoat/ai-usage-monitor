import { fetchWithRetry } from '../helpers/fetch.js'
import type { Provider, Result, TierUsage } from '../types.js'

/**
 * Budget attached to the key by the workspace: the real meter that governs the
 * requests (spend against a limit that resets on an interval).
 */
export interface OpenRouterBudget {
  scope?: string
  limit_usd: number
  spend_usd: number
  remaining_usd?: number
  reset_interval?: string | null
  resets_at?: string | null
}

export interface OpenRouterKeyData {
  label?: string
  limit: number | null
  limit_remaining: number | null
  usage: number
  usage_monthly: number
  usage_daily?: number
  is_free_tier: boolean
  expires_at: string | null
  budgets?: OpenRouterBudget[]
  effective_budget?: OpenRouterBudget | null
}

interface OpenRouterKeyResponse {
  data: OpenRouterKeyData
}

/** Account credits: the remaining balance is total_credits - total_usage. */
export interface OpenRouterCredits {
  total_credits: number
  total_usage: number
}

interface OpenRouterCreditsResponse {
  data: OpenRouterCredits
}

function buildHeaders(apiKey: string): Record<string, string> {
  return {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  }
}

/**
 * Format a USD amount, keeping sub-cent precision.
 *
 * A pay-as-you-go spend is often a fraction of a cent: `$0.0008` rounded to two
 * decimals reads `$0.00`, which suggests an unused account.
 */
export function formatSpend(amount: number): string {
  const sign = amount < 0 ? '-' : ''
  const abs = Math.abs(amount)
  const decimals = abs >= 1 ? 2 : abs >= 0.01 ? 3 : 4
  return `${sign}$${abs.toFixed(decimals)}`
}

/** Format a USD amount as "$12.34" (or "-$12.34" for a negative balance). */
export function formatUsd(amount: number): string {
  const sign = amount < 0 ? '-' : ''
  return `${sign}$${Math.abs(amount).toFixed(2)}`
}

const round2 = (value: number): number => Math.round(value * 100) / 100

/** Build the meter tier from a workspace budget ("Daily $0.0008/$20.00"). */
export function budgetTier(budget: OpenRouterBudget): TierUsage {
  const interval = budget.reset_interval
  const label = interval ? interval.charAt(0).toUpperCase() + interval.slice(1) : 'Budget'
  const percentage = budget.limit_usd > 0 ? round2((budget.spend_usd / budget.limit_usd) * 100) : 0
  return {
    name: `${label} ${formatSpend(budget.spend_usd)}/${formatUsd(budget.limit_usd)}`,
    percentage,
  }
}

/**
 * Build the balance tier from the account credits.
 *
 * The balance is shown whether it is positive or negative: the remaining
 * credit is what decides whether a paid request can go through, so it is read
 * at a glance instead of appearing only once the account is dry.
 */
export function balanceTier(credits: OpenRouterCredits | null): TierUsage | null {
  if (!credits) return null
  const balance = credits.total_credits - credits.total_usage
  if (!Number.isFinite(balance)) return null
  return { name: `Balance ${formatUsd(balance)}`, percentage: 0 }
}

/** The budget that applies to the key, when the key names a usable one. */
export function effectiveBudget(key: OpenRouterKeyData): OpenRouterBudget | null {
  const usable = (budget: OpenRouterBudget | null | undefined): boolean =>
    !!budget && Number.isFinite(budget.limit_usd) && budget.limit_usd > 0
  if (usable(key.effective_budget)) return key.effective_budget ?? null
  const [first] = key.budgets ?? []
  return usable(first) ? (first ?? null) : null
}

/** Build the meter tiers: hard key limit, then workspace budget, then spend. */
export function buildMeters(key: OpenRouterKeyData): TierUsage[] {
  if (key.limit !== null && key.limit > 0) {
    const used = key.limit_remaining !== null ? key.limit - key.limit_remaining : key.usage
    return [
      {
        name: `Monthly (${formatUsd(used)}/${formatUsd(key.limit)})`,
        percentage: round2((used / key.limit) * 100),
      },
    ]
  }

  const budget = effectiveBudget(key)
  if (budget) return [budgetTier(budget)]

  return [{ name: `Monthly Spend (${formatSpend(key.usage_monthly)})`, percentage: 0 }]
}

/** GET a (credits or key) endpoint, returning null instead of throwing. */
async function fetchJson<T>(url: string, apiKey: string): Promise<T | null> {
  try {
    const res = await fetchWithRetry(url, { headers: buildHeaders(apiKey), redirect: 'follow' })
    if (!res.ok) return null
    return (await res.json()) as T
  } catch {
    return null
  }
}

export const openrouterProvider: Provider = {
  name: 'openrouter',
  async fetchUsage(apiKey: string): Promise<Result> {
    try {
      const res = await fetchWithRetry('https://openrouter.ai/api/v1/auth/key', {
        headers: buildHeaders(apiKey),
        redirect: 'follow',
      })

      if (res.status === 401 || res.status === 403) {
        return {
          status: 'error',
          error_code: 'auth_expired',
          message: 'Authentication failed. OpenRouter API key may be invalid or expired.',
        }
      }

      if (!res.ok) {
        return {
          status: 'error',
          error_code: 'network_error',
          message: `Unexpected response: HTTP ${res.status}`,
        }
      }

      const data = (await res.json()) as OpenRouterKeyResponse

      // The credits endpoint is informative: a failure keeps the meter data.
      const credits = await fetchJson<OpenRouterCreditsResponse>(
        'https://openrouter.ai/api/v1/credits',
        apiKey
      )

      const meters = buildMeters(data.data)
      const balance = balanceTier(credits?.data ?? null)
      const tiers = balance ? [balance, ...meters] : meters

      // A key with its own limit has no workspace budget reset to report.
      const capped = data.data.limit !== null && data.data.limit > 0
      const resetAt = capped ? null : (effectiveBudget(data.data)?.resets_at ?? null)
      const resetTime = resetAt ? new Date(resetAt).getTime() : null
      const validReset = resetTime !== null && Number.isFinite(resetTime)

      return {
        status: 'ok',
        provider: 'openrouter',
        plan: 'api',
        tiers,
        overall_percentage: meters[0]?.percentage ?? 0,
        reset_date: validReset ? resetAt : null,
        reset_in_hours: validReset
          ? Math.max(0, Math.round((resetTime - Date.now()) / 3_600_000))
          : null,
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { status: 'error', error_code: 'timeout', message: `Request timed out: ${message}` }
      }
      return { status: 'error', error_code: 'network_error', message: `Network error: ${message}` }
    }
  },
}
