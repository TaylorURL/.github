#!/usr/bin/env bash
# Proves a commit on main went live: waits for the host's production deploy of that commit, then
# loads the address a visitor uses. A repo that has never deployed passes.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)

address=$(gh api "repos/$REPO" --jq '.homepage // ""')

load_site() {
  if [ -z "$address" ]; then
    echo "The repo names no homepage, so there is no address to load."
    exit 0
  fi
  export SMOKE_MODULES=${SMOKE_MODULES:-${RUNNER_TEMP:-/tmp}/ship-smoke}
  npm install --prefix "$SMOKE_MODULES" --no-save --no-audit --no-fund --silent playwright-core@1.48.2
  node "$here/smoke.mjs" --url "$address"
}

# Some hosts file a commit status for the build and no deployment record at all.
host_status() {
  gh api "repos/$REPO/commits/$SHA/status" --jq '
    [.statuses[] | select(.context | test("vercel|netlify|cloudflare|pages|render|railway|fly|amplify|heroku"; "i"))]
    | sort_by(.updated_at) | last | .state // ""'
}

if [ "$(gh api "repos/$REPO/deployments?per_page=1" --jq length)" = "0" ]; then
  if [ -z "$address" ]; then
    echo "This repo deploys nowhere, so main moving is the whole release."
    exit 0
  fi
  if ! state=$(host_status 2>/dev/null) || [ -z "$state" ]; then
    echo "This repo records no deployment and no host filed a commit status for ${SHA:0:8}, so main moving is the whole release."
    exit 0
  fi
  # A status covers the queue as well as the build, and these hosts have taken past a quarter of an
  # hour on a site of a few pages, so this waits longer than a deployment record is given to settle.
  waited=0
  while [ "$state" = "pending" ]; do
    if [ "$waited" -ge 1500 ]; then
      echo "::error title=ship:deploy::The host's build of ${SHA:0:8} was still pending after twenty-five minutes, so the previous build is still live."
      exit 1
    fi
    sleep 15
    waited=$((waited + 15))
    state=$(host_status)
  done
  if [ "$state" != "success" ]; then
    echo "::error title=ship:deploy::The host's build of ${SHA:0:8} reported $state. The previous build is still live."
    exit 1
  fi
  echo "The host's build of ${SHA:0:8} succeeded."
  load_site
  exit 0
fi

ids() {
  gh api "repos/$REPO/deployments?sha=$SHA&per_page=20" --jq '.[] | select(.environment | startswith("Production")) | .id'
}
state() {
  gh api "repos/$REPO/deployments/$1/statuses?per_page=1" --jq '.[0].state // "pending"'
}

# A host builds the commit it is told about and nothing says it builds every one: a push that
# another push overtakes can go unbuilt, and then no deployment of it is ever filed. What is on
# main is the release, so a commit a production deployment already carries is live whether or not
# it was built under its own name. This answers with the carrying commit, or with nothing.
carried_by() {
  local list id deployed
  list=${RUNNER_TEMP:-/tmp}/ship-production-deployments
  gh api "repos/$REPO/deployments?per_page=100" \
    --jq '.[] | select(.environment | startswith("Production")) | "\(.id) \(.sha)"' |
    awk '!seen[$2]++ && ++kept <= 20' >"$list"
  while read -r id deployed; do
    [ "$deployed" = "$SHA" ] && continue
    case "$(state "$id")" in
      # inactive is a deployment a later one has since replaced, and it reached production to be
      # replaced at all. Anything still pending or failed never carried this commit anywhere.
      success | inactive) ;;
      *) continue ;;
    esac
    case "$(gh api "repos/$REPO/compare/$SHA...$deployed" --jq '.status' 2>/dev/null)" in
      ahead | identical)
        echo "$deployed"
        return 0
        ;;
    esac
  done <"$list"
  return 1
}

# Five minutes for a deployment to appear, fifteen for every one to settle.
waited=0
until [ -n "$(ids)" ]; do
  if [ "$waited" -ge 300 ]; then
    if carrier=$(carried_by); then
      echo "No production deployment of ${SHA:0:8} was filed, and the production deployment of ${carrier:0:8} carries it, so it is live."
      load_site
      exit 0
    fi
    echo "::error title=ship:deploy::No production deployment of ${SHA:0:8} appeared within five minutes and nothing in production carries it, so it merged and did not ship."
    exit 1
  fi
  sleep 10
  waited=$((waited + 10))
done

# A superseded attempt files its own deployment for the same commit, so only the newest one
# can fail the check: an older failure under a newer success is a retry that went through.
waited=0
while :; do
  pending=0
  newest=$(ids | head -1)
  for id in $(ids); do
    case "$(state "$id")" in
      success | inactive) ;;
      failure | error)
        if [ "$id" = "$newest" ]; then
          echo "::error title=ship:deploy::The production deployment of ${SHA:0:8} failed to build. The previous build is still live."
          exit 1
        fi
        ;;
      *) pending=1 ;;
    esac
  done
  [ "$pending" = "0" ] && break
  if [ "$waited" -ge 900 ]; then
    echo "::error title=ship:deploy::The production deployment of ${SHA:0:8} did not settle within fifteen minutes."
    exit 1
  fi
  sleep 15
  waited=$((waited + 15))
done
echo "Production deployment of ${SHA:0:8} succeeded."

load_site
