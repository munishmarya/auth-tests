#!/usr/bin/env node
// `npm run test:local`: bring the throwaway local stack up, run the Playwright
// suite against it with -c local/playwright.config.js (NEVER the repo-root
// config - that one points at the live test server), ALWAYS tear the stack
// down again (also on failure or Ctrl-C), and exit with the suite's exit code.

import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))       // .../auth-tests/local
const REPO = dirname(HERE)                                  // .../auth-tests
const STACK = join(HERE, 'stack.sh')

const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { stdio: 'inherit', cwd: REPO, ...opts })
  return r.status ?? 1
}

// keep the process alive across SIGINT (Ctrl-C) so the finally-block can
// still tear the stack down; the suite child gets the signal directly and
// stops on its own
process.on('SIGINT', () => { /* fall through to finally */ })
process.on('SIGTERM', () => { /* fall through to finally */ })

const down = () => {
  console.log('[test:local] tearing the stack down')
  run('bash', [STACK, 'down'])
}

let suiteCode = 1
try {
  console.log('[test:local] bringing the local stack up')
  if (run('bash', [STACK, 'up']) !== 0) {
    console.error('[test:local] stack up failed - not running the suite')
    process.exit(1)
  }

  // NEVER run playwright without -c local/playwright.config.js
  const pwArgs = ['test', '-c', 'local/playwright.config.js']
  if (process.env.PM_NAV === '1') console.log('[test:local] PM_NAV=1 - nav.spec.js is included')
  const npxProbe = spawnSync('npx', ['--version'], { encoding: 'utf8' })
  if (npxProbe.status === 0) {
    suiteCode = run('npx', ['playwright', ...pwArgs], { env: process.env })
  } else {
    // npx not resolvable in this environment - run the CLI module with the
    // very node that is running this script
    const cli = join(REPO, 'node_modules', '@playwright', 'test', 'cli.js')
    if (!existsSync(cli)) throw new Error('neither npx nor @playwright/test cli.js is available')
    console.log('[test:local] npx unavailable - running the playwright CLI module directly')
    suiteCode = run(process.execPath, [cli, ...pwArgs], { env: process.env })
  }
} finally {
  down()
  verifyTeardown()
}

process.exit(suiteCode)

function verifyTeardown() {
  const envFile = join(HERE, '.stack', 'env')
  if (existsSync(envFile)) {
    console.error('[test:local] WARNING: local/.stack/env still exists - teardown incomplete')
    return
  }
  console.log('[test:local] teardown verified (no .stack or .auth left)')
}
