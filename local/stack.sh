#!/usr/bin/env bash
# Throwaway LOCAL e2e stack for the Property Manager Playwright suite.
#
#   bash local/stack.sh up       build + start everything, seed it
#   bash local/stack.sh down     stop + delete everything (safe to call twice)
#   bash local/stack.sh status   is it up, on what origin
#
# Everything lives in a fresh temp dir (/tmp/pm-e2e-XXXXXX) that is deleted on
# down. The throwaway database's superuser password is generated at run time
# and written only inside that temp dir - never printed, never committed.
# Server and client are built from COMMITTED trees (git archive), so dirty
# working trees in other sessions cannot leak in.
#
# SAFETY: this stack never talks to anything but localhost. The legacy suite
# in tests/ runs against the LIVE test server - never confuse the two, and
# never run `npx playwright test` without `-c local/playwright.config.js`.

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"   # .../auth-tests/local
STACK_DIR="$HERE/.stack"
ENV_FILE="$STACK_DIR/env"
AUTH_DIR="$HERE/.auth"

SERVER_REPO="${PM_SERVER_REPO:-/home/munis/projects/auth-server}"
CLIENT_REPO="${PM_CLIENT_REPO:-/home/munis/projects/auth-client}"
SERVER_REF="${PM_SERVER_REF:-main}"
CLIENT_REF="${PM_CLIENT_REF:-main}"
PORT="${PM_PORT:-8090}"
ORIGIN="http://localhost:$PORT"

log() { printf '[stack] %s\n' "$*"; }
die() { printf '[stack] ERROR: %s\n' "$*" >&2; exit 1; }

# Kill only port owners this stack started: a process whose working directory
# is inside one of our /tmp/pm-e2e-* temp dirs (the server runs with cwd
# $WORK). The kill-by-port fallback must never reach a process the harness
# did not start - a dev stack, or a process that grabbed PM_PORT during our
# build after the port-free check.
kill_stack_port() {
  local port="$1" owners pid cwd
  owners="$(fuser "$port/tcp" 2>/dev/null || true)"
  for pid in $owners; do
    cwd="$(readlink "/proc/$pid/cwd" 2>/dev/null || true)"
    case "$cwd" in
      /tmp/pm-e2e-*) kill -9 "$pid" 2>/dev/null || true ;;
      *) log "refusing to kill pid $pid on port $port (cwd ${cwd:-unreadable}) - not a stack process" ;;
    esac
  done
}

