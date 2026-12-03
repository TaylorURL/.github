#!/usr/bin/env bash
# What a pull request has to pass: install, format, lint, typecheck, test and
# build, then the built site loaded in Chrome. Run from the repo top.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
trap 'echo "::error title=ship:build::The check failed at: $BASH_COMMAND"' ERR

smoke() {
  local out=""
  for folder in dist build out public; do
    [ -f "$folder/index.html" ] && out=$folder && break
  done
  [ -z "$out" ] && [ ! -f package.json ] && [ -f index.html ] && out=.
  if [ -z "$out" ]; then
    echo "No built site to load, so there is no smoke check here."
    return 0
  fi
  if [ ! -d "$SMOKE_MODULES/node_modules/playwright-core" ]; then
    npm install --prefix "$SMOKE_MODULES" --no-save --no-audit --no-fund --silent playwright-core@1.48.2
  fi
  trap - ERR
  node "$here/smoke.mjs" --dir "$out"
}

export SMOKE_MODULES=${SMOKE_MODULES:-${RUNNER_TEMP:-/tmp}/ship-smoke}

# A Gradle project names its tasks under "gradle" in .ship.json. They run under
# a virtual display, since a client's tests can open a window.
if [ -f gradlew ] && [ -f .ship.json ]; then
  tasks=$(node -p "(require('./.ship.json').gradle ?? []).join(' ')")
  [ -n "$tasks" ] && xvfb-run --auto-servernum ./gradlew --no-daemon $tasks
fi

if [ ! -f package.json ]; then
  smoke
  exit 0
fi

if [ -f package-lock.json ]; then npm ci; else npm install --no-audit --no-fund; fi
npm run format:check --if-present
npm run lint --if-present
npm run typecheck --if-present
npm test --if-present

# A site reads its public settings at build time and the runner holds none of
# them, so a client that needs one would throw before it drew anything. Every
# public name the repo lists gets a stand-in, enough for the page to start. They
# are set after the tests, which skip their live cases when no settings exist.
if [ -f .env.example ]; then
  while IFS='=' read -r name _; do
    case "$name" in VITE_* | REACT_APP_* | NEXT_PUBLIC_*) ;; *) continue ;; esac
    [ -n "${!name:-}" ] && continue
    case "$name" in *URL) export "$name=https://placeholder.invalid" ;; *) export "$name=placeholder" ;; esac
  done < .env.example
fi

npm run build --if-present
smoke

# One tree can build more than one site. The registry says which, so each one
# is built and loaded, not only the one an unset SITE resolves to.
if [ -f lib/site/registry.js ]; then
  trap 'echo "::error title=ship:build::The check failed at: $BASH_COMMAND"' ERR
  keys=$(node --input-type=module -e "
    import { SITE_KEYS, DEFAULT_SITE_KEY } from './lib/site/registry.js'
    console.log(SITE_KEYS.filter((key) => key !== DEFAULT_SITE_KEY).join(' '))
  ")
  for key in $keys; do
    echo "Building SITE=$key"
    SITE="$key" npm run build
    smoke
  done
fi
