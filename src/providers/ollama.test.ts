import { describe, expect, test, vi } from 'vitest'
import {
  parseBillingPage,
  parseCostReport,
  parseDashboardUsage,
  parseOllamaPage,
} from './ollama.js'

const OLLAMA_SETTINGS_URL = 'https://ollama.com/settings'
const OLLAMA_COST_REPORT_URL = 'https://ollama.com/settings/usage/report?scope=self'
const OLLAMA_DASHBOARD_USAGE_URL = 'https://ollama.com/dashboard/usage'
const OLLAMA_BILLING_URL = 'https://ollama.com/settings/billing'

const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64; rv:137.0) Gecko/20100101 Firefox/137.0'

// Mock HTML fixture matching the ollama.com/settings structure captured
// 2026-09-06. Includes the "Included usage" section, the "$X of $Y used"
// monthly meter, the balance remaining block and the local-time reset element.
const MOCK_SETTINGS_HTML = `<!doctype html>
<html>
  <head><title>Usage · Settings</title></head>
  <body>
    <div class="flex flex-1 justify-center">
      <div class="mx-auto max-w-[50rem] w-full px-6 py-10">
        <h2 class="text-xl font-medium flex items-center space-x-2">
          <span>Included usage</span>
          <span class="text-xs font-normal px-2 py-0.5 rounded-full bg-neutral-100 text-neutral-600 capitalize">pro</span>
        </h2>
        <p class="text-xs text-neutral-500 mb-4">
          Cloud models and capabilities such as web search draw from your monthly included usage.
        </p>
        <div>
          <div class="flex justify-between mb-2">
            <span class="text-sm">Monthly usage</span>
            <span class="text-sm ">$4.32 of $60 used</span>
          </div>
          <div class="relative group" data-usage-meter>
            <div class="relative h-3 overflow-hidden rounded-full bg-neutral-200" data-usage-track aria-label="Monthly usage $4.32 of $60 used">
              <div class="flex h-full overflow-hidden bg-neutral-950" style="width: 7.2%; ">
                <button type="button" style="width: 13.6%; background: #3b82f6" data-usage-segment data-model="glm-5.2" data-requests="18" aria-label="glm-5.2: 18 requests"></button>
                <button type="button" style="width: 86.4%; background: #4f46e5" data-usage-segment data-model="deepseek-v4-flash:0731" data-requests="106" aria-label="deepseek-v4-flash:0731: 106 requests"></button>
              </div>
            </div>
          </div>
          <div class="text-xs text-neutral-500 mt-1 local-time" data-time="2026-09-24T09:40:39Z">
            Resets in 2 weeks.
          </div>
        </div>
        <div id="extra-usage" class="space-y-6 pt-4">
          <div class="space-y-7">
            <div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div class="mb-1 text-xs text-neutral-500">Balance remaining</div>
                <div class="text-2xl font-medium leading-tight">$0</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </body>
</html>`

// Legacy structure fixture (pre-2026): "Cloud usage" + "N% used" blocks
const LEGACY_SETTINGS_HTML = `<!doctype html>
<html>
  <head><title>Usage · Settings</title></head>
  <body>
    <div class="flex justify-between">
      <span class="text-sm">Cloud usage</span>
      <span class="text-sm">3.9% used</span>
    </div>
    <div class="flex justify-between">
      <span class="text-sm">Weekly usage</span>
      <span class="text-sm">5% used</span>
    </div>
    <div class="text-xs text-neutral-500 mt-1 local-time" data-time="2026-09-24T09:40:39Z">
      Resets in 2 weeks.
    </div>
  </body>
</html>`

