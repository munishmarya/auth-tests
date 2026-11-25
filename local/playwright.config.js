// Playwright config for the LOCAL throwaway stack ONLY.
//
// This config never points anywhere but localhost. It reads the origin from
// local/.stack/env (written by local/stack.sh up) and expects the stack to be
// up - `npm run test:local` (local/run.mjs) handles that.
//
// nav.spec.js (cycle 1's navigation acceptance tests) runs only when PM_NAV=1
// is set.
//
// SAFETY: never run `npx playwright test` without `-c local/playwright.config.js`
// - the repo-root playwright.config.js points at the LIVE test server.

const { defineConfig, devices } = require('@playwright/test')
const fs = require('fs')
const path = require('path')

const envFile = path.join(__dirname, '.stack', 'env')
if (!fs.existsSync(envFile)) {
  throw new Error(
    'local/.stack/env is missing - the local stack is not up. ' +
    'Run `npm run test:local` (preferred) or `bash local/stack.sh up` first.'
  )
}
const env = {}
for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
  const m = /^([A-Z_]+)=(.*)$/.exec(line)
  if (m) env[m[1]] = m[2]
}

module.exports = defineConfig({
  testDir: './tests',
  // nav acceptance tests only run when explicitly asked for (PM_NAV=1)
  testIgnore: process.env.PM_NAV === '1' ? [] : [/nav\.spec\.js$/],

  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 30 * 1000,
  expect: { timeout: 10 * 1000 },
  reporter: 'list',

  use: {
    baseURL: env.ORIGIN,
    ...devices['Desktop Chrome'],
    // the v3 app's target width (mobile PWA)
    viewport: { width: 390, height: 844 },
  },
})
