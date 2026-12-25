#!/usr/bin/env node
// Counts the hard breaks of the file conventions in a repo, in any language, MD files included. Changes nothing in the repo.
// Usage: node ConventionsCheckService.mjs [repo] [--changed <ref>] [--record run|gate --stats <file>] [--json]
//        node ConventionsCheckService.mjs [repo] --todo [--run <run folder>] | --log <run folder> | --miss <rule> <path> <why> | --rule <rule> wording|meaning, each with --stats <file>
//        node ConventionsCheckService.mjs --setup <.claude folder> [--as <path>] [--json] --stats <file>, as ClaudeFolderService.mjs says
//   The repo's .conventions/conventions.json says what to check:
//     { "src": [folders of product code], "entry": [start-up files], "acronyms": [], "names": [],
//       "keep": [paths left alone], "keepWhy": { path: proof }, "longWhy": { path: proof it can't be split },
//       "business": "its public name" }
//   --changed <ref>  count only what this branch adds since <ref>: new and renamed files, new comment and MD lines.
//   --record <kind>  note which rules fired in the --stats file; "run" also prints the sizes of the skill beside it.
//   --todo   list what changed since the last logged run, and nothing else; --run keeps the list for --log. Exit code 4: a rule's change is unmarked.
//   --log    count, then record in .conventions/ what the run read.
//   --miss   take back a rule's record in this repo. --rule says whether a change to a rule was its wording or its meaning.
//   --src, --entry, and --acronyms, --names, --keep (text files, one per line) add to the config.
// Exit code: 0 when the count is 0, 1 when it isn't, 2 when it has no source folder to check.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { checkRepoClaude, runSetup } from './ClaudeFolderService.mjs'
import { checkComments } from './CommentService.mjs'
import { checkLayout, checkUnlisted } from './LayoutService.mjs'
import { checkLength } from './LengthService.mjs'
import { checkMD } from './MDService.mjs'
import { readmeRules } from './ReadmeService.mjs'
import { readRepoScope } from './RepoScopeService.mjs'
import { checkRunLog, correctLog, printTodo, writeRunLog } from './RunLogService.mjs'
import { updateShared } from './SharedFileService.mjs'
import { checkSites } from './SiteService.mjs'

const RULES = ['repo-name', 'site-address', 'site-icon', 'migration', 'test-place', 'test-subject', 'src-missing', 'file-long', 'class-long', 'folder-case', 'catch-all', 'file-case', 'acronym', 'suffix', 'no-layer', 'hook-place', 'layer', 'comment-person', 'comment-history', 'comment-instruction', 'comment-banner', 'agents-place', 'md-place', 'md-name', 'md-long', 'md-person', 'md-history', 'md-filler', 'md-decoration', 'readme-missing', 'readme-shape', 'readme-logo', 'log-broken']
// The live home page's icon can't change until a landing does.
const NOT_YET = ['site-icon']

// A fetch's own time limit doesn't keep Node running, so without this a dropped connection ends the count early.
setInterval(() => {}, 1000)

// Runs one step of the run log. What it refuses is a line of plain words, and exit code 1.
const orRefuse = (step) => {
  try {
    return step()
  } catch (error) {
    console.log(`refused: ${error.message}`)
    return 1
  }
}
const setup = runSetup(process.argv.slice(2))
if (setup !== null) process.exit(setup)
const corrected = orRefuse(() => correctLog(process.argv.slice(2)))
if (corrected !== null) process.exit(corrected)

const scope = readRepoScope(process.argv.slice(2))
const skillFolder = scope.statsPath ? dirname(resolve(scope.statsPath)) : ''
if (scope.wantsTodo) process.exit(orRefuse(() => printTodo(scope, skillFolder)))
const { badgeNotes, readmeBreaks, checkLiveBadges } = readmeRules(scope)
const unlisted = checkLayout(scope)
const lengthNotes = checkLength(scope)
checkUnlisted(scope, unlisted)
checkRepoClaude(scope)
checkComments(scope)
checkMD(scope, readmeBreaks)
checkRunLog(scope)
const siteNotes = await checkSites(scope)
await checkLiveBadges()

const { repo, roots, guessed, keep, kept, found, changedRef, asJson, recordKind, statsPath } = scope
const noSource = roots.length === 0

// Which rules earn their place: note what fired, and how long each has been quiet.
const notes = [...siteNotes, ...badgeNotes, ...lengthNotes]
if (recordKind && statsPath) {
  const here = dirname(resolve(statsPath))
  const said = updateShared(statsPath, { records: 0, rules: {}, sizes: {} }, (stats) => {
    const lines = []
    stats.records++
    for (const r of RULES) {
      const e = (stats.rules[r] ??= { fired: 0, quiet: 0 })
      if (found.some((v) => v.rule === r)) (e.fired++, (e.quiet = 0))
      else e.quiet++
      if (e.quiet >= 10) lines.push(`quiet for ${e.quiet} records: ${r}`)
    }
    if (recordKind === 'run') {
      const linesIn = (f) => (existsSync(join(here, f)) ? readFileSync(join(here, f), 'utf8').split('\n') : [])
      const now = {
        'skill lines': linesIn('SKILL.md').length,
        lessons: linesIn('lessons.md').filter((l) => l.startsWith('- ')).length,
        rules: RULES.length,
        'kept paths': keep.length,
      }
      for (const [k, v] of Object.entries(now)) {
        const was = stats.sizes[k]
        lines.push(`${k}: ${v}${was === undefined ? '' : ` (${v - was >= 0 ? '+' : ''}${v - was} since last run)`}`)
      }
      stats.sizes = now
    }
    return lines
  })
  notes.push(...said)
}
if (asJson) {
  console.log(JSON.stringify({ repo, roots, guessed, noSource, kept, count: found.length, violations: found }, null, 2))
} else {
  const byRule = {}
  for (const v of found) (byRule[v.rule] ??= []).push(v)
  for (const [rule, list] of Object.entries(byRule)) {
    console.log(`\n${rule} (${list.length})`)
    for (const v of list) console.log(`  ${v.path}  ->  ${v.fix}`)
  }
  console.log(`\nsource folders: ${roots.join(', ') || 'none'}${guessed ? ' (guessed; set src in .conventions/conventions.json)' : ''}`)
  if (kept) console.log(`kept by the keep list: ${kept}`)
  if (changedRef) console.log(`counted only what was added since ${changedRef}`)
  for (const n of notes) console.log(n)
  if (noSource) console.log('NO SOURCE FOLDER CHECKED. This count means nothing; list every folder that holds the product\'s code under src in .conventions/conventions.json.')
  console.log(`violations: ${found.length}`)
}
if (scope.wantsLog && !noSource) {
  const breaks = found.filter((v) => !NOT_YET.includes(v.rule)).length
  process.exit(orRefuse(() => writeRunLog(scope, skillFolder, breaks)))
}
process.exit(noSource ? 2 : found.length ? 1 : 0)