// Current ollama.com/settings structure (captured 2026-10-08). The "Included
// usage" section became "Usage credits" (with the plan badge moved there), the
// monthly block only shows the amount used while the total lives in the meter
// aria-label, and the reset is plain text ("Refills to $300 in 3 days.").
const CURRENT_SETTINGS_HTML = `<!doctype html>
<html class="h-full overflow-y-scroll">
  <head><title>Usage · Settings</title></head>
  <body>
    <div id="extra-usage" class="flex flex-col gap-6">
      <div class="space-y-1">
        <div class="flex items-baseline justify-between gap-4">
          <h2 class="flex items-center gap-2 text-xl font-medium">Usage credits<span class="text-xs font-normal px-2 py-0.5 rounded-full bg-neutral-100 text-neutral-600 capitalize">max</span></h2>
          <span id="usage-credits-balance" class="text-xl font-medium tabular-nums">$0</span>
        </div>
        <div class="flex items-center justify-between gap-4">
          <p class="text-xs text-neutral-500">Refills to $300 in 3 days.</p>
        </div>
      </div>
    </div>

    <h2 class="text-xl font-medium pt-4">Usage breakdown</h2>
    <p class="text-xs text-neutral-500 mb-4">
      This breakdown shows how cloud models and capabilities such as web search
      consumed your monthly included usage.
    </p>

    <div>
      <div class="flex justify-between mb-2">
        <span class="text-sm">Monthly credits used</span>
        <span class="text-sm tabular-nums">$300</span>
      </div>
      <div class="relative group" data-usage-meter>
        <div class="absolute bottom-6 left-[var(--usage-bubble-x,50%)] z-10 inline-flex max-w-[min(260px,100%)] -translate-x-1/2 flex-col items-start gap-0.5 rounded-xl border border-neutral-300 bg-white/95 px-2.5 pt-[7px] pb-2 text-neutral-900 opacity-0 pointer-events-none whitespace-nowrap backdrop-blur-md group-[.usage-meter--active]:opacity-100" data-usage-bubble aria-hidden="true">
          <span class="max-w-[190px] overflow-hidden text-ellipsis text-xs font-medium leading-[1.2]" data-usage-model></span>
          <span class="text-[11px] leading-[1.2] text-neutral-500" data-usage-requests></span>
        </div>
        <div class="relative h-3 overflow-hidden rounded-full bg-neutral-200" data-usage-track aria-label="Monthly credits used: $300 of $300">
          <div class="flex h-full overflow-hidden bg-neutral-950" style="width: 100%; ">
            <button type="button" data-usage-segment data-model="deepseek-v4-flash:0731" data-requests="4901" aria-label="deepseek-v4-flash:0731: 4901 requests"></button>
          </div>
        </div>
      </div>
    </div>
  </body>
</html>`

// WorkOS AuthKit login page fixture
const LOGIN_PAGE_HTML = `<!doctype html>
<html data-dpl-id="hosted-authkit-3bc070dfd073a44f17dfb05485546e63b13eb277">
  <head><title>Sign in</title></head>
  <body>
    <div class="ak-Background">
      <form action="/signin" method="post">
        <input type="email" name="email" />
        <button type="submit">Sign in</button>
      </form>
    </div>
  </body>
</html>`

// Current ollama.com/settings structure (captured 2026-11-11): the page is a
// shell whose cost report loads over htmx, so it carries no usage data at all.
const SETTINGS_SHELL_HTML = `<!doctype html>
<html class="h-full overflow-y-scroll">
  <head><title>Usage · Settings</title></head>
  <body>
    <div class="group/settings flex w-full flex-1 flex-col lg:flex-row" data-page="usage">
      <section id="settings-sections" class="min-w-0 w-full">
        <div class="mx-auto min-w-0 max-w-3xl tabular-nums text-ink">
          <header class="flex flex-wrap items-center gap-x-4 gap-y-3">
            <h1 class="text-heading font-semibold">Usage</h1>
            <div class="ml-auto flex flex-wrap items-center gap-2">
              <span class="text-ui font-semibold">November 2026</span>
            </div>
          </header>
          <div id="usage-cost-report" data-usage-async aria-busy="true">
            <div data-usage-loading>
              <section class="pt-8" aria-label="Loading cost report">
                <h2 class="text-headline font-semibold">Cost</h2>
                <p class="mt-0.5 text-ui text-muted">Nov 1–11, UTC</p>
              </section>
            </div>
            <div id="usage-cost-report-content" data-usage-content hx-get="/settings/usage/report?scope=self" hx-trigger="load, retry" hx-swap="innerHTML"></div>
          </div>
        </div>
      </section>
    </div>
  </body>
</html>`