# ---------------------------------------------------------------- up ----
up() {
  if [ -f "$ENV_FILE" ]; then
    # shellcheck disable=SC1090
    . "$ENV_FILE"
    if [ -n "${PID:-}" ] && kill -0 "$PID" 2>/dev/null; then
      die "a stack is already up (pid $PID, origin ${ORIGIN:-?}). Run 'bash local/stack.sh down' first."
    fi
  fi
  if fuser "$PORT/tcp" >/dev/null 2>&1; then
    die "port $PORT is already in use by another process; refusing to start (override with PM_PORT)."
  fi

  # node 22 via nvm for the client build and the seed step (a plain bash -lc
  # does not load nvm, so this script has to do it itself)
  if [ -f "$HOME/.nvm/nvm.sh" ]; then
    # shellcheck disable=SC1091
    source "$HOME/.nvm/nvm.sh" >/dev/null 2>&1 || true
    nvm use 22 >/dev/null 2>&1 || true
  fi
  command -v node >/dev/null 2>&1 || die "node is not on PATH"
  command -v npm  >/dev/null 2>&1 || die "npm is not on PATH"
  command -v go   >/dev/null 2>&1 || die "go is not on PATH"

  WORK="$(mktemp -d /tmp/pm-e2e-XXXXXX)"
  PID=""

  abort_up() {
    if [ -n "$PID" ]; then kill "$PID" 2>/dev/null || true; fi
    kill_stack_port "$PORT"
    rm -rf "$WORK"
    rm -rf "$STACK_DIR"
    # the seed may already have written live login states when up failed:
    # stale tokens must never survive a failed start
    rm -rf "$AUTH_DIR"
  }
  trap abort_up EXIT

  log "work dir: $WORK"

  # server binary from a committed tree
  mkdir -p "$WORK/server"
  git -C "$SERVER_REPO" archive "$SERVER_REF" | tar -x -C "$WORK/server" \
    || die "git archive of auth-server ref '$SERVER_REF' failed"
  log "building auth-server @ $SERVER_REF"
  (cd "$WORK/server" && go build -o "$WORK/auth-server" .) \
    || die "go build of auth-server failed"

  # client from a committed tree (node_modules is not in git - copy it)
  mkdir -p "$WORK/client"
  git -C "$CLIENT_REPO" archive "$CLIENT_REF" | tar -x -C "$WORK/client" \
    || die "git archive of auth-client ref '$CLIENT_REF' failed"
  cp -a "$CLIENT_REPO/node_modules" "$WORK/client/node_modules" \
    || die "copying auth-client/node_modules failed"
  # Build with NO VITE_PB_URL in the environment: the committed .env pins the
  # client to http://localhost:8090, which is the same origin it is served
  # from. A non-default PM_PORT cannot be covered by that .env value, so only
  # then is VITE_PB_URL passed explicitly (= the stack's own origin).
  if [ "$PORT" = "8090" ]; then
    log "building auth-client @ $CLIENT_REF (no VITE_PB_URL -> defaults to $ORIGIN)"
    (cd "$WORK/client" && env -u VITE_PB_URL npm run build) \
      || die "client build failed"
  else
    log "building auth-client @ $CLIENT_REF (VITE_PB_URL=$ORIGIN - non-default PM_PORT)"
    (cd "$WORK/client" && env VITE_PB_URL="$ORIGIN" npm run build) \
      || die "client build failed"
  fi
  mkdir -p "$WORK/pb_public"
  cp -a "$WORK/client/dist/." "$WORK/pb_public/"

  # start the server from inside $WORK: it serves ./pb_public and uses ./pb_data
  # relative to its working directory. --dir is always passed explicitly: the
  # default data dir resolves against the CURRENT directory, so a bare run
  # could create a pb_data wherever the caller happens to stand.
  # setsid detaches the server into its own session so it survives the exit
  # of the shell that ran `stack.sh up` (without it, the server silently dies
  # with the launching wsl.exe/bash session).
  #
  # A first boot with no superuser makes PocketBase open its superuser-install
  # URL in the default browser (osutils.LaunchURL -> xdg-open; PocketBase has
  # no switch for it). This stack always boots that way - its superuser is
  # created right after the health check - so on a desktop with WSLg every run
  # popped a browser window onto the screen. A no-op xdg-open, first in the
  # server's PATH, keeps the whole run headless.
  mkdir -p "$WORK/nobrowser"
  printf '#!/bin/sh\nexit 0\n' > "$WORK/nobrowser/xdg-open"
  chmod +x "$WORK/nobrowser/xdg-open"
  log "starting server on 127.0.0.1:$PORT"
  ( cd "$WORK" && exec setsid env PATH="$WORK/nobrowser:$PATH" APP_URL="$ORIGIN" "$WORK/auth-server" \
      serve --http="127.0.0.1:$PORT" --dir="$WORK/pb_data" \
    ) > "$WORK/server.log" 2>&1 < /dev/null &
  PID=$!

  mkdir -p "$STACK_DIR"
  {
    echo "WORK=$WORK"
    echo "PORT=$PORT"
    echo "PID=$PID"
    echo "ORIGIN=$ORIGIN"
    echo "SERVER_REF=$SERVER_REF"
    echo "CLIENT_REF=$CLIENT_REF"
  } > "$ENV_FILE"

  healthy=""
  for _ in $(seq 1 30); do
    if ! kill -0 "$PID" 2>/dev/null; then break; fi
    # --max-time 2: a port held by something that accepts TCP but never
    # answers (not an HTTP server) must not hang the wait forever - the
    # "within 30 s" below has to hold even then
    code="$(curl -s --max-time 2 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/api/health" || true)"
    if [ "$code" = "200" ]; then healthy="1"; break; fi
    sleep 1
  done
  if [ -z "$healthy" ]; then
    log "last 40 lines of $WORK/server.log:"
    tail -n 40 "$WORK/server.log" >&2 || true
    die "server did not answer /api/health with 200 within 30 s"
  fi
  log "server healthy at $ORIGIN (migrations applied)"

  # superuser for the throwaway database: random password, stored ONLY in the
  # temp dir, never printed. Syntax verified on this PocketBase 0.38 build:
  #   auth-server superuser upsert [--dir=...] <email> <password>
  SU_EMAIL="pm-e2e-$(date +%s%N)@local.test"
  # 24 hex chars from 12 random bytes. Deliberately NOT `tr | head` off
  # /dev/urandom: head closing the pipe early would SIGPIPE tr and, with
  # pipefail, kill this script (exit 141). od reads a fixed byte count from
  # the device, so every stage of the pipeline drains and exits cleanly.
  SU_PASS="$(head -c 12 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  "$WORK/auth-server" superuser upsert --dir="$WORK/pb_data" "$SU_EMAIL" "$SU_PASS" \
    > "$WORK/superuser.log" 2>&1 \
    || die "superuser upsert failed"
  printf '{"superuser":{"email":"%s","password":"%s"}}\n' "$SU_EMAIL" "$SU_PASS" \
    > "$WORK/secrets.json"
  chmod 600 "$WORK/secrets.json"

  log "seeding users and demo data"
  node "$HERE/seed.mjs" || die "seed failed"

  trap - EXIT
  log "stack is UP: $ORIGIN (pid $PID, work dir $WORK)"
}

