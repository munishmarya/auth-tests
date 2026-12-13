// app.spec.js - the golden-path suite against the throwaway LOCAL stack.
// One test per work-order line (A1..A11). Runs on the stack's origin only
// (local/playwright.config.js, which reads local/.stack/env); the legacy
// suite in tests/ against the LIVE test server is a different thing.
//
// Session shape (verified against auth-client a5ee20e): a fresh browser
// session that boots with a stored PocketBase auth lands on the classic
// Dashboard, because Root/OwnerTabs/AdminTabs all fire the SAME user_roles
// request on mount and the PocketBase SDK auto-cancels the earlier ones
// (3 aborted + 1 late winner, all in the cold-load probe). The v3 role
// screens become reachable again as soon as Root remounts without
// concurrent duplicates - which is what every real in-app navigation back
// to '/' does. A2 and A10/A11 use that path (deep load + the app's own
// Back button) to assert each role's v3 landing.
//
// A3 (tab bar) is asserted exactly as written: on today's main the tab bar
// never renders in a fresh session (OwnerTabs' lookup is one of the aborted
// ones and its effect never re-runs), so A3 runs red as a real app finding -
// see the DEVIATIONS section of the build report.

const { test, expect } = require('@playwright/test')
const {
  seed, statePath, loggedOutState, apiGet, roleContext,
  readStackEnv, installSpaFallback, landOnHome,
} = require('./helpers')

const S = seed()
const HUB = `/properties/${S.propertyId}/hub`

test.beforeEach(async ({ page }) => {
  await installSpaFallback(page)
})

// ---------------------------------------------------------------- A1 ----
test.describe('logged out', () => {
  test.use({ storageState: loggedOutState() })

  test('A1 Logged-out visit shows the login page', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByText('Sign in to continue')).toBeVisible()
    await expect(page).toHaveURL('/')
  })
})