// Cost report fragment returned by the htmx request (captured 2026-11-11).
const COST_REPORT_HTML = `<section class="pt-8" aria-labelledby="usage-cost-title">
  <div class="mb-5" title="Last updated Nov 11, 2026 08:25:17 UTC">
    <h2 id="usage-cost-title" class="text-headline font-semibold">Cost</h2>
    <p class="mt-0.5 text-ui text-muted">Nov 1–11, UTC</p>
  </div>
  <dl class="grid grid-cols-2 gap-x-6 gap-y-6 sm:grid-cols-4">
    <div class="min-w-0">
      <dt class="text-ui text-muted">Total cost</dt>
      <dd class="mt-1 text-stat font-semibold">$57.34</dd>
    </div>
    <div class="min-w-0">
      <dt class="text-ui text-muted">Model cost</dt>
      <dd class="mt-1 text-stat font-semibold">$57.34</dd>
    </div>
    <div class="min-w-0">
      <dt class="text-ui text-muted">Requests</dt>
      <dd class="mt-1 text-stat font-semibold">19,458</dd>
    </div>
  </dl>
  <table>
    <thead><tr><th>Model</th><th>Requests</th><th>Input</th><th>Output</th><th>Cost</th></tr></thead>
    <tbody aria-hidden="true"><tr><td colspan="5" class="h-36"></td></tr></tbody>
  </table>
</section>`

// Dashboard usage fragment (captured 2026-12-01): the monthly credits quota.
// "Spent" and the balance are id-tagged; the refill is plain text.
const DASHBOARD_USAGE_HTML = `<div id="dashboard-monthly-usage">
  <h2 class="text-heading font-semibold text-ink">This month</h2>
  <p class="text-sm text-muted">Since November 11</p>
  <div class="mt-5 grid grid-cols-3 gap-4">
    <div class="min-w-0">
      <div class="text-sm text-muted">Spent</div>
      <p id="dashboard-usage" class="mt-0.5 tabular-nums">$64.63</p>
    </div>
    <div class="min-w-0">
      <div class="text-sm text-muted">Requests</div>
      <p id="dashboard-requests" class="mt-0.5 tabular-nums">18,688</p>
    </div>
    <div id="dashboard-meter" class="min-w-0">
      <span class="mb-3 block">Monthly credits refill in 1 week</span>
      <span class="flex justify-between gap-4 font-medium"><span>Monthly credits</span><span class="tabular-nums">$0</span></span>
      <span class="mt-0.5 block text-neutral-500">Refills to $60 on December 11, 2026. Unused monthly credits that are part of the subscription do not carry over.</span>
      <span class="mt-3 flex justify-between gap-4 font-medium"><span>Added credits</span><span id="extra-usage-balance" class="tabular-nums">$0</span></span>
      <span class="mt-3 flex justify-between gap-4 border-t border-neutral-200 pt-2 font-medium"><span>Total</span><span class="tabular-nums">$0</span></span>
      <p id="dashboard-included" class="mt-0.5"><span id="usage-credits-balance">$0</span></p>
    </div>
  </div>
</div>`

// Pay-as-you-go dashboard: spent is present but there is no monthly credits
// block, so no quota can be derived and the parser must return null.
const DASHBOARD_NO_QUOTA_HTML = `<div id="dashboard-monthly-usage">
  <h2>This month</h2>
  <div class="grid">
    <div><div>Spent</div><p id="dashboard-usage">$4.20</p></div>
  </div>
</div>`

// Captured 2026-12-13: a spend under one cent renders as the escaped
// "&lt;$0.01" ("<$0.01"), which used to defeat the amount patterns and turn a
// healthy session into a parse_error.
const DASHBOARD_SUBCENT_HTML = `<div id="dashboard-monthly-usage">
  <h2>This month</h2>
  <div class="grid">
    <div class="min-w-0">
      <div class="text-sm text-muted">Total cost</div>
      <p id="dashboard-usage" class="mt-0.5">&lt;$0.01</p>
    </div>
    <div id="dashboard-meter" class="min-w-0">
      <span class="mt-0.5 block text-neutral-500">Refills to $60 on January 11, 2027.</span>
      <p id="dashboard-included" class="mt-0.5"><span id="usage-credits-balance">$60</span></p>
    </div>
  </div>
</div>`

// Cost report of the same day: the only datum is the escaped sub-cent total.
const COST_REPORT_SUBCENT_HTML = `<dl class="grid grid-cols-2">
  <div class="min-w-0">
    <dt class="text-ui text-muted">Total cost</dt>
    <dd class="mt-1 text-stat font-semibold">&lt;$0.01</dd>
  </div>
</dl>`