# -------------------------------------------------------------- down ----
down() {
  if [ ! -f "$ENV_FILE" ]; then
    log "stack is not up (no $ENV_FILE) - nothing to do"
    exit 0
  fi
  # shellcheck disable=SC1090
  . "$ENV_FILE"

  log "stopping stack (pid ${PID:-?}, port ${PORT:-?})"
  if [ -n "${PID:-}" ] && kill -0 "$PID" 2>/dev/null; then
    kill "$PID" 2>/dev/null || true
    for _ in $(seq 1 50); do
      kill -0 "$PID" 2>/dev/null || break
      sleep 0.1
    done
  fi
  if fuser "$PORT/tcp" >/dev/null 2>&1; then
    log "pid did not free the port - falling back to a guarded port kill"
    kill_stack_port "$PORT"
    sleep 1
  fi

  if [ -n "${WORK:-}" ]; then
    case "$WORK" in
      /tmp/pm-e2e-*) rm -rf "$WORK" ;;
      *) log "refusing to delete unexpected WORK path '${WORK:-}'" ;;
    esac
  fi
  rm -rf "$AUTH_DIR"
  rm -rf "$STACK_DIR"
  log "stack is DOWN (temp dir, .auth and .stack removed)"
}

# ------------------------------------------------------------ status ----
status() {
  if [ ! -f "$ENV_FILE" ]; then
    log "stack is DOWN (no $ENV_FILE)"
    exit 0
  fi
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  alive=no
  if [ -n "${PID:-}" ] && kill -0 "$PID" 2>/dev/null; then alive=yes; fi
  code="n/a"
  if [ "$alive" = "yes" ]; then
    code="$(curl -s --max-time 2 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/api/health" || true)"
  fi
  log "stack is UP"
  log "  origin:  ${ORIGIN:-?}"
  log "  work dir ${WORK:-?} (server ref ${SERVER_REF:-?}, client ref ${CLIENT_REF:-?})"
  log "  pid:     ${PID:-?} alive=$alive health=$code"
}

case "${1:-}" in
  up)     up ;;
  down)   down ;;
  status) status ;;
  *) die "usage: bash local/stack.sh up|down|status" ;;
esac
