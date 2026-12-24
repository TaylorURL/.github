// Says what a conventions run must read, records what it read, and takes back a record that proved wrong.
//   conventions/log.json      the last run: each file read, by fingerprint, each rule's version, and the shared state found
//   conventions/logbook.json  one entry per run, the decisions that stand, and what the log got wrong
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { FOLDER, LOG, LOGBOOK, OLD_SETTINGS, SETTINGS, settingsPath } from '../../utils/conventions/SettingsUtility.mjs'
import { dueFiles, fingerprint, hashOf, isRead, isSealed, sealed } from '../../utils/conventions/RunLogUtility.mjs'
import { changedLines, markRule, readStandard } from './StandardService.mjs'

const RUNS = 50
const DECISIONS = 100
const MISSES = 20
// One miss reads one file again, this many in a repo reads the rule again there, and one in this many repos is a rule to make plainer.
const MISSES_TO_RECHECK = 2
const REPOS_TO_RECHECK = 2
const UNMARKED = 4

const today = () => new Date().toLocaleDateString('sv-SE')

const readJson = (path, fallback) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return fallback
  }
}
const save = (path, value) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(`${path}.new`, JSON.stringify(value, null, 2) + '\n')
  renameSync(`${path}.new`, path)
}
const readLog = (repo) => {
  const log = readJson(join(repo, LOG), null)
  return isSealed(log) ? log : null
}
const readBook = (repo) => ({ runs: [], decisions: {}, misses: [], ...readJson(join(repo, LOGBOOK), {}) })
const format = (repo) => {
  const prettier = join(repo, 'node_modules/.bin/prettier')
  if (existsSync(prettier)) execFileSync(prettier, ['--write', '--log-level', 'warn', LOG, LOGBOOK], { cwd: repo, stdio: 'inherit' })
}

// A log nobody can trust stops a landing: it would let a run skip what was never read.
export const checkRunLog = ({ repo, files, found }) => {
  if (files.includes(LOG) && !readLog(repo)) found.push({ rule: 'log-broken', path: LOG, fix: 'changed by hand or by a merge; put back the copy on main, or delete it and the next run reads the whole repo' })
  if (files.includes(SETTINGS) && files.includes(OLD_SETTINGS)) found.push({ rule: 'settings-twice', path: OLD_SETTINGS, fix: `delete it; ${SETTINGS} is the one that is read` })
}

const readScope = ({ repo, files, cfg, isKept }) => {
  const texts = new Map()
  for (const path of files) {
    if (isKept(path)) continue
    let text
    try {
      text = readFileSync(join(repo, path), 'utf8')
    } catch {
      continue
    }
    if (isRead(path, text)) texts.set(path, text)
  }
  return { texts, kept: { ...cfg.keepWhy, ...cfg.longWhy } }
}

const refuseUnmarked = (skillFolder, unmarked) => {
  for (const rule of unmarked) console.log([`${rule}: its words changed and nobody has said what the change was`, ...changedLines(skillFolder, rule).slice(0, 20).map((l) => `  ${l.slice(0, 200)}`)].join('\n'))
  console.log(`\nOn the Mac mini, for each rule above: node ~/.claude/skills/conventions/check.mjs --rule <rule> wording|meaning`)
  return UNMARKED
}

// Prints what a run must read. Returns the exit code: 0 for nothing, 1 for something, 4 when a rule's change is unmarked.
export const printTodo = (scope, skillFolder) => {
  const { rules, unmarked } = readStandard(skillFolder)
  if (unmarked.length) return refuseUnmarked(skillFolder, unmarked)
  const log = readLog(scope.repo)
  const { texts, kept } = readScope(scope)
  const { due, proofs, sample } = dueFiles({ texts, log, rules, kept })
  const count = due.size + proofs.length
  if (scope.asJson) {
    console.log(JSON.stringify({ count, files: Object.fromEntries([...due].map(([path, d]) => [path, { why: [...d.why], rules: [...d.rules] }])), proofs, sample }, null, 2))
    return count ? 1 : 0
  }
  if (!log) console.log(existsSync(join(scope.repo, LOG)) ? 'The log cannot be trusted, so everything is read again.' : 'No run has been logged here, so everything is read.')
  for (const [path, d] of due) console.log(`${path}  ->  ${[...d.rules].join(', ')}  (${[...d.why].join('; ')})`)
  for (const path of proofs) console.log(`kept path ${path}  ->  prove it again`)
  if (sample.length) console.log(`\nfor the reviewer to spot-check, skipped by this run:\n${sample.map((path) => `  ${path}`).join('\n')}`)
  console.log(`\nfiles the last run already read: ${texts.size - due.size}\nto read: ${count}`)
  return count ? 1 : 0
}