// Plan & billing page (captured 2026-11-11): plan and renewal live here now.
const BILLING_HTML = `<!doctype html>
<html class="h-full overflow-y-scroll">
  <head><title>Plan & Billing · Settings</title></head>
  <body>
    <div class="flex flex-col space-y-10">
      <div class="flex w-full flex-col items-start rounded-2xl border border-rule p-6">
        <span class="font-semibold">Current plan: Pro </span>
        <p class="text-sm text-neutral-800 mt-2 mb-4">
          Your subscription renews on <span class="font-semibold">November 11, 2026 </span>.
        </p>
        <div class="flex gap-2 flex-wrap">
          <a href="/upgrade?plan=max">Upgrade to Max</a>
          <a href="/manage-subscription">Manage my subscription</a>
        </div>
      </div>
      <h2>Invoices</h2>
      <table>
        <thead><tr><th>Date</th><th>Due</th><th>Total</th><th>Status</th></tr></thead>
        <tbody><tr><td>November 9, 2026</td><td>November 9, 2026</td><td>$20.00</td><td>Paid</td></tr></tbody>
      </table>
    </div>
  </body>
</html>`

// Free account: no subscription block at all.
const BILLING_FREE_HTML = `<!doctype html>
<html><head><title>Plan & Billing · Settings</title></head>
<body><h1>Plan &amp; Billing</h1><a href="/upgrade?plan=pro">Upgrade</a></body></html>`

/**
 * Fetch an ollama.com page with session cookie
 */
async function fetchPage(url: string, sessionCookie: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html',
        Cookie: sessionCookie,
      },
      redirect: 'follow',
    })

    if (!res.ok) {
      console.error('HTTP error:', res.status, res.statusText)
      return null
    }

    const html = await res.text()

    // Check if we're actually logged in (not redirected to login page)
    // Note: "/signout" appears in settings page when logged in, so we check for login-specific elements
    if (
      html.includes('action="/signin"') ||
      html.includes('href="/login"') ||
      html.includes('href="/signin"')
    ) {
      console.error('Not logged in - page contains login elements')
      return null
    }

    return html
  } catch (error) {
    console.error('Fetch error:', error)
    return null
  }
}

describe('parseOllamaPage', () => {
  test('should parse plan, monthly usage and balance from the 2026-09 structure', () => {
    const result = parseOllamaPage(MOCK_SETTINGS_HTML)

    expect(result).not.toBeNull()
    expect(result?.status).toBe('ok')
    expect(result?.provider).toBe('ollama')
    expect(result?.plan).toBe('pro')

    // Monthly usage: $4.32 of $60 -> 7.2%
    const monthly = result?.tiers.find(t => t.name === 'Monthly usage')
    expect(monthly).toBeDefined()
    expect(monthly?.percentage).toBeCloseTo(7.2, 1)

    // Balance remaining: $0
    const balance = result?.tiers.find(t => t.name === 'Balance remaining')
    expect(balance).toBeDefined()
    expect(balance?.percentage).toBe(0)

    // Overall percentage should be the highest tier percentage
    expect(result?.overall_percentage).toBeCloseTo(7.2, 1)

    // Reset time
    expect(result?.reset_date).toBe('2026-09-24T09:40:39Z')
    expect(result?.reset_in_hours).not.toBeNull()
  })

  test('should parse the 2026-10 structure (Usage credits + monthly credits used)', () => {
    const result = parseOllamaPage(CURRENT_SETTINGS_HTML)

    expect(result).not.toBeNull()
    expect(result?.status).toBe('ok')
    expect(result?.provider).toBe('ollama')
    expect(result?.plan).toBe('max')

    // Monthly usage: $300 of $300 -> 100%
    const monthly = result?.tiers.find(t => t.name === 'Monthly usage')
    expect(monthly).toBeDefined()
    expect(monthly?.percentage).toBe(100)

    // Usage credits balance: $0
    const balance = result?.tiers.find(t => t.name === 'Usage credits')
    expect(balance).toBeDefined()
    expect(balance?.percentage).toBe(0)

    expect(result?.overall_percentage).toBe(100)

    // Reset: "Refills to $300 in 3 days." -> 72h, no absolute date
    expect(result?.reset_date).toBeNull()
    expect(result?.reset_in_hours).toBe(72)
  })

  test('should parse legacy "N% used" structure', () => {
    const result = parseOllamaPage(LEGACY_SETTINGS_HTML)

    expect(result).not.toBeNull()
    expect(result?.status).toBe('ok')
    expect(result?.plan).toBe('free')

    const cloud = result?.tiers.find(t => t.name === 'Cloud usage')
    expect(cloud).toBeDefined()
    expect(cloud?.percentage).toBeCloseTo(3.9, 1)

    const weekly = result?.tiers.find(t => t.name === 'Weekly usage')
    expect(weekly).toBeDefined()
    expect(weekly?.percentage).toBe(5)

    expect(result?.overall_percentage).toBe(5)
  })

  test('should return null when no usage data is present', () => {
    const result = parseOllamaPage('<html><body><h1>No usage here</h1></body></html>')
    expect(result).toBeNull()
  })

  test('should return null for the WorkOS login page', () => {
    const result = parseOllamaPage(LOGIN_PAGE_HTML)
    expect(result).toBeNull()
  })

  test('should ignore usage blocks whose value format is unknown', () => {
    const html = `<div class="flex justify-between">
      <span class="text-sm">Monthly usage</span>
      <span class="text-sm">unlimited</span>
    </div>`
    const result = parseOllamaPage(html)
    expect(result).toBeNull()
  })

  test('should fall back to the usage meter width', () => {
    const html = `<div class="relative group" data-usage-meter>
      <div class="flex h-full overflow-hidden bg-neutral-950" style="width: 7.2%; "></div>
    </div>`
    const result = parseOllamaPage(html)

    expect(result).not.toBeNull()
    expect(result?.tiers).toEqual([{ name: 'Monthly usage', percentage: 7.2 }])
    expect(result?.overall_percentage).toBe(7.2)
  })

  // Regression for the 2026-11 redesign: /settings is now an async shell, so the
  // inline parser finds nothing and the provider must read the htmx report.
  test('should find no usage data on the 2026-11 settings shell', () => {
    expect(parseOllamaPage(SETTINGS_SHELL_HTML)).toBeNull()
  })
})

