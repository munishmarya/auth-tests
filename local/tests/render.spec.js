// render.spec.js - the screenshot mode (PM_SHOT_DIR). Without PM_SHOT_DIR in
// the environment every test in this file skips and the run is exactly as
// before. With it set (a path relative to the repo, e.g. local/.shots/run1)
// each test writes TWO phone-width viewport PNGs of one screen - one at the
// top, one after scrolling to the bottom - never a full-page shot (a tall
// full-page shot downscales into an unreadable image). The pictures are for
// a person to LOOK at before a screen is deployed.
//
// Screens load logged-in through the same storage states the other specs use
// (landlord unless noted; Home through the deep-load + Back walk that A2 and
// A10 use, so the v3 landing renders). Every screen also asserts what A10 and
// A11 assert - no horizontal overflow at 390px, no uncaught pageerror - AFTER
// the screenshots are taken, so a red screen still leaves its pictures, and
// additionally that real content rendered (a blank 404 page must fail).

const { test, expect } = require('@playwright/test')
const { mkdirSync } = require('fs')
const { dirname, join, resolve } = require('path')
const { seed, statePath, installSpaFallback, landOnHome } = require('./helpers')

const LOCAL_DIR = join(dirname(__filename), '..')   // .../auth-tests/local
const REPO = dirname(LOCAL_DIR)                     // .../auth-tests

const SHOT_DIR = process.env.PM_SHOT_DIR
  ? resolve(REPO, process.env.PM_SHOT_DIR)
  : null

const S = seed()
const HUB = `/properties/${S.propertyId}/hub`

// slug of a path for the numbered extras: /help -> help,
// /transactions/new -> transactions-new
const slugOf = p =>
  p.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

// the fixed screens 01..07, then every PM_SHOT_PATHS extra (comma-separated,
// may be empty) numbered after 07, each as landlord. marker = what proves
// the real screen rendered (a blank 404 page must fail, see shoot()).
const SCREENS = [
  { n: '01', name: 'home', path: '/', viaHome: true, marker: p => p.getByRole('button', { name: '＋ Payment' }) },
  { n: '02', name: 'money', path: '/money', marker: p => p.locator('.journal-chips') },
  { n: '03', name: 'hub', path: HUB, marker: p => p.locator('.hub-chips') },
  { n: '04', name: 'income', path: '/income-statement', marker: p => p.locator('.report-table') },
  { n: '05', name: 'balance', path: '/balance-sheet', marker: p => p.getByText('Total Assets') },
  { n: '06', name: 'payment-form', path: '/payments/new', marker: p => p.locator('.form-card') },
  { n: '07', name: 'all-properties', path: '/', admin: true, viaHome: true, marker: p => p.locator('.apphead-title', { hasText: 'All properties' }) },
  ...(process.env.PM_SHOT_PATHS || '')
    .split(',')
    .map(p => p.trim())
    .filter(Boolean)
    .map((p, i) => ({ n: String(8 + i).padStart(2, '0'), name: slugOf(p), path: p })),
]

if (SHOT_DIR) mkdirSync(SHOT_DIR, { recursive: true })

// settle, then two viewport screenshots (top, bottom), then the A10/A11
// assertions - the shots come FIRST so they survive a red screen. `load`
// performs the navigation; the pageerror listener is attached before it runs.
async function shoot(s, page, load) {
  const errors = []
  page.on('pageerror', e => errors.push(String(e)))

  await load()
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(500)

  await page.screenshot({ path: join(SHOT_DIR, `${s.n}-${s.name}-top.png`) })
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await page.waitForTimeout(300)
  await page.screenshot({ path: join(SHOT_DIR, `${s.n}-${s.name}-bottom.png`) })

  const width = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(width, `horizontal overflow on ${s.path} (scrollWidth ${width} > 390)`)
    .toBeLessThanOrEqual(390)
  expect(errors, `uncaught page errors on ${s.path}`).toEqual([])

  // a screen the app cannot render must FAIL the test, never pass with
  // pictures of a blank page: the SPA fallback serves index.html for any
  // path, and a route the router does not match renders nothing at all -
  // blank, no pageerror, no overflow. Every real screen renders text, and
  // each fixed screen shows its own marker.
  const text = await page.evaluate(() => document.body.innerText.trim())
  expect(text.length, `no visible text on ${s.path} - a blank page?`).toBeGreaterThan(0)
  if (s.marker) await expect(s.marker(page), `screen marker on ${s.path}`).toBeVisible()
}

test.describe('render: landlord screens', () => {
  test.use({ storageState: statePath('landlord') })

  test.beforeEach(async ({ page }) => {
    await installSpaFallback(page)
  })

  for (const s of SCREENS.filter(x => !x.admin)) {
    test(`render ${s.n} ${s.name}`, async ({ page, browser }) => {
      test.skip(!SHOT_DIR, 'PM_SHOT_DIR is not set - the run stays exactly as before')

      if (s.viaHome) {
        // the walk A2/A10 use: deep-load /help, then the app's own Back, so
        // Root resolves the role and the v3 Home renders
        const { ctx, page: home } = await landOnHome(browser, 'landlord')
        try {
          await shoot(s, home, async () => {})
        } finally {
          await ctx.close()
        }
      } else {
        await shoot(s, page, () => page.goto(s.path, { waitUntil: 'networkidle' }))
      }
    })
  }
})

test.describe('render: admin screens', () => {
  test.use({ storageState: statePath('admin') })

  test('render 07 all-properties', async ({ browser }) => {
    test.skip(!SHOT_DIR, 'PM_SHOT_DIR is not set - the run stays exactly as before')
    const s = SCREENS.find(x => x.admin)
    const { ctx, page } = await landOnHome(browser, 'admin')
    try {
      await shoot(s, page, async () => {})
    } finally {
      await ctx.close()
    }
  })
})
