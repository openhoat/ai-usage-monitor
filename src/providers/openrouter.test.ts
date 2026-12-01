import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('../helpers/fetch.js', () => ({
  fetchWithRetry: vi.fn(),
}))

import { fetchWithRetry } from '../helpers/fetch.js'
import { openrouterProvider } from './openrouter.js'

const mockFetch = vi.mocked(fetchWithRetry)

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

/** Answer the key endpoint, then the credits endpoint. */
function mockApi(
  key: unknown,
  credits: unknown = { data: { total_credits: 225, total_usage: 100 } }
) {
  mockFetch.mockResolvedValueOnce(jsonResponse(key)).mockResolvedValueOnce(jsonResponse(credits))
}

const sampleKey = {
  data: {
    label: 'sk-or-v1-test',
    limit: 100,
    limit_remaining: 87.5,
    usage: 12.5,
    usage_monthly: 12.5,
    is_free_tier: false,
    expires_at: null,
  },
}

// Captured 2026-12-01: no key limit, a $20 daily workspace budget and a spent
// account (total_credits 225 vs total_usage 225.1863).
const BUDGET_KEY = {
  data: {
    label: 'sk-or-v1-dbe...b08',
    limit: null,
    limit_remaining: null,
    usage: 225.18633185,
    usage_daily: 0.000752666,
    usage_weekly: 0.000752666,
    usage_monthly: 0.000752666,
    is_free_tier: false,
    expires_at: null,
    budgets: [
      {
        scope: 'workspace',
        limit_usd: 20,
        spend_usd: 0.000752666,
        remaining_usd: 19.999247334,
        reset_interval: 'daily',
        resets_at: '2026-12-02T00:00:00.000Z',
      },
    ],
    effective_budget: {
      scope: 'workspace',
      limit_usd: 20,
      spend_usd: 0.000752666,
      remaining_usd: 19.999247334,
      reset_interval: 'daily',
      resets_at: '2026-12-02T00:00:00.000Z',
    },
  },
}

const SPENT_ACCOUNT = { data: { total_credits: 225, total_usage: 225.18633185 } }