describe('parseCostReport', () => {
  test('should read the month-to-date cost of the htmx report fragment', () => {
    const tier = parseCostReport(COST_REPORT_HTML)
    expect(tier).toEqual({ name: 'Monthly cost $57.34', percentage: 0 })
  })

  test('should return null when the report carries no total cost', () => {
    expect(parseCostReport('<section><dl></dl></section>')).toBeNull()
  })

  test('should read an escaped sub-cent total cost as less than a cent', () => {
    const tier = parseCostReport(COST_REPORT_SUBCENT_HTML)
    expect(tier).toEqual({ name: 'Monthly cost <$0.01', percentage: 0 })
  })
})

describe('parseDashboardUsage', () => {
  test('should read spent, quota percentage and balance from the dashboard', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-01T00:00:00Z'))
    try {
      const result = parseDashboardUsage(DASHBOARD_USAGE_HTML)

      expect(result).not.toBeNull()
      expect(result?.status).toBe('ok')
      expect(result?.provider).toBe('ollama')

      // Spent $64.63 against "Refills to $60" -> ~108% of the quota.
      const spent = result?.tiers.find(t => t.name === 'Spent $64.63 / $60')
      expect(spent).toBeDefined()
      expect(spent?.percentage).toBeCloseTo(107.7, 0)

      // Remaining credits: $0.
      const balance = result?.tiers.find(t => t.name === 'Balance $0')
      expect(balance).toBeDefined()
      expect(balance?.percentage).toBe(0)

      expect(result?.overall_percentage).toBeCloseTo(107.72, 1)

      // Refill date: "December 11, 2026" -> ISO date + hours until refill.
      expect(result?.reset_date).toBe('2026-12-11T00:00:00.000Z')
      expect(result?.reset_in_hours).toBe(240)
    } finally {
      vi.useRealTimers()
    }
  })

  test('should return null when the dashboard carries no monthly credits block', () => {
    expect(parseDashboardUsage(DASHBOARD_NO_QUOTA_HTML)).toBeNull()
  })

  test('should read an escaped sub-cent spend without losing the quota', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-13T00:00:00Z'))
    try {
      const result = parseDashboardUsage(DASHBOARD_SUBCENT_HTML)

      expect(result).not.toBeNull()
      const spent = result?.tiers.find(t => t.name === 'Spent <$0.01 / $60')
      expect(spent).toBeDefined()
      expect(spent?.percentage).toBeCloseTo(0.017, 2)

      const balance = result?.tiers.find(t => t.name === 'Balance $60')
      expect(balance).toBeDefined()

      // Refill moved to January 11, 2027: ~29 days away.
      expect(result?.reset_date).toBe('2027-01-11T00:00:00.000Z')
      expect(result?.reset_in_hours).toBe(696)
    } finally {
      vi.useRealTimers()
    }
  })

  test('should return null for the WorkOS login page', () => {
    expect(parseDashboardUsage(LOGIN_PAGE_HTML)).toBeNull()
  })
})

