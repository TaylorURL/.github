// Says what a conventions run must read, records what it read, and takes back a record that proved wrong.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { KEPT_RULE, dueFiles, hashOf, isRead, isSealed, recordsOf, sampleOf, sealed } from '../../utils/conventions/RunLogUtility.mjs'
import { FOLDER, LOG, LOGBOOK, OLD_SETTINGS, SETTINGS, settingsPath } from '../../utils/conventions/SettingsUtility.mjs'
import { updateShared } from './SharedFileService.mjs'
import { changedLines, markRule, readStandard } from './StandardService.mjs'

const RUNS = 50
const DECISIONS = 100
const MISSES = 20
// One miss reads one file again, this many in a repo reads the rule again there, and one in this many repos is a rule to make plainer.
const MISSES_TO_RECHECK = 2
const REPOS_TO_RECHECK = 2
const UNMARKED = 4
const NO_TALLY = { records: 0, rules: {}, sizes: {} }

const today = () => new Date().toLocaleDateString('sv-SE')
const parsed = (text) => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
const readJSON = (path) => (existsSync(path) ? parsed(readFileSync(path, 'utf8')) : null)
const save = (path, value) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(`${path}.new`, JSON.stringify(value, null, 2) + '\n')
  renameSync(`${path}.new`, path)
}
const trusted = (log) => (isSealed(log) ? log : null)
const readBook = (repo) => {
  const path = join(repo, LOGBOOK)
  const book = readJSON(path)
  if (existsSync(path) && !book) throw new Error(`${LOGBOOK} can't be read; put back the copy on main first, or its decisions are lost`)
  return { runs: [], decisions: {}, misses: [], ...book }
}
const format = (repo) => {
  const prettier = join(repo, 'node_modules/.bin/prettier')
  if (existsSync(prettier)) execFileSync(prettier, ['--write', '--log-level', 'warn', LOG, LOGBOOK], { cwd: repo, stdio: 'inherit' })
}
const statesOf = (log) => Object.fromEntries(Object.entries(log?.states ?? {}).map(([name, state]) => [name, { ...state, writers: state.writers.split(', ') }]))

// A log nobody can trust stops a landing: it would let a run skip what was never read.
export const checkRunLog = ({ repo, files, found }) => {
  const broken = (path, fix) => found.push({ rule: 'log-broken', path, fix })
  if (files.includes(LOG) && !trusted(readJSON(join(repo, LOG)))) broken(LOG, 'changed by hand or by a merge; put back the copy on main, or delete it and the next run reads the whole repo')
  if (files.includes(LOGBOOK) && !readJSON(join(repo, LOGBOOK))) broken(LOGBOOK, "can't be read; put back the copy on main")
  if (files.includes(SETTINGS) && files.includes(OLD_SETTINGS)) found.push({ rule: 'settings-twice', path: OLD_SETTINGS, fix: `delete it; ${SETTINGS} is the one that is read` })
}

// One tree of the repo as a run sees it. `read` gives a path's text, or null.
const viewOf = (paths, read, isKept) => {
  const texts = new Map()
  const tracked = new Map()
  for (const path of paths) {
    let text
    const textOf = () => (text === undefined ? (text = read(path)) : text)
    let print
    tracked.set(path, () => (print ??= hashOf((textOf() ?? '').replace(/\r\n/g, '\n'))))
    if (!isKept(path) && textOf() !== null && isRead(path, text)) texts.set(path, text)
  }
  const scripts = parsed((tracked.has('package.json') && read('package.json')) || '')?.scripts ?? {}
  return { texts, tracked, scripts }
}
const viewNow = ({ repo, files, isKept }) => {
  const read = (path) => {
    try {
      return readFileSync(join(repo, path), 'utf8')
    } catch {
      return null
    }
  }
  return viewOf(files, read, isKept)
}
const proofsIn = (cfg) => ({ ...cfg?.keepWhy, ...cfg?.longWhy })