describe('openrouterProvider', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  test('should return usage with percentage when a limit is set', async () => {
    mockApi(sampleKey)

    const result = await openrouterProvider.fetchUsage('sk-or-v1-test')

    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.provider).toBe('openrouter')
      expect(result.plan).toBe('api')
      expect(result.tiers[1].name).toBe('Monthly ($12.50/$100.00)')
      expect(result.tiers[1].percentage).toBe(12.5)
      expect(result.overall_percentage).toBe(12.5)
    }
  })

  test('should show the workspace budget as the meter when no limit is set', async () => {
    mockApi(BUDGET_KEY, { data: { total_credits: 225, total_usage: 100 } })

    const result = await openrouterProvider.fetchUsage('sk-or-v1-test')

    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.tiers.map(tier => tier.name)).toEqual([
        'Balance $125.00',
        'Daily $0.0008/$20.00',
      ])
      expect(result.tiers[1].percentage).toBe(0)
      expect(result.reset_date).toBe('2026-12-02T00:00:00.000Z')
      expect(result.reset_in_hours).toBeTypeOf('number')
    }
  })

  test('should report a spent account as a negative balance', async () => {
    mockApi(BUDGET_KEY, SPENT_ACCOUNT)

    const result = await openrouterProvider.fetchUsage('sk-or-v1-test')

    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.tiers[0].name).toBe('Balance -$0.19')
      expect(result.tiers[0].percentage).toBe(0)
      expect(result.tiers[1].name).toBe('Daily $0.0008/$20.00')
    }
  })

  test('should show the balance while the account still holds credits', async () => {
    mockApi(BUDGET_KEY, { data: { total_credits: 225, total_usage: 224 } })

    const result = await openrouterProvider.fetchUsage('sk-or-v1-test')

    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.tiers.map(tier => tier.name)).toEqual(['Balance $1.00', 'Daily $0.0008/$20.00'])
    }
  })

  test('should keep the meter when the credits endpoint fails', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse(BUDGET_KEY))
      .mockResolvedValueOnce(jsonResponse({ error: 'boom' }, 500))

    const result = await openrouterProvider.fetchUsage('sk-or-v1-test')

    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.tiers.map(tier => tier.name)).toEqual(['Daily $0.0008/$20.00'])
    }
  })

  test('should keep sub-cent precision when no budget and no limit is set', async () => {
    const noBudget = {
      data: { ...sampleKey.data, limit: null, limit_remaining: null, usage_monthly: 0.000752666 },
    }
    mockFetch
      .mockResolvedValueOnce(jsonResponse(noBudget))
      .mockResolvedValueOnce(jsonResponse({ error: 'boom' }, 500))

    const result = await openrouterProvider.fetchUsage('sk-or-v1-test')

    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.tiers.map(tier => tier.name)).toEqual(['Monthly Spend ($0.0008)'])
      expect(result.tiers[0].percentage).toBe(0)
      expect(result.overall_percentage).toBe(0)
      expect(result.reset_date).toBeNull()
    }
  })

  test('should fall back to the spend when the budget carries no limit', async () => {
    const brokenBudget = {
      data: {
        ...BUDGET_KEY.data,
        budgets: [{ scope: 'workspace', limit_usd: 0, spend_usd: 1.5, reset_interval: null }],
        effective_budget: null,
      },
    }
    mockApi(brokenBudget)

    const result = await openrouterProvider.fetchUsage('sk-or-v1-test')

    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.tiers.map(tier => tier.name)).toEqual([
        'Balance $125.00',
        'Monthly Spend ($0.0008)',
      ])
      expect(result.tiers[1].percentage).toBe(0)
      expect(result.reset_date).toBeNull()
    }
  })

  test('should return auth_expired on 401', async () => {
    mockFetch.mockResolvedValue(jsonResponse({ error: 'unauthorized' }, 401))

    const result = await openrouterProvider.fetchUsage('invalid-key')

    expect(result.status).toBe('error')
    if (result.status === 'error') {
      expect(result.error_code).toBe('auth_expired')
    }
  })

  test('should return auth_expired on 403', async () => {
    mockFetch.mockResolvedValue(jsonResponse({ error: 'forbidden' }, 403))

    const result = await openrouterProvider.fetchUsage('invalid-key')

    expect(result.status).toBe('error')
    if (result.status === 'error') {
      expect(result.error_code).toBe('auth_expired')
    }
  })

  test('should return network_error when fetch throws', async () => {
    mockFetch.mockRejectedValue(new Error('DNS error'))

    const result = await openrouterProvider.fetchUsage('test-key')

    expect(result.status).toBe('error')
    if (result.status === 'error') {
      expect(result.error_code).toBe('network_error')
    }
  })

  test('should return timeout when the request is aborted', async () => {
    mockFetch.mockRejectedValue(new DOMException('aborted', 'AbortError'))

    const result = await openrouterProvider.fetchUsage('test-key')

    expect(result.status).toBe('error')
    if (result.status === 'error') {
      expect(result.error_code).toBe('timeout')
    }
  })

  test('should send Authorization header with Bearer token', async () => {
    mockApi(sampleKey)

    await openrouterProvider.fetchUsage('my-secret-key')

    const callOptions = mockFetch.mock.calls[0][1] as RequestInit
    const headers = callOptions.headers as Record<string, string>
    expect(headers.Authorization).toBe('Bearer my-secret-key')
  })

  test('should read the credits endpoint with the same credentials', async () => {
    mockApi(BUDGET_KEY)

    await openrouterProvider.fetchUsage('my-secret-key')

    expect(mockFetch.mock.calls[1][0]).toBe('https://openrouter.ai/api/v1/credits')
    const callOptions = mockFetch.mock.calls[1][1] as RequestInit
    const headers = callOptions.headers as Record<string, string>
    expect(headers.Authorization).toBe('Bearer my-secret-key')
  })
})
