# TaylorURL/.github

## The shared check

- `ship/` is the composite action every repo in the org runs as `uses: TaylorURL/.github/ship@main`.
  Any change under `ship/` changes the check in every repo at once.
- Never rename or move `ship/` or a file in it: other repos call these paths.
- `.github/workflows/size.yml` refuses a pull request that takes the files at the top of `ship/` over 800 lines
  together. The nightly routine review counts them against the same figure, so the two change together.
- `ship/caller.yml` is copied byte for byte into every repo as `.github/workflows/ci.yml`. The
  routine-review and repo-upkeep routines compare each copy with it, so a change to it must be
  copied into every repo in the same pass.

## What a pull request must pass

- Install, then `format:check`, `lint`, `typecheck`, `test` and `build`, each `--if-present`.
  `npm ci` with a lockfile, else `npm install`. Node 22.
- Every `VITE_`, `REACT_APP_` and `NEXT_PUBLIC_` name in `.env.example` gets a stand-in value, set
  after the tests: tests that skip live cases when no settings exist would otherwise run them
  against a placeholder and fail.
- If `lib/site/registry.js` exists, every key in it is built and loaded.

## What a push to main must prove

- `live.sh` waits 5 minutes for the host's production deployment of that commit to appear and 15
  for it to settle. Where none is ever filed, a production deployment that reached the site and
  carries this commit counts instead, because main's head is the release; nothing in production
  carrying it fails. A repo that has never deployed passes.

## How a page is judged

- `smoke.mjs` loads the front page, up to five pages it links to, and every path under `paths`
  in `.ship.json` at the repo top.
- A page fails on an uncaught script error, a first-party page, script or stylesheet answering 400
  or worse (skipping `/_vercel/` and `/api/` when serving a folder), or an empty body. Each page
  gets one wait before it is read; a live failure is re-read twice.

## Attribution

- `attribution.sh` refuses AI attribution on both pull requests and pushes. A bare `[bot]` passes;
  only named vendors are matched. Like the undone check, it reads the pull request's title and text as they are now.

## Commit messages

- `services/commits/CommitMessageService.mjs` refuses a pull request whose title or `Why:` line holds a code prefix, file
  name, folder path, code name, command option or commit id, one with no `Why:` line, and one that leaves out the
  Systemizer line a commit on its branch carries. It reads the title and text as they are now, so a run started again
  after an edit sees the edit. Only pull requests the owner's account opened are judged.
- Every repo squashes with the pull request's title and text (`squash_merge_commit_title` `PR_TITLE`,
  `squash_merge_commit_message` `PR_BODY`), so what was checked is what lands. On a push it only warns, because a red
  run there would hide whether the site is live.
- `Automated by Systemizer` comes from the git hook on the machine a scheduled run commits on.

## Undone landings

- `undone.sh` refuses a pull request whose test merge puts a file back the way it was before one of
  main's newest 30 commits from the last 14 days changed it. Deleted files and files `.gitattributes`
  marks `linguist-generated` are skipped. Naming the undone commit's short sha or pull request
  number in the title, body or a commit message passes it, as `git revert` does.

## Private details

- `leaks.mjs` runs on pull requests to public repos only. It refuses added lines holding a secret, a
  private network address, a personal email or a phone number. A value `main` already
  holds passes. A business's own published phone or email is listed under `public` in `.ship.json`.
- It prints the place and the kind, never the value: Actions logs on a public repo are public.

## Whole-row queries

- `rows.mjs` runs on pull requests. It refuses an added Supabase query that selects every column. One
  chained to an insert, update, upsert or delete passes, and so does a query `main` already holds.

## File conventions

- `ship/services/conventions/` is the one copy of the conventions checker. The `/conventions` skill, `/ship`
  and the weekly recount all run it through `~/.claude/skills/conventions/CheckerRunService.mjs`, which fetches it from
  `main`. Never rename `ConventionsCheckService.mjs`, or change its arguments or exit codes.
- `ConventionsGateService.mjs` runs on pull requests and refuses a break the merge adds. A break `main` already
  holds passes; so does a `revert-<sha>` branch that only puts files back as `main` had them.
- `md-place` allows `README.md` and `.agents/` only. A repo's `keep` list can't excuse a file from it, because the
  repo that holds the stray would be the one excusing it.
- A README may open with `![<Name> logo](<address>)` above its heading, drawn from a tracked, transparent
  `.github/logo.svg`. `readme-logo` counts a `bradley-t-t` repo without one, on whole-repo counts only.
- A public repo with no `.conventions/conventions.json` fails. A private one passes with a notice.
- `--todo` lists what a conventions run must read since the last one logged in the repo's `.conventions/log.json`,
  and `--log` records it. The log is sealed: a hand edit or a bad merge fails the check as `log-broken`.
- `--setup <folder>` counts the code in a computer's `.claude` folder the same way: names, length and comments. The hourly
  count on the Pi runs it on every computer, and `--as <path>` judges one file before it is written. Folders and
  Markdown keep the names Claude Code looks up. A repo's own `.claude` folder has its names judged with the repo.
- A new rule goes in the `RULES` list as well, and counts 0 on every repo before it lands.

## Org page

- `profile/README.md` is the page at github.com/TaylorURL. It stays where GitHub needs it.
