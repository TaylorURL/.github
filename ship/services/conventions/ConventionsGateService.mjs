#!/usr/bin/env node
// Refuses a pull request that adds a break of the file conventions. Counts only what the test merge adds.
// Run from the repo top on GitHub's test merge, with HEAD_REF and PRIVATE set from the pull request.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { settingsPath } from '../../utils/conventions/SettingsUtility.mjs'

// The live home page's icon can't change until a merge does, so a pull request that mends it would never pass.
const NOT_JUDGED = ['site-icon']

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 })
const holds = (commit) => spawnSync('git', ['cat-file', '-e', `${commit}^{tree}`]).status === 0
const blobAt = (commit, path) => spawnSync('git', ['rev-parse', '-q', '--verify', `${commit}:${path}`], { encoding: 'utf8' }).stdout.trim()
const fail = (text) => {
  console.log(`::error title=ship:conventions::${text}`)
  process.exit(1)
}

// A revert branch, revert-<sha>, only puts files back as main had them, and a broken site can't wait on tidiness.
const restoresMain = (base) => {
  const sha = (process.env.HEAD_REF ?? '').match(/^revert-([0-9a-f]{7,40})$/)?.[1]
  if (!sha) return false
  git('fetch', '--no-tags', '--quiet', '--depth=50', 'origin', base)
  const undone = git('log', '--first-parent', '--format=%H', base).split('\n').find((c) => c.startsWith(sha))
  if (!undone || !holds(`${undone}^`)) return false
  const changed = git('diff', '--name-only', '--no-renames', '-z', base, 'HEAD').split('\0').filter(Boolean)
  return changed.length > 0 && changed.every((path) => blobAt('HEAD', path) === blobAt(`${undone}^`, path))
}

const base = git('cat-file', '-p', 'HEAD').match(/^parent (\w+)/m)?.[1]
if (!base) {
  console.log('HEAD has no parent, so it adds nothing.')
  process.exit(0)
}
if (!holds(base)) git('fetch', '--no-tags', '--quiet', '--depth=1', 'origin', base)

if (!settingsPath(existsSync)) {
  if (settingsPath((p) => blobAt(base, p))) fail('This pull request deletes .conventions/conventions.json, which says what the conventions check reads. Put it back.')
  if (process.env.PRIVATE !== 'true') fail('This repo has no .conventions/conventions.json. Run /conventions on it, then land.')
  console.log('::notice title=ship:conventions::This private repo has no .conventions/conventions.json, so the file conventions were not checked.')
  process.exit(0)
}
if (restoresMain(base)) {
  console.log('This revert puts files back as main had them, so it adds no new break.')
  process.exit(0)
}

const checker = join(dirname(fileURLToPath(import.meta.url)), 'ConventionsCheckService.mjs')
const run = spawnSync('node', [checker, '.', '--changed', base, '--json'], { encoding: 'utf8', maxBuffer: 1 << 28 })
if (run.status === 2) fail('No source folder was checked. List every folder that holds code under src in .conventions/conventions.json.')
let count
try {
  count = JSON.parse(run.stdout)
} catch {
  fail(`The conventions checker stopped before it finished: ${run.stderr.trim().split('\n').slice(-3).join(' ')}`)
}
const breaks = count.violations.filter((v) => !NOT_JUDGED.includes(v.rule))
for (const { rule, path, fix } of breaks) console.log(`${rule}: ${path} -> ${fix}`)
if (breaks.length) fail(`${breaks.length} breaks of the file conventions, listed above. Fix each one and push again.`)
console.log('This pull request adds no break of the file conventions.')