// Lines of shared-state.md: state | writers, as file:line | what can overlap | guard | verdict
const readStates = (path, files) => {
  const text = readFileSync(path, 'utf8')
  if (!/^open: 0\s*$/m.test(text)) throw new Error('shared-state.md does not end with "open: 0"')
  const states = {}
  for (const line of text.split('\n')) {
    const cells = line.replace(/^[-*]\s+/, '').split('|').map((c) => c.trim().replaceAll('`', ''))
    if (cells.length < 5) continue
    const writers = [...new Set(cells[1].split(/[\s,;()]+/).map((w) => w.replace(/(:\d+(-\d+)?)+$/, '')).filter((w) => files.has(w)))]
    if (!writers.length) throw new Error(`shared-state.md names no file of this repo as a writer of "${cells[0]}"`)
    states[cells[0]] = { writers: writers.join(', '), guard: cells[3], verdict: cells[4] }
  }
  return states
}

// The repo as it was before this branch: texts and kept paths, and where each file it renamed is now.
const readBefore = ({ repo, git }, texts) => {
  const base = git('merge-base', 'origin/HEAD', 'HEAD').trim()
  const at = (path) => execFileSync('git', ['-C', repo, 'show', `${base}:${path}`], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] })
  const before = new Map(texts)
  const nowAt = new Map()
  for (const path of git('ls-files', '-z', '--others', '--exclude-standard').split('\0')) before.delete(path)
  const parts = git('diff', '--name-status', '-z', '-M', base).split('\0')
  while (parts.length > 1) {
    const status = parts.shift()
    const was = parts.shift()
    const now = /^[RC]/.test(status) ? parts.shift() : was
    before.delete(now)
    if (status === 'A' || status[0] === 'C') continue
    nowAt.set(was, now)
    const text = at(was)
    if (isRead(was, text)) before.set(was, text)
  }
  const names = new Set(git('ls-tree', '-r', '--name-only', '-z', base).split('\0'))
  const path = settingsPath((p) => names.has(p))
  const cfg = path ? JSON.parse(at(path)) : {}
  return { before, nowAt, keptBefore: { ...cfg.keepWhy, ...cfg.longWhy } }
}