// The repo as it was where this branch left main, and where each file the branch renamed is now.
const readBefore = ({ repo, git, files, isKept }, now) => {
  const main = ['origin/HEAD', 'origin/main'].find((ref) => {
    try {
      return execFileSync('git', ['-C', repo, 'rev-parse', '-q', '--verify', ref], { stdio: 'pipe' })
    } catch {
      return false
    }
  })
  if (!main) throw new Error('origin/main is not here, so what this branch changed cannot be told; run git fetch origin')
  const base = git('merge-base', main, 'HEAD').trim()
  const at = (path) => {
    try {
      return execFileSync('git', ['-C', repo, 'show', `${base}:${path}`], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] })
    } catch {
      return null
    }
  }
  const changed = new Set(git('ls-files', '-z', '--others', '--exclude-standard').split('\0'))
  const nowAt = new Map()
  const parts = git('diff', '--name-status', '-z', '-M', base).split('\0')
  while (parts.length > 1) {
    const status = parts.shift()
    const was = parts.shift()
    if (/^[RC]/.test(status)) changed.add(parts[0])
    if (status[0] === 'R') nowAt.set(was, parts[0])
    if (/^[RC]/.test(status)) parts.shift()
    changed.add(was)
  }
  const paths = git('ls-tree', '-r', '--name-only', '-z', base).split('\0').filter((path) => path && !path.split('/').includes('node_modules'))
  const read = (path) => (changed.has(path) || !files.includes(path) ? at(path) : (now.texts.get(path) ?? at(path)))
  const settings = settingsPath((path) => paths.includes(path))
  return {
    ...viewOf(paths, read, (path) => isKept(path) || isKept(nowAt.get(path) ?? path)),
    nowAt,
    kept: proofsIn(settings && parsed(at(settings))),
    log: paths.includes(LOG) ? trusted(parsed(at(LOG))) : null,
  }
}

const refuseUnmarked = (skillFolder, unmarked) => {
  for (const rule of unmarked) console.log([`${rule}: its words changed and nobody has said what the change was`, ...changedLines(skillFolder, rule).slice(0, 20).map((l) => `  ${l.slice(0, 200)}`)].join('\n'))
  console.log('\nOn the Mac mini, for each rule above: node ~/.claude/skills/conventions/check.mjs --rule <rule> wording|meaning')
  return UNMARKED
}
const linesOf = (runFolder, name) => (existsSync(join(runFolder, name)) ? readFileSync(join(runFolder, name), 'utf8').split('\n').map((l) => l.trim()).filter(Boolean) : [])
const plain = (due) => Object.fromEntries([...due].map(([path, d]) => [path, { why: [...d.why], rules: [...d.rules] }]))

// Prints what a run must read, and with a run folder keeps it there as todo.json, with every record as it was then.
// A folder that already holds one is a resume, so its list is printed. Returns the exit code: 0 for nothing to read,
// 1 for something, 4 when a rule's change is unmarked.
export const printTodo = (scope, skillFolder) => {
  const { rules, unmarked } = readStandard(skillFolder)
  if (unmarked.length) return refuseUnmarked(skillFolder, unmarked)
  const saved = scope.runFolder && join(scope.runFolder, 'todo.json')
  let todo = saved ? readJSON(saved) : null
  if (!todo) {
    const log = trusted(readJSON(join(scope.repo, LOG)))
    if (!log && !scope.asJson) console.log(existsSync(join(scope.repo, LOG)) ? 'The log cannot be trusted, so everything is read again.' : 'No run has been logged here, so everything is read.')
    const view = viewNow(scope)
    const kept = proofsIn(scope.cfg)
    const records = recordsOf({ ...view, states: statesOf(log) })
    const { due, proofs } = dueFiles({ ...view, records, log, rules, kept })
    const hashes = Object.fromEntries(Object.entries(kept).map(([path, proof]) => [path, hashOf(proof)]))
    todo = { count: due.size + proofs.length, due: plain(due), proofs, sample: sampleOf(view.texts, due), skipped: view.texts.size - due.size, rules, files: records, kept: hashes }
    if (saved) save(saved, todo)
  }
  if (scope.asJson) console.log(JSON.stringify({ count: todo.count, files: todo.due, proofs: todo.proofs, sample: todo.sample }, null, 2))
  else {
    for (const [path, d] of Object.entries(todo.due)) console.log(`${path}  ->  ${d.rules.join(', ')}  (${d.why.join('; ')})`)
    for (const path of todo.proofs) console.log(`kept path ${path}  ->  prove it again`)
    if (todo.sample.length) console.log(`\nfor the reviewer to spot-check, skipped by this run:\n${todo.sample.map((path) => `  ${path}`).join('\n')}`)
    console.log(`\nfiles the last run already read: ${todo.skipped}\nto read: ${todo.count}`)
  }
  return todo.count ? 1 : 0
}

