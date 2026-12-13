// nav.spec.js - cycle 1's navigation acceptance tests. They run on EVERY
// local run (local/playwright.config.js includes the whole local/tests dir;
// nothing reads PM_NAV any more).
//
// Scope in the URL + Back = real history back with a per-screen fallback was
// DEPLOYED to main in cycle 1 (auth-client a5ee20e), so these are expected to
// PASS on today's main. A failure is a finding about the app or the spec,
// not about the harness.

const { test, expect } = require('@playwright/test')
const {
  seed, statePath, installSpaFallback, landOnHome, pickSearchable,
} = require('./helpers')

const S = seed()
const HUB = `/properties/${S.propertyId}/hub`

test.beforeEach(async ({ page }) => {
  await installSpaFallback(page)
})

test.use({ storageState: statePath('landlord') })

// N1 Money: set property + chip -> open a journal row -> in-app Back ->
//     same URL, chip still active.
test('N1 Money journal row -> in-app Back -> same URL, chip active', async ({ page }) => {
  await page.goto('/money')
  await page.getByLabel('Property scope').selectOption({ label: S.propertyName })
  await page.locator('.journal-chips button', { hasText: 'Invoices' }).click()
  await expect(page).toHaveURL(/chip=invoice/)
  const scopedUrl = page.url()

  await page.locator('.jrow-click').first().click()
  await expect(page).toHaveURL(/\/transactions\//)
  await page.getByRole('button', { name: 'Back', exact: true }).click()

  await expect(page).toHaveURL(scopedUrl)
  await expect(page.locator('.journal-chips button', { hasText: 'Invoices' })).toHaveClass(/chip-active/)
})

// N2 The same trip with page.goBack().
test('N2 Money journal row -> page.goBack() -> same URL, chip active', async ({ page }) => {
  await page.goto('/money')
  await page.getByLabel('Property scope').selectOption({ label: S.propertyName })
  await page.locator('.journal-chips button', { hasText: 'Invoices' }).click()
  await expect(page).toHaveURL(/chip=invoice/)
  const scopedUrl = page.url()

  await page.locator('.jrow-click').first().click()
  await expect(page).toHaveURL(/\/transactions\//)
  await page.goBack()

  await expect(page).toHaveURL(scopedUrl)
  await expect(page.locator('.journal-chips button', { hasText: 'Invoices' })).toHaveClass(/chip-active/)
})

// N3 Hub Leases chip -> lease row -> Back -> Leases chip still active.
test('N3 Hub Leases -> lease row -> Back -> Leases chip active', async ({ page }) => {
  await page.goto(HUB)
  await page.locator('.hub-chips button', { hasText: 'Leases' }).click()
  await expect(page).toHaveURL(/section=leases/)
  const scopedUrl = page.url()

  await page.locator('.notice-item', { hasText: 'Ana Reyes' }).click()
  await expect(page).toHaveURL(/\/leases\//)
  await page.getByRole('button', { name: 'Back', exact: true }).click()

  await expect(page).toHaveURL(scopedUrl)
  await expect(page.locator('.hub-chips button', { hasText: 'Leases' })).toHaveClass(/chip-active/)
})

// N4 Hub "＋ Unit" -> that property is preselected.
test('N4 Hub ＋ Unit -> property preselected', async ({ page }) => {
  await page.goto(HUB)
  await page.getByRole('button', { name: '＋ Unit' }).click()
  await expect(page).toHaveURL(`/units/new?property=${S.propertyId}`)
  await expect(page.locator('input[name="property"]')).toHaveValue(S.propertyName)
})

// N5 Hub "＋ Lease" -> Back -> the hub.
test('N5 Hub ＋ Lease -> Back -> the hub', async ({ page }) => {
  await page.goto(`${HUB}?section=leases`)
  await page.getByRole('button', { name: '＋ Lease' }).click()
  await expect(page).toHaveURL('/leases/new')
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(page).toHaveURL(/\/hub\?section=leases/)
  await expect(page.locator('.apphead-title', { hasText: S.propertyName })).toBeVisible()
  await expect(page.locator('.hub-chips button', { hasText: 'Leases' })).toHaveClass(/chip-active/)
})

// N6 Income Statement -> drill a line -> open a row -> Back three times ->
//     lands where the report was opened from, scope intact.
test('N6 IS drill -> row -> Back x3 -> back to Money, scope intact', async ({ page }) => {
  await page.goto('/money')
  await page.getByLabel('Property scope').selectOption({ label: S.propertyName })
  await page.locator('.journal-chips button', { hasText: 'Invoices' }).click()
  await expect(page).toHaveURL(/chip=invoice/)
  const moneyUrl = page.url()

  // open the report from Money (the labelled Reports button in the header, or the old icon-only button)
  await page.locator('.apphead .new-btn, .apphead .avatar-btn').first().click()
  await expect(page.locator('h2:has-text("Income Statement"), .apphead-title:has-text("Reports")').first()).toBeVisible()
  await page.locator('.report-table .drill-link').first().click()
  await expect(page).toHaveURL('/transactions')
  await page.locator('.record-card').first().click()
  await expect(page).toHaveURL(/\/transactions\//)

  // Back three times: row -> drill list -> report -> Money
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(page).toHaveURL('/transactions')
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(page).toHaveURL(/income-statement/)
  await page.locator('.list-header .back-btn, .apphead-title .back-btn').first().click()

  await expect(page).toHaveURL(moneyUrl)
  await expect(page.locator('.journal-chips button', { hasText: 'Invoices' })).toHaveClass(/chip-active/)
})

// N7 Home -> "＋ Expense" -> Back -> Home.
test('N7 Home ＋ Expense -> Back -> Home', async ({ browser }) => {
  const { ctx, page } = await landOnHome(browser, 'landlord')
  await expect(page.getByRole('button', { name: '＋ Payment' })).toBeVisible()

  await page.getByRole('button', { name: '＋ Expense' }).click()
  await expect(page).toHaveURL(/\/transactions\/new\?expense=1/)
  await page.getByRole('button', { name: 'Back', exact: true }).click()

  await expect(page).toHaveURL('/')
  await expect(page.getByRole('button', { name: '＋ Payment' })).toBeVisible()
  await ctx.close()
})

// N8 Home avatar -> Account -> Back -> Home; Account -> Help -> Back -> Account.
test('N8 Home avatar -> Account -> Back -> Home; Account -> Help -> Back -> Account', async ({ browser }) => {
  const { ctx, page } = await landOnHome(browser, 'landlord')
  await expect(page.getByRole('button', { name: '＋ Payment' })).toBeVisible()

  // The Account title and its Back button: the old header (an h2 and a "← Back"
  // button) or the v3 header (.apphead-title and a ◀ button with aria-label
  // "Back") - both forms exist on live branches, so N8 accepts either.
  const accountTitle = page.locator('h2:has-text("Account"), .apphead-title:has-text("Account")').first()
  const accountBack = page.locator('button.back-btn').first()

  await page.locator('.avatar-btn').click()
  await expect(accountTitle).toBeVisible()
  await accountBack.click()
  await expect(page).toHaveURL('/')
  await expect(page.getByRole('button', { name: '＋ Payment' })).toBeVisible()

  await page.locator('.avatar-btn').click()
  await expect(accountTitle).toBeVisible()
  await page.getByRole('button', { name: 'Help & Guide' }).click()
  await expect(page.getByRole('heading', { name: 'Help & Guide' })).toBeVisible()
  await page.getByRole('button', { name: '← Back' }).click()
  await expect(page).toHaveURL('/account')
  await expect(accountTitle).toBeVisible()
  await ctx.close()
})

// N9 Money "＋ Expense", save -> lands on Money.
test('N9 Money ＋ Expense, save -> lands on Money', async ({ page }) => {
  await page.goto('/money')
  await page.getByRole('button', { name: '＋ Expense' }).click()
  await expect(page).toHaveURL('/transactions/new?expense=1')

  // cash expense: property, category, amount, remarks (date prefilled)
  await pickSearchable(page, 'property', S.propertyName)
  await pickSearchable(page, 'expense_account', 'Cleaning')
  await page.getByPlaceholder('0').fill('500')
  await page.locator('textarea').fill('Nav test expense')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.locator('.success', { hasText: 'Transaction created.' })).toBeVisible()

  // save success behaves like Back: the user returns to Money
  await expect(page).toHaveURL(/\/money/, { timeout: 15000 })
  await expect(page.locator('.apphead-title', { hasText: 'Money' })).toBeVisible()
})
