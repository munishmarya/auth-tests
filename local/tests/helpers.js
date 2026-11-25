// Shared helpers for the local e2e specs: stack env, seed ids, login states,
// API read-back. The local stack writes local/.stack/env and local/.stack/
// seed.json at `stack.sh up` time; the per-role Playwright storage states
// live in local/.auth/<role>.json. None of that is committed (git-ignored).

const { readFileSync } = require('fs')
const { dirname, join } = require('path')
const { expect } = require('@playwright/test')

const TESTS_DIR = dirname(__filename)
const LOCAL_DIR = dirname(TESTS_DIR)           // .../auth-tests/local

// parse local/.stack/env (WORK=, PORT=, PID=, ORIGIN=, ...)
function readStackEnv() {
  const env = {}
  for (const line of readFileSync(join(LOCAL_DIR, '.stack', 'env'), 'utf8').split('\n')) {
    const m = /^([A-Z_]+)=(.*)$/.exec(line)
    if (m) env[m[1]] = m[2]
  }
  if (!env.ORIGIN) throw new Error('local/.stack/env is missing ORIGIN - is the stack up?')
  return env
}

// the ids the seed created (local/.stack/seed.json)
function seed() {
  return JSON.parse(readFileSync(join(LOCAL_DIR, '.stack', 'seed.json'), 'utf8'))
}

// Playwright storageState file for a role (login state per role through
// test.use({ storageState: statePath('landlord') }))
function statePath(role) {
  return join(LOCAL_DIR, '.auth', `${role}.json`)
}

// storage state for "no one is logged in"
function loggedOutState() {
  return { cookies: [], origins: [] }
}

// the auth token of a seeded role, read out of its storage state (never
// logged, only attached to API read-back requests)
function tokenFor(role) {
  const state = JSON.parse(readFileSync(statePath(role), 'utf8'))
  const entry = state.origins?.[0]?.localStorage?.find(e => e.name === 'pocketbase_auth')
  if (!entry) throw new Error(`no pocketbase_auth entry in the ${role} storage state`)
  const parsed = JSON.parse(entry.value)
  if (!parsed.token) throw new Error(`no token in the ${role} storage state`)
  return parsed.token
}

// API read-back through the real HTTP API with a seeded role's token
async function apiGet(pathname, role) {
  const origin = readStackEnv().ORIGIN
  const res = await fetch(`${origin}${pathname}`, {
    headers: { Authorization: tokenFor(role) },
  })
  const json = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`GET ${pathname} -> ${res.status} (${JSON.stringify(json && json.message)})`)
  return json
}

// a fresh browser context logged in as `role` - for tests that need more than
// the file's own storageState (e.g. one test touching several roles).
// Config `use` options do not apply to manually created contexts, so the
// viewport + baseURL are passed explicitly to match the suite's device.
async function roleContext(browser, role) {
  return browser.newContext({
    storageState: statePath(role),
    baseURL: readStackEnv().ORIGIN,
    viewport: { width: 390, height: 844 },
  })
}

// the app's in-app Back button (FormLayout, ListLayout and the report pages
// all render it with class "back-btn")
const backButton = page => page.locator('button.back-btn')

// SPA fallback for the local stack, the same thing nginx's try_files does on
// the live server: a direct GET of a client-side route (e.g. /money) must
// serve index.html, but the local server's static route has no index
// fallback. Install in test.beforeEach. Only in-app paths are covered; /api/*
// and real files pass through untouched.
async function installSpaFallback(page) {
  const origin = readStackEnv().ORIGIN
  const indexResp = await page.request.get(`${origin}/`)
  const indexHtml = await indexResp.text()
  await page.route('**/*', async route => {
    const req = route.request()
    if (!req.isNavigationRequest()) return route.fallback()
    const url = new URL(req.url())
    if (url.origin !== origin || url.pathname === '/' || url.pathname.startsWith('/api/')) {
      return route.fallback()
    }
    const res = await route.fetch()
    if (res.status() === 404) {
      return route.fulfill({ body: indexHtml, contentType: 'text/html' })
    }
    return route.fulfill({ response: res })
  })
}

// walk the app's own navigation to '/' so Root resolves the role and the v3
// landing renders: on a fresh session that boots with a stored auth, Root /
// OwnerTabs / AdminTabs fire the SAME user_roles request and the SDK
// auto-cancels Root's (see app.spec.js header), so the app lands on the
// classic Dashboard. Deep-loading /help and pressing the app's own Back
// button exercises the app's real fallback navigation: Root remounts alone,
// its lookup succeeds, and the role's v3 landing screen renders.
// Returns { ctx, page }; the caller must ctx.close().
async function landOnHome(browser, role) {
  const ctx = await roleContext(browser, role)
  const page = await ctx.newPage()
  await installSpaFallback(page)
  await page.goto('/help')
  await page.getByRole('button', { name: '← Back' }).click()
  return { ctx, page }
}

// pick an option from a SearchableSelect (the combobox the app uses instead
// of native selects for data-driven lists)
async function pickSearchable(page, name, label) {
  const input = page.locator(`input[name="${name}"]`)
  await input.click()
  await page.locator(`[data-field="${name}"] li[role="option"]`, { hasText: label }).first().click()
  await expect(input).toHaveValue(label)
}

module.exports = {
  readStackEnv,
  seed,
  statePath,
  loggedOutState,
  tokenFor,
  apiGet,
  roleContext,
  backButton,
  installSpaFallback,
  landOnHome,
  pickSearchable,
}