// Lines of shared-state.md: state | writers, as file:line, comma between | what can overlap | guard | verdict
const readStates = (path, files) => {
  const text = readFileSync(path, 'utf8')
  if (!/^open: 0\s*$/m.test(text)) throw new Error('shared-state.md does not end with "open: 0"')
  const states = {}
  for (const line of text.split('\n')) {
    const cells = line.replace(/^[-*]\s+/, '').split('|').map((c) => c.trim().replaceAll('`', ''))
    if (cells.length < 5) continue
    const writers = [...new Set(cells[1].split(/\s*[,;]\s*/).map((w) => w.replace(/(:\d+(-\d+)?)+$/, '')).filter(Boolean))]
    const unknown = writers.filter((path) => !files.includes(path))
    if (unknown.length || !writers.length) throw new Error(`shared-state.md: "${cells[0]}" names ${unknown.join(', ') || 'no file'} as a writer, which is no file of this repo`)
    states[cells[0]] = { writers, guard: cells[3], verdict: cells[4] }
  }
  return states
}

const addToBook = (repo, runFolder, run) => {
  const book = readBook(repo)
  book.runs = [run, ...book.runs.filter((r) => r.left === 0)].slice(0, RUNS)
  for (const line of linesOf(runFolder, 'decisions.md')) {
    const [, subject, reason] = line.replace(/^[-*]\s+/, '').match(/^`?([^:`]+)`?:\s+(.+)$/) ?? []
    if (subject) book.decisions = { [subject]: reason, ...Object.fromEntries(Object.entries(book.decisions).filter(([s]) => s !== subject)) }
  }
  const stands = ([subject]) => !/^[\w@.-]+(\/[\w@.[\]-]+)+$/.test(subject) || existsSync(join(repo, subject))
  book.decisions = Object.fromEntries(Object.entries(book.decisions).filter(stands).slice(0, DECISIONS))
  save(join(repo, LOGBOOK), book)
}

// Records a run from its folder. What counts as read is what todo.json listed and judged.txt names, as it read then, so
// a file main changed since is still due. What the branch itself changed counts, because the reviewer reads the diff.
// A file left unread gets no record, and the list in the run folder becomes what is left.
export const writeRunLog = (scope, skillFolder, breaks) => {
  const { repo, runFolder, files } = scope
  const { unmarked } = readStandard(skillFolder)
  if (unmarked.length) return refuseUnmarked(skillFolder, unmarked)
  if (breaks) throw new Error(`${breaks} breaks are still counted`)
  const todo = readJSON(join(runFolder, 'todo.json'))
  if (!todo) throw new Error(`${join(runFolder, 'todo.json')} is missing; --todo --run <run folder> writes it when a run starts`)
  readBook(repo)
  const now = viewNow(scope)
  const before = readBefore(scope, now)
  const to = (path) => before.nowAt.get(path) ?? path
  const judged = new Set(linesOf(runFolder, 'judged.txt'))
  const wasJudged = (path) => judged.has(path) || judged.has(to(path))

  const statePath = join(runFolder, 'shared-state.md')
  const stateDue = Object.values(todo.due).some((d) => d.rules.includes('shared-state'))
  if (stateDue && !existsSync(statePath)) throw new Error(`${statePath} is missing, and files that may write shared state were due`)
  const old = Object.fromEntries(Object.entries(statesOf(before.log)).map(([name, s]) => [name, { ...s, writers: s.writers.map(to).filter((path) => files.includes(path)) }]))
  const states = Object.fromEntries(Object.entries({ ...old, ...(existsSync(statePath) ? readStates(statePath, files) : {}) }).filter(([, s]) => s.writers.length))

  // The log as it would stand had the run landed where it was read, which is then held against main as the branch has it.
  const read = {
    rules: todo.rules,
    files: Object.fromEntries(Object.entries(todo.files).filter(([path]) => !(path in todo.due) || wasJudged(path))),
    kept: Object.fromEntries(Object.entries(todo.kept).filter(([path]) => !todo.proofs.includes(path) || judged.has(path))),
  }
  const records = recordsOf({ ...before, states: statesOf(before.log) })
  const held = dueFiles({ ...before, records, log: read, rules: todo.rules, kept: before.kept })
  const left = new Map([...held.due].map(([path, d]) => [to(path), d]).filter(([path]) => now.texts.has(path)))
  const kept = proofsIn(scope.cfg)
  const proofsLeft = held.proofs.filter((path) => path in kept)

  const final = Object.fromEntries(Object.entries(recordsOf({ ...now, states })).filter(([path]) => !left.has(path)))
  const proved = Object.fromEntries(Object.entries(kept).filter(([path]) => !proofsLeft.includes(path)).map(([path, proof]) => [path, hashOf(proof)]))
  const written = Object.fromEntries(Object.entries(states).map(([name, s]) => [name, { ...s, writers: s.writers.join(', ') }]))
  save(join(repo, LOG), sealed({ ran: today(), rules: todo.rules, files: final, states: written, kept: proved }))
  const count = left.size + proofsLeft.length
  addToBook(repo, runFolder, { ran: today(), read: (todo.first ?? todo.count) - count, skipped: todo.skipped, left: count })
  format(repo)
  if (count) save(join(runFolder, 'todo.json'), { ...todo, first: todo.first ?? todo.count, count, due: plain(new Map([...held.due].filter(([path]) => now.texts.has(to(path))))), proofs: proofsLeft, files: records, kept: Object.fromEntries(Object.entries(before.kept).map(([path, proof]) => [path, hashOf(proof)])) })
  if (count) writeFileSync(join(runFolder, 'judged.txt'), '')
  for (const path of [...left.keys(), ...proofsLeft]) console.log(`not read: ${path}`)
  console.log(`logged in ${FOLDER}/: ${Object.keys(final).length} files, ${Object.keys(states).length} shared states\nleft unread: ${count}`)
  return count ? 1 : 0
}

const repoName = (repo) => {
  try {
    return basename(execFileSync('git', ['-C', repo, 'remote', 'get-url', 'origin'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(), '.git')
  } catch {
    return basename(repo)
  }
}

// Takes back what the log says about a file or a kept path, and about the whole rule once it was missed twice here.
const recordMiss = (repo, rule, path, why, statsPath) => {
  const log = trusted(readJSON(join(repo, LOG)))
  if (!log) throw new Error('there is no log here to correct')
  if (!(rule in log.rules)) throw new Error(`no rule called ${rule}; the rules are ${Object.keys(log.rules).join(', ')}`)
  const records = rule === KEPT_RULE ? log.kept : log.files
  if (!(path in records)) throw new Error(`the log never said ${path} was read`)
  if (!why || why.startsWith('--')) throw new Error('say what was missed')
  delete records[path]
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
  console.log(`the next run here reads ${again ? `everything for ${rule}` : path} again`)
  if (!statsPath) return
  const name = repoName(repo)
  const repos = updateShared(statsPath, NO_TALLY, (stats) => ((stats.misses ??= {})[rule] = [...new Set([...(stats.misses[rule] ?? []), name])]))
  if (repos.length >= REPOS_TO_RECHECK) console.log(`${rule} was missed in ${repos.join(' and ')}: make the rule plainer, then mark it "meaning" so every repo is read for it again`)
}

// Handles --rule and --miss, which need no count. Returns an exit code, or null when the arguments ask for neither.
export const correctLog = (argv) => {
  const at = (flag) => argv.indexOf(flag)
  const statsPath = at('--stats') < 0 ? null : resolve(argv[at('--stats') + 1])
  if (at('--rule') >= 0) {
    const [rule, kind] = argv.slice(at('--rule') + 1)
    const version = markRule(statsPath && dirname(statsPath), rule, kind)
    if (kind === 'meaning') updateShared(statsPath, NO_TALLY, (stats) => delete stats.misses?.[rule])
    console.log(`${rule} is at version ${version}`)
    return 0
  }
  if (at('--miss') >= 0) {
    const [rule, path, why] = argv.slice(at('--miss') + 1)
    recordMiss(resolve(at('--miss') > 0 ? argv[0] : '.'), rule, path, why, statsPath)
    return 0
  }
  return null
}
