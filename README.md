# TaylorURL/.github

The organization profile, and the one check every repo in the org runs.

`profile/README.md` is the page that shows on [github.com/TaylorURL](https://github.com/TaylorURL).

## The check

`ship/` is a composite action. Every repo calls it:

```yaml
- uses: TaylorURL/.github/ship@main
  with:
    token: ${{ github.token }}
```

`ship/caller.yml` is that workflow in full, and each repo carries it unchanged as `.github/workflows/ci.yml`. The check has one source, so no copy can drift, and editing anything under `ship/` changes the check in every repo at once.

It runs on pull requests into main and on pushes to main, and the work is different for each.

## What a pull request has to pass

Install, then `format:check`, `lint`, `typecheck`, `test` and `build`. All of them are `--if-present`, so a repo runs what it has and nothing else. `npm ci` when there's a lockfile, `npm install` when there isn't. Node 22.

Then the built site is served off disk and loaded in Chrome. `dist`, `build` and `out` are checked in that order, and a repo with no `package.json` and an `index.html` at the top is served as it sits. Nothing built means nothing to load, which passes.

A site reads its public settings at build time and the runner holds none of them, so a client that needs one would throw before it drew anything. Every `VITE_`, `REACT_APP_` and `NEXT_PUBLIC_` name in `.env.example` gets a stand-in value. They're exported after the tests rather than before: tests that skip their live cases when no settings exist will run them against a placeholder and fail.

One tree can build more than one site. If `lib/site/registry.js` is there, every key in it is built and loaded, not just the one an unset `SITE` resolves to.

## What main has to prove

A merge is not a deploy. On a push to main the check waits for the host's production deployment of that exact commit: five minutes for one to appear, fifteen for every one to settle. If none appears, the commit merged and didn't ship, and that fails. A deployment that fails to build fails too, and says the previous build is still live.

Then it loads the repo's homepage, which is the address a visitor uses. A repo that has never deployed anywhere has nothing to prove and passes.

## How a page is judged

`ship/smoke.mjs` loads the front page, up to five pages the front page links to, and any path listed under `paths` in `.ship.json` at the repo top. A page fails on an uncaught script error, a first-party document, script or stylesheet answering 400 or worse, or a body that renders nothing at all.

Two allowances, both for timing. Some apps start a moment after load, so the page gets a wait before it's read. A live site can still answer from the old build right after a deploy, so a live failure is read twice more before it counts.

Chrome is already on the runner. `playwright-core` is installed into a temp folder to drive it.

## Attribution

`ship/attribution.sh` refuses AI attribution, on pull requests and on pushes both. It reads every commit's author, committer and message, and the login that opened the pull request, since the squash commit lands stamped with that login.

The push side is there because the pull request side isn't enough on its own. Anything that reaches main by another route gets read when it arrives.

Dependabot still lands. A bare `[bot]` isn't matched, only named vendors, and dependabot authors no prose.
