# Local end-to-end suite (throwaway stack)

`npm run test:local` builds a THROWAWAY copy of the whole app on this machine,
runs the Playwright suite against it, tears everything down, and exits with
the suite's result. No human login, no live server, no leftover state.

What one run does:

1. `local/stack.sh up` exports the COMMITTED trees of auth-server and
   auth-client with `git archive` (a dirty working tree in another session
   cannot leak in), builds the server binary (`go build`) and the client
   (`npm run build`), and starts the server out of a fresh temp dir
   (`mktemp -d /tmp/pm-e2e-XXXXXX`): empty `pb_data`, `pb_public` from the
   built client, `--http=127.0.0.1:$PORT`.
2. A superuser for that throwaway database is created with a random password
   that lives only inside the temp dir (never printed, never committed).
3. `local/seed.mjs` seeds five users (one per role, random passwords,
   verified) + their role links, landlord demo data (Philippines property,
   two units, tenant, ACTIVE accrual-engine lease, one OPEN 15000 rent
   invoice, one paid invoice with its payment receipt), and writes the
   Playwright login states to `local/.auth/` (git-ignored).
4. `npx playwright test -c local/playwright.config.js` runs the whole suite
   (`local/tests/`), including the cycle-1 navigation acceptance tests, which
   run always. The stack's origin comes from `local/.stack/env`.
5. `local/stack.sh down` always runs afterwards (also on failure or Ctrl-C):
   the server is stopped by pid (port as fallback), and the temp dir,
   `local/.auth/` and `local/.stack/` are deleted. Safe to call twice.

## Run it

    npm run test:local

The whole run should take about 1-2 minutes (two Go/Node builds + ~40 s of
tests). Use `bash local/stack.sh status` to see whether a stack is up, and
`bash local/stack.sh up` / `down` to hold one for debugging (bring it down
afterwards; a stop never leaves it running).

## Environment variables

| Variable        | Default | Meaning                                              |
|-----------------|---------|------------------------------------------------------|
| `PM_SERVER_REF` | `main`  | auth-server ref (branch, tag or sha) built and run   |
| `PM_CLIENT_REF` | `main`  | auth-client ref built and served                     |
| `PM_PORT`       | `8090`  | local port (must be free; the client build gets `VITE_PB_URL` pointed at it when not 8090) |
| `PM_SHOT_DIR`   | unset   | write phone-width PNG renders of the main screens into this repo-relative path, e.g. `local/.shots/run1` (see below) |
| `PM_SHOT_PATHS` | empty   | extra paths to shoot with `PM_SHOT_DIR`, comma-separated, e.g. `/help,/account` (each as landlord) |

To test a branch under review:

    PM_CLIENT_REF=feature/v3-something PM_SERVER_REF=main npm run test:local

Everything is exported from git, so the branch must be committed (or use a
sha). To iterate quickly while writing tests:

    bash local/stack.sh up          # holds the stack up
    npx playwright test -c local/playwright.config.js [-g A6]
    bash local/stack.sh down        # ALWAYS, when done

## Screenshots for a person (PM_SHOT_DIR)

Set `PM_SHOT_DIR` to a repo-relative path and the run ALSO writes phone-width
(390 x 844) PNG renders of the main screens - Home, Money, the property hub,
Income Statement, Balance Sheet, the payment form, the admin All-properties
screen - plus every extra path in `PM_SHOT_PATHS` (comma-separated). Each
screen gets two viewport shots, `<nn>-<slug>-top.png` and
`<nn>-<slug>-bottom.png`: one at the top, one after scrolling to the bottom -
never one tall full-page shot, which downscales into an unreadable image.

The pictures are for a PERSON to look at before a screen is deployed; the
suite does not compare images (each screen still asserts no horizontal
overflow and no page errors, the same checks A10/A11 make). The directory is
created when missing; nothing under `local/.shots/` is ever committed.

    PM_SHOT_DIR=local/.shots/run1 PM_SHOT_PATHS=/help npm run test:local

## Files

- `local/stack.sh` - up / down / status for the throwaway stack
- `local/seed.mjs` - users, roles, demo data, login states (no dependencies)
- `local/playwright.config.js` - the LOCAL config (baseURL from the env file)
- `local/run.mjs` - `npm run test:local`: up, suite, ALWAYS down, suite's exit code
- `local/tests/app.spec.js` - the golden-path suite (A1..A11)
- `local/tests/nav.spec.js` - cycle-1 navigation acceptance (runs on every run)
- `local/tests/render.spec.js` - the screenshot mode (skipped without `PM_SHOT_DIR`)
- `local/tests/helpers.js` - login states, seed ids, API read-back, SPA fallback
- `local/.auth/`, `local/.stack/` - runtime only, git-ignored, deleted on down

## Known red test

A3 (tab bar) fails on today's app because three components request the user's
role at the same moment and the PocketBase client cancels the earlier requests
(tracked in the ladder as M6). The harness is not at fault. Remove this
section when A3 passes.

## Safety rules

- NEVER run `npx playwright test` without `-c local/playwright.config.js`:
  the repo-root `playwright.config.js` belongs to the LEGACY suite in
  `tests/`, which runs against the LIVE test server, takes a backup over
  SSH and needs interactive OTP. Do not confuse the two; the legacy suite is
  untouched and still ask-first.
- The local stack never talks to anything but localhost/127.0.0.1.
- The stack stops its server by pid; the port-kill fallback only ever kills
  port owners whose working directory is inside its own `/tmp/pm-e2e-*` temp
  dir — a process the harness did not start (a dev stack, or something that
  grabbed the port mid-build) is never killed.
- Nothing from `pb_data*` folders inside the repos is ever opened.
- The throwaway database is created fresh on every `up` and deleted on every
  `down`; its superuser password is random, stored only in the temp dir.