// Records a run from its folder: judged.txt (one path a line), shared-state.md and decisions.md (subject: reason).
// A file due before the branch and not in judged.txt stays unread, so the next run lists it again. What the branch
// itself changed counts as read, because the reviewer reads the whole diff.
export const writeRunLog = (scope, skillFolder, runFolder, breaks) => {
  const { rules, unmarked } = readStandard(skillFolder)
  if (unmarked.length) return refuseUnmarked(skillFolder, unmarked)
  if (breaks) {
    console.log(`not logged: ${breaks} breaks are still counted`)
    return 1
  }
  const old = readLog(scope.repo)
  const { texts, kept } = readScope(scope)
  const { before, nowAt, keptBefore } = readBefore(scope, texts)
  const { due, proofs } = dueFiles({ texts: before, log: old, rules, kept: keptBefore })
  const linesOf = (name) => (existsSync(join(runFolder, name)) ? readFileSync(join(runFolder, name), 'utf8').split('\n').map((l) => l.trim()).filter(Boolean) : [])
  const judged = new Set(linesOf('judged.txt'))
  const now = (path) => nowAt.get(path) ?? path
  const left = new Map([...due.keys()].filter((path) => !judged.has(path) && !judged.has(now(path)) && texts.has(now(path))).map((path) => [now(path), path]))
  const proofsLeft = proofs.filter((path) => !judged.has(path) && path in kept)
  const stateDue = [...due.values()].some((d) => d.rules.has('shared-state'))
  const statePath = join(runFolder, 'shared-state.md')
  if (stateDue && !existsSync(statePath)) throw new Error(`${statePath} is missing, and files that may write shared state were due`)
  const states = { ...old?.states, ...(existsSync(statePath) ? readStates(statePath, texts) : {}) }
  for (const [name, state] of Object.entries(states)) {
    const writers = state.writers.split(', ').filter((path) => texts.has(path))
    if (writers.length) states[name] = { ...state, writers: writers.join(', ') }
    else delete states[name]
  }

  const files = {}
  for (const path of [...texts.keys()].sort()) {
    if (!left.has(path)) files[path] = fingerprint(texts.get(path))
    else if (old?.files[left.get(path)]) files[path] = old.files[left.get(path)]
  }
  const done = (rule) => ![...left.values()].some((path) => due.get(path).rules.has(rule)) && (rule !== 'what-stays-as-it-is' || !proofsLeft.length)
  const versions = Object.fromEntries(Object.keys(rules).map((rule) => [rule, done(rule) ? rules[rule] : (old?.rules[rule] ?? 0)]))
  const ran = today()
  const proved = Object.fromEntries(Object.entries(kept).filter(([path]) => !proofsLeft.includes(path)).map(([path, proof]) => [path, hashOf(proof)]))
  save(join(scope.repo, LOG), sealed({ ran, rules: versions, files, states, kept: proved }))

  const book = readBook(scope.repo)
  book.runs = [{ ran, read: due.size - left.size, skipped: before.size - due.size, left: left.size + proofsLeft.length }, ...book.runs].slice(0, RUNS)
  for (const line of linesOf('decisions.md')) {
    const [, subject, reason] = line.replace(/^[-*]\s+/, '').match(/^`?([^:`]+)`?:\s+(.+)$/) ?? []
    if (subject) book.decisions = { [subject]: reason, ...Object.fromEntries(Object.entries(book.decisions).filter(([s]) => s !== subject)) }
  }
  const stands = ([subject]) => !/^[\w@.-]+(\/[\w@.[\]-]+)+$/.test(subject) || existsSync(join(scope.repo, subject))
  book.decisions = Object.fromEntries(Object.entries(book.decisions).filter(stands).slice(0, DECISIONS))
  save(join(scope.repo, LOGBOOK), book)
  format(scope.repo)
  for (const path of [...left.keys(), ...proofsLeft]) console.log(`not read: ${path}`)
  console.log(`logged in ${FOLDER}/: ${Object.keys(files).length} files, ${Object.keys(states).length} shared states\nleft unread: ${left.size + proofsLeft.length}`)
  return left.size + proofsLeft.length ? 1 : 0
}

// Takes back what the log says about a file, and about the whole rule once it was missed twice here.
const recordMiss = (repo, rule, path, why, statsPath) => {
  const log = readLog(repo)
  if (!log) throw new Error('there is no log here to correct')
  if (!(rule in log.rules)) throw new Error(`no rule called ${rule}; the rules are ${Object.keys(log.rules).join(', ')}`)
  if (!(path in log.files)) throw new Error(`the log never said ${path} was read`)
  if (!why) throw new Error('say what was missed')
  delete log.files[path]
  const book = readBook(repo)
  book.misses = [{ found: today(), rule, path, why, open: true }, ...book.misses].slice(0, MISSES)
  const open = book.misses.filter((m) => m.rule === rule && m.open)
  const again = open.length >= MISSES_TO_RECHECK
  if (again) {
    log.rules[rule] = 0
    for (const miss of open) miss.open = false
  }
  save(join(repo, LOG), sealed(log))
  save(join(repo, LOGBOOK), book)
  format(repo)
  console.log(`the next run here reads ${again ? `every file for ${rule}` : path} again`)
  if (!statsPath) return
  const stats = readJson(statsPath, { records: 0, rules: {}, sizes: {} })
  let name = basename(repo)
  try {
    name = basename(execFileSync('git', ['-C', repo, 'remote', 'get-url', 'origin'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(), '.git')
  } catch {}
  const repos = ((stats.misses ??= {})[rule] = [...new Set([...(stats.misses[rule] ?? []), name])])
  save(statsPath, stats)
  if (repos.length >= REPOS_TO_RECHECK) console.log(`${rule} was missed in ${repos.join(' and ')}: make the rule plainer, then mark it "meaning" so every repo is read for it again`)
}

// Handles --rule and --miss, which need no count. Returns an exit code, or null when the arguments ask for neither.
export const correctLog = (argv) => {
  const at = (flag) => argv.indexOf(flag)
  const statsPath = at('--stats') < 0 ? null : resolve(argv[at('--stats') + 1])
  const skillFolder = statsPath && dirname(statsPath)
  try {
    if (at('--rule') >= 0) {
      if (!skillFolder) throw new Error('--rule runs through check.mjs')
      const [rule, kind] = argv.slice(at('--rule') + 1)
      const version = markRule(skillFolder, rule, kind)
      const stats = readJson(statsPath, null)
      if (kind === 'meaning' && stats?.misses?.[rule]) {
        delete stats.misses[rule]
        save(statsPath, stats)
      }
      console.log(`${rule} is at version ${version}`)
      return 0
    }
    if (at('--miss') >= 0) {
      const [rule, path, why] = argv.slice(at('--miss') + 1)
      const repo = at('--miss') > 0 ? argv[0] : '.'
      recordMiss(resolve(repo), rule, path, why, statsPath)
      return 0
    }
  } catch (error) {
    console.log(`refused: ${error.message}`)
    return 1
  }
  return null
}