describe('parseBillingPage', () => {
  test('should read the plan and the renewal date', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-01T00:00:00Z'))
    try {
      const info = parseBillingPage(BILLING_HTML)
      expect(info.plan).toBe('pro')
      expect(info.resetDate).toBe('2026-11-11T00:00:00.000Z')
      expect(info.resetInHours).toBe(240)
    } finally {
      vi.useRealTimers()
    }
  })

  // Regression: the live page writes "Renews on …" (capital R), which the
  // case-sensitive pattern used to miss, leaving the reset date null.
  test('should match the live "Renews on" wording', () => {
    const html = `<h2 id="billing-plan-title">Current plan: Pro</h2><p class="text-sm text-muted">Renews on December 11, 2026</p>`
    const info = parseBillingPage(html)
    expect(info.plan).toBe('pro')
    expect(info.resetDate).toBe('2026-12-11T00:00:00.000Z')
    expect(info.resetInHours).not.toBeNull()
  })

  test('should report no plan and no reset for a free account', () => {
    const info = parseBillingPage(BILLING_FREE_HTML)
    expect(info.plan).toBeNull()
    expect(info.resetDate).toBeNull()
    expect(info.resetInHours).toBeNull()
  })
})

describe('ollama scraper (real connection)', () => {
  // Use session cookie directly (from __Secure-session cookie)
  const sessionCookie = process.env.OLLAMA_SESSION_COOKIE

  const hasCredentials = Boolean(sessionCookie)

  const cookieHeader = sessionCookie?.startsWith('__Secure-session=')
    ? sessionCookie
    : `__Secure-session=${sessionCookie}`

  describe.skipIf(!hasCredentials)('with session cookie', () => {
    test('should fetch the settings shell with session cookie', async () => {
      const html = await fetchPage(OLLAMA_SETTINGS_URL, cookieHeader!)

      console.log('Settings page length:', html?.length || 0)
      expect(html).not.toBeNull()
      expect(html).toContain('Usage')
    })

    test('should scrape the dashboard quota from real pages', async () => {
      const dashboard = await fetchPage(OLLAMA_DASHBOARD_USAGE_URL, cookieHeader!)
      const billing = await fetchPage(OLLAMA_BILLING_URL, cookieHeader!)
      expect(dashboard).not.toBeNull()

      const usage = parseDashboardUsage(dashboard!)
      const billingInfo = billing ? parseBillingPage(billing) : null

      console.log('\n=== Ollama Usage Data ===')
      console.log('Plan:', billingInfo?.plan ?? 'unknown')
      console.log(
        'Tiers:',
        usage?.tiers.map(t => `${t.name} (${Math.round(t.percentage)}%)`).join(', ')
      )
      console.log('Reset at:', usage?.reset_date ?? billingInfo?.resetDate ?? 'none')
      console.log('=========================\n')

      // A Pro account has a monthly credits quota on the dashboard.
      expect(usage).not.toBeNull()
      expect(usage?.tiers.length).toBeGreaterThan(0)
    })

    test('should scrape the cost report and the billing plan from real pages', async () => {
      const settings = await fetchPage(OLLAMA_SETTINGS_URL, cookieHeader!)
      const report = await fetchPage(OLLAMA_COST_REPORT_URL, cookieHeader!)
      const billing = await fetchPage(OLLAMA_BILLING_URL, cookieHeader!)
      expect(settings).not.toBeNull()
      expect(report).not.toBeNull()

      const costTier = parseCostReport(report!)
      const billingInfo = billing ? parseBillingPage(billing) : null

      console.log('\n=== Ollama Usage Data ===')
      console.log('Plan:', billingInfo?.plan ?? 'unknown')
      console.log('Tier:', costTier?.name ?? 'none')
      console.log('Reset at:', billingInfo?.resetDate ?? 'none')
      console.log('=========================\n')

      expect(costTier).not.toBeNull()
      expect(billingInfo?.plan).toBeTruthy()
    })
  })

  describe.skipIf(hasCredentials)('without session cookie', () => {
    test('should skip tests when OLLAMA_SESSION_COOKIE is not set', () => {
      console.log('\nTo run real connection tests, set environment variable:')
      console.log('  export OLLAMA_SESSION_COOKIE=your-session-cookie-value')
      console.log('\nGet the __Secure-session cookie from your browser:')
      console.log('  1. Go to ollama.com/settings')
      console.log('  2. Open DevTools (F12) → Application → Cookies')
      console.log('  3. Copy the value of __Secure-session')
      expect(process.env.OLLAMA_SESSION_COOKIE).toBeUndefined()
    })
  })
})