// ------------------------------------------------------------- A2..A8 --
test.describe('landlord', () => {
  test.use({ storageState: statePath('landlord') })

  test('A2 Landlord lands on Home; admin on All properties; tenant lands without a page error', async ({ browser }) => {
    // landlord -> v3 Home
    let { ctx, page } = await landOnHome(browser, 'landlord')
    await expect(page.getByRole('button', { name: '＋ Payment' })).toBeVisible()
    await ctx.close()

    // admin -> v3 "All properties" dashboard
    ;({ ctx, page } = await landOnHome(browser, 'admin'))
    await expect(page.locator('.apphead-title', { hasText: 'All properties' })).toBeVisible()
    await ctx.close()

    // tenant -> classic Dashboard, no page error
    ctx = await roleContext(browser, 'tenant')
    page = await ctx.newPage()
    await installSpaFallback(page)
    const errors = []
    page.on('pageerror', e => errors.push(String(e)))
    await page.goto('/')
    await expect(page.getByText('Welcome back')).toBeVisible()
    expect(errors, 'page errors on the tenant landing').toEqual([])
    await ctx.close()
  })

  test('A3 Tab bar: Home -> Money -> Properties; the active tab follows', async ({ browser }) => {
    const { ctx, page } = await landOnHome(browser, 'landlord')
    await expect(page.getByRole('button', { name: '＋ Payment' })).toBeVisible()

    // no exact match: the tab buttons' accessible names carry their emoji icons
    await page.getByRole('button', { name: 'Home' }).click()
    await expect(page.getByRole('button', { name: 'Home' })).toHaveAttribute('aria-current', 'page')

    await page.getByRole('button', { name: 'Money' }).click()
    await expect(page).toHaveURL('/money')
    await expect(page.locator('.apphead-title', { hasText: 'Money' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Money' })).toHaveAttribute('aria-current', 'page')

    await page.getByRole('button', { name: 'Properties' }).click()
    await expect(page).toHaveURL('/properties')
    await expect(page.locator('.apphead-title', { hasText: 'Properties' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Properties' })).toHaveAttribute('aria-current', 'page')
    await ctx.close()
  })

  test('A4 Money: property and month selects and the chips render; choosing a property changes the scope label', async ({ page }) => {
    await page.goto('/money')

    const propertySelect = page.getByLabel('Property scope')
    await expect(propertySelect).toBeVisible()
    await expect(propertySelect.locator('option', { hasText: S.propertyName })).toHaveCount(1)
    await expect(page.getByLabel('Month')).toBeVisible()

    for (const label of ['All', 'Accruals', 'Invoices', 'Payments', 'Expenses']) {
      await expect(page.locator('.journal-chips button', { hasText: label })).toBeVisible()
    }

    // default scope label, then the scoped one after choosing the property
    await expect(page.locator('.apphead-ctx')).toContainText('All properties')
    await propertySelect.selectOption({ label: S.propertyName })
    await expect(page.locator('.apphead-ctx')).toContainText(S.propertyName)
  })

  test('A5 Property hub opens from Properties; the five chips switch sections', async ({ page }) => {
    await page.goto('/properties')
    await page.locator('.record-card', { hasText: S.propertyName }).click()
    await expect(page).toHaveURL(new RegExp(HUB.replace(/\//g, '\\/')))

    const chips = page.locator('.hub-chips button')
    await expect(chips).toHaveCount(5)

    // each chip activates itself and shows its section
    const sections = [
      ['Units', 'Units · 2'],
      ['Leases', 'Leases · 1'],
      ['People', 'Tenants · 1'],
      ['Money', 'This month'],
      ['Settings', 'Settings'],
    ]
    for (const [chip, marker] of sections) {
      await page.locator('.hub-chips button', { hasText: chip }).click()
      await expect(page.locator('.hub-chips button', { hasText: chip })).toHaveClass(/chip-active/)
      // the section title, not the chip (both carry the section name)
      await expect(page.locator('.notice-section-title', { hasText: marker })).toBeVisible()
    }
  })

  test('A6 Payment form from Money: amount prefilled with the open total; pay 5000 -> Posted + invoice no longer fully open', async ({ page }) => {
    // the open total right now (15000.00 on a fresh stack; read-back-driven so
    // the test also holds if a stack ever sees two suite runs)
    const before = await apiGet(`/api/collections/transactions/records/${S.openInvoiceId}`, 'landlord')
    const openCents = Math.round(before.amount * 100) - Math.round((before.settled_amount || 0) * 100)
    const expected = `${Math.trunc(openCents / 100).toLocaleString('en-IN')}.${String(Math.abs(openCents % 100)).padStart(2, '0')}`

    await page.goto('/payments/new')

    // pick the tenant -> open invoices load -> amount prefilled with the open total
    const tenantInput = page.locator('input[name="tenant"]')
    await tenantInput.click()
    await page.locator('[data-field="tenant"] li[role="option"]', { hasText: 'Ana Reyes' }).click()
    const amount = page.getByPlaceholder('2,050')
    await expect(amount).toHaveValue(expected)

    // pay 5000 of it
    await amount.fill('5000')
    await expect(amount).toHaveValue('5,000')
    await page.getByRole('button', { name: 'Save payment' }).click()
    await expect(page.locator('.success', { hasText: 'Posted' })).toBeVisible()

    // read-back through the API: the invoice took the 5000 and is no longer
    // fully open (partially paid on a fresh stack: 5000 of 15000)
    const tx = await apiGet(`/api/collections/transactions/records/${S.openInvoiceId}`, 'landlord')
    expect(Math.round(tx.settled_amount)).toBe(Math.round(before.settled_amount || 0) + 5000)
    expect(tx.status).not.toBe('sent')
    expect(['partially_paid', 'paid']).toContain(tx.status)
  })

  test('A7 Income Statement renders numbers; Balance Sheet renders', async ({ page }) => {
    await page.goto('/income-statement')
    // the report title: the old header (an h2) or the v3 Reports header (.apphead-title) - both exist on live branches
    await expect(page.locator('h2:has-text("Income Statement"), .apphead-title:has-text("Reports")').first()).toBeVisible()
    await expect(page.locator('.report-table')).toBeVisible()
    await expect(page.getByText('Total Income')).toBeVisible()
    // at least one report cell renders a number (the seeded open invoice puts
    // 15,000.00 on the Rent Income line)
    const firstNumber = page.locator('.report-table .drill-link').first()
    await expect(firstNumber).toBeVisible()
    await expect(firstNumber).toHaveText(/\d/)

    await page.goto('/balance-sheet')
    await expect(page.locator('h2:has-text("Balance Sheet"), .apphead-title:has-text("Reports")').first()).toBeVisible()
    await expect(page.getByText('Total Assets')).toBeVisible()
  })

  test('A8 Account and Help render for the landlord', async ({ page }) => {
    await page.goto('/account')
    // the Account title: the old header (an h2) or the v3 header (.apphead-title) - both exist on live branches
    await expect(page.locator('h2:has-text("Account"), .apphead-title:has-text("Account")').first()).toBeVisible()
    await expect(page.getByText(S.users.landlord.email)).toBeVisible()

    await page.goto('/help')
    await expect(page.getByRole('heading', { name: 'Help & Guide' })).toBeVisible()
  })
})

// --------------------------------------------------------------- A9 ----
test.describe('admin', () => {
  test.use({ storageState: statePath('admin') })

  test('A9 Admin creates a property through the form', async ({ page }) => {
    const name = `E2E Admin Property ${Date.now() % 100000}`
    await page.goto('/properties/new')

    await page.locator('input[name="name"]').fill(name)
    await page.locator('input[name="address"]').fill('5 Rizal Avenue')
    await page.locator('input[name="city"]').fill('Cagayan de Oro')
    await page.locator('select[name="country"]').selectOption('Philippines')
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.locator('.success', { hasText: 'Property added.' })).toBeVisible()

    // read-back through the API: the property exists
    const list = await apiGet(
      `/api/collections/properties/records?filter=${encodeURIComponent(`name="${name}"`)}`,
      'admin'
    )
    expect(list.items).toHaveLength(1)
    expect(list.items[0].country).toBe('Philippines')
  })
})

// ------------------------------------------------------------ A10/A11 --
test.describe('landlord, layout health', () => {
  test.use({ storageState: statePath('landlord') })

  test('A10 No horizontal overflow at 390px on Home, Money, the hub, the payment form and the Income Statement', async ({ browser, page }) => {
    // Home first (the deep-load + Back walk - see the file header)
    const { ctx, page: homePage } = await landOnHome(browser, 'landlord')
    await expect(homePage.getByRole('button', { name: '＋ Payment' })).toBeVisible()
    const homeWidth = await homePage.evaluate(() => document.documentElement.scrollWidth)
    expect(homeWidth, 'scrollWidth on Home').toBeLessThanOrEqual(390)
    await ctx.close()

    const screens = [
      ['/money', page.locator('.journal-chips')],
      [HUB, page.locator('.hub-chips')],
      ['/payments/new', page.locator('.form-card')],
      ['/income-statement', page.locator('.report-table')],
    ]
    for (const [path, ready] of screens) {
      await page.goto(path)
      await expect(ready).toBeVisible()
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth)
      expect(scrollWidth, `scrollWidth on ${path}`).toBeLessThanOrEqual(390)
    }
  })

  test('A11 No uncaught page errors on the screens above', async ({ browser, page }) => {
    const errors = []

    // logged-out login page
    let ctx = await browser.newContext({
      storageState: loggedOutState(),
      baseURL: readStackEnv().ORIGIN,
      viewport: { width: 390, height: 844 },
    })
    let p = await ctx.newPage()
    await installSpaFallback(p)
    p.on('pageerror', e => errors.push(`login: ${e}`))
    await p.goto('/')
    await expect(p.getByText('Sign in to continue')).toBeVisible()
    await ctx.close()

    // landlord screens (Home via the deep-load + Back walk, the rest direct)
    ;({ ctx, page: p } = await landOnHome(browser, 'landlord'))
    p.on('pageerror', e => errors.push(`home: ${e}`))
    await expect(p.getByRole('button', { name: '＋ Payment' })).toBeVisible()
    await ctx.close()

    page.on('pageerror', e => errors.push(`landlord: ${e}`))
    const landlordScreens = [
      ['/money', page.locator('.journal-chips')],
      [HUB, page.locator('.hub-chips')],
      ['/payments/new', page.locator('.form-card')],
      ['/income-statement', page.locator('.report-table')],
      ['/balance-sheet', page.getByText('Total Assets')],
      ['/account', page.locator('h2:has-text("Account"), .apphead-title:has-text("Account")').first()],
      ['/help', page.getByRole('heading', { name: 'Help & Guide' })],
    ]
    for (const [path, ready] of landlordScreens) {
      await page.goto(path)
      await expect(ready).toBeVisible()
    }

    // admin screens (landing via the same walk + the property form)
    ;({ ctx, page: p } = await landOnHome(browser, 'admin'))
    p.on('pageerror', e => errors.push(`admin: ${e}`))
    await expect(p.locator('.apphead-title', { hasText: 'All properties' })).toBeVisible()
    await p.goto('/properties/new')
    await expect(p.locator('.form-card')).toBeVisible()
    await ctx.close()

    // tenant landing
    ctx = await roleContext(browser, 'tenant')
    p = await ctx.newPage()
    await installSpaFallback(p)
    p.on('pageerror', e => errors.push(`tenant: ${e}`))
    await p.goto('/')
    await expect(p.getByText('Welcome back')).toBeVisible()
    await ctx.close()

    expect(errors, 'uncaught page errors').toEqual([])
  })
})
