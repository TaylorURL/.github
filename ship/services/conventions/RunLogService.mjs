// Says what a conventions run must read, records what it read, and takes back a record that proved wrong.
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { KEPT_RULE, dueFiles, hashOf, isSealed, ownPrint, recordsOf, sampleOf, sealed, statesNow, unreadFiles } from '../../utils/conventions/RunLogUtility.mjs'
import { FOLDER, LOG, LOGBOOK, settingsPath } from '../../utils/conventions/SettingsUtility.mjs'
import { parsed, proofsIn, viewBefore, viewNow } from './BranchService.mjs'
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
}

const refuseUnmarked = (skillFolder, unmarked) => {
  for (const rule of unmarked) console.log([`${rule}: its words changed and nobody has said what the change was`, ...changedLines(skillFolder, rule).slice(0, 20).map((l) => `  ${l.slice(0, 200)}`)].join('\n'))
  console.log('\nOn the Mac mini, for each rule above: node ~/.claude/skills/conventions/CheckerRunService.mjs --rule <rule> wording|meaning')
  return UNMARKED
}
const linesOf = (runFolder, name) => (existsSync(join(runFolder, name)) ? readFileSync(join(runFolder, name), 'utf8').split('\n').map((l) => l.trim()).filter(Boolean) : [])
const plain = (due) => Object.fromEntries([...due].map(([path, d]) => [path, { why: [...d.why], rules: [...d.rules] }]))

const hashesOf = (kept) => Object.fromEntries(Object.entries(kept).map(([path, proof]) => [path, hashOf(proof)]))
const linesOut = (paths) => paths.map((path) => `  ${path}`).join('\n')

const missesIn = (logs) => [...new Map(logs.flatMap((log) => trusted(log)?.misses ?? []).map((miss) => [miss.id, miss])).values()]

// A run knows a file by its path on main, so a rename on the branch doesn't lose what was read.
const byMain = (records, before) => Object.fromEntries(Object.entries(records).map(([path, record]) => [before.wasAt.get(path) ?? path, record]))

// Prints what a run must read, and with a run folder keeps it there as todo.json, with every record as it was then.
// A folder that holds an unfinished one is a resume, so its list is printed. Returns the exit code: 0 for nothing to read,
// 1 for something, 4 when a rule's change is unmarked.
export const printTodo = (scope, skillFolder) => {
  const { rules, unmarked } = readStandard(skillFolder)
  if (unmarked.length) return refuseUnmarked(skillFolder, unmarked)
  const saved = scope.runFolder && join(scope.runFolder, 'todo.json')
  let todo = saved ? readJSON(saved) : null
  if (!todo?.count) {
    const log = trusted(readJSON(join(scope.repo, LOG)))
    if (!log && !scope.asJson) console.log(existsSync(join(scope.repo, LOG)) ? 'The log cannot be trusted, so everything is read again.' : 'No run has been logged here, so everything is read.')
    const view = viewNow(scope)
    const kept = proofsIn(scope.cfg)
    const records = recordsOf({ ...view, states: statesNow(statesOf(log), log, view.texts) })
    const { due, proofs } = dueFiles({ ...view, records, log, rules, kept })
    todo = { count: due.size + proofs.length, due: plain(due), proofs, sample: sampleOf(view.texts, due), skipped: view.texts.size - due.size }
    if (saved) {
      const before = viewBefore(scope, view)
      const mains = recordsOf({ ...before, states: statesOf(log) })
      const known = log?.misses ?? []
      const settled = missesIn([before.log, ...before.pastLogs]).filter(({ id }) => !known.some((miss) => miss.id === id) && log).map(({ id }) => id)
      save(saved, { ...todo, rules, files: byMain(records, before), names: Object.fromEntries(before.wasAt), mains, kept: hashesOf(kept), known, settled, read: {}, proved: {} })
    }
  }
  if (scope.asJson) console.log(JSON.stringify({ count: todo.count, files: todo.due, proofs: todo.proofs, sample: todo.sample }, null, 2))
  else {
    for (const [path, d] of Object.entries(todo.due)) console.log(`${path}  ->  ${d.rules.join(', ')}  (${d.why.join('; ')})`)
    for (const path of todo.proofs) console.log(`kept path ${path}  ->  prove it again`)
    if (todo.sample.length) console.log(`\nfor the reviewer to spot-check, skipped by this run:\n${linesOut(todo.sample)}`)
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

// Another branch may have landed a rule's newer version.
const newest = (rules, logs) => Object.fromEntries(Object.entries(rules).map(([rule, version]) => [rule, Math.max(version, ...logs.map((log) => log.rules[rule] ?? 0))]))

// Records a run from its folder: only what the log, judged.txt or the reviewer of the branch's diff vouches for as it is
// now. A file left unread gets no record, and todo.json then lists what is left. Returns 1 while something is.
export const writeRunLog = (scope, skillFolder, breaks) => {
  const { repo, runFolder, files } = scope
  const { unmarked } = readStandard(skillFolder)
  if (unmarked.length) return refuseUnmarked(skillFolder, unmarked)
  if (breaks) throw new Error(`${breaks} breaks are still counted`)
  const todo = readJSON(join(runFolder, 'todo.json'))
  if (!todo?.known) throw new Error(`${join(runFolder, 'todo.json')} is missing; --todo --run <run folder> writes it when a run starts`)
  readBook(repo)
  const log = trusted(readJSON(join(repo, LOG)))
  const now = viewNow(scope)
  const before = viewBefore(scope, now)
  const names = { ...todo.names, ...Object.fromEntries(before.wasAt) }
  const onMain = (path) => names[path] ?? path
  const judged = linesOf(runFolder, 'judged.txt')
  for (const path of judged) {
    const was = onMain(path)
    if (was in todo.files) todo.read[was] = { record: todo.files[was], main: todo.mains[was], rules: todo.rules }
    if (path in todo.kept) todo.proved[path] = todo.kept[path]
  }

  const statePath = join(runFolder, 'shared-state.md')
  if (!existsSync(statePath) && Object.values(todo.due).some((d) => d.rules.includes('shared-state'))) throw new Error(`${statePath} is missing, and files that may write shared state were due`)
  const listed = existsSync(statePath) ? readStates(statePath, files) : {}
  const nowPath = (path) => (files.includes(path) ? path : (before.nowAt.get(onMain(path)) ?? path))
  const old = Object.fromEntries(Object.entries(statesNow(statesOf(log), log, now.texts)).map(([name, s]) => [name, { ...s, writers: s.writers.map(nowPath).filter((path) => files.includes(path)) }]))
  const states = Object.fromEntries(Object.entries({ ...old, ...listed }).filter(([, s]) => s.writers.length))
  const records = recordsOf({ ...now, states })
  // The spot-check is the only way a file the log passed wrongly is read again, so no run is logged without it.
  const spotted = new Set([...(todo.spotted ?? []), ...(todo.sample ?? []).filter((path) => judged.some((p) => onMain(p) === onMain(path)))])
  const unspotted = (todo.sample ?? []).filter((path) => !spotted.has(path) && nowPath(path) in records)
  if (unspotted.length) throw new Error(`the spot-check is not read: ${unspotted.join(', ')}. Read each by every rule, take back any break with --miss, and add it to judged.txt`)
  todo.spotted = [...spotted]
  // A list of a state's writers holds only while each of them is as it was when the run read them.
  const at = existsSync(statePath) ? statSync(statePath).mtimeMs : 0
  const listing = todo.listing?.at === at ? todo.listing : { at, files: todo.files }
  const isAsRead = (writer) => !(writer in records) || ownPrint(records[writer]) === ownPrint(listing.files[onMain(writer)])
  const statesRead = (path) => Object.entries(states).every(([name, s]) => !s.writers.includes(path) || (name in listed && s.writers.every(isAsRead)))

  const logs = [log, trusted(before.log)].filter(Boolean)
  const rules = newest(todo.rules, logs)
  before.records = recordsOf({ ...before, states: statesOf(log) })
  // What --miss took back since the run started, here or on main, stays taken back: the next run reads it.
  const isOld = (miss) => todo.settled.includes(miss.id) || todo.known.some(({ id }) => id === miss.id)
  const open = missesIn([log, before.log, ...before.pastLogs]).filter((miss) => !isOld(miss))
  const kept = hashesOf(proofsIn(scope.cfg))
  const isMissed = (misses, path) => misses.some((miss) => miss.path && (nowPath(miss.path) === path || onMain(miss.path) === onMain(path) || (miss.print && miss.print === ownPrint(records[path]))))
  const heldBy = (misses) => ({
    files: new Set(Object.keys(records).filter((path) => isMissed(misses, path))),
    kept: new Set(Object.keys(kept).filter((path) => isMissed(misses, path))),
    rules: new Set(misses.filter((miss) => !miss.path).map((miss) => miss.rule)),
  })
  const takenBack = heldBy(open)
  const doubted = heldBy(todo.known)
  const left = unreadFiles({ ...now, records, logs, rules, read: todo.read, before, takenBack, doubted, statesRead })
  const keptBefore = hashesOf(before.kept)
  const isLogged = (path) => !doubted.kept.has(path) && !doubted.rules.has(KEPT_RULE) && logs.some((l) => l.kept[path] === kept[path] && l.rules[KEPT_RULE] === rules[KEPT_RULE])
  const isProved = (path) => isLogged(path) || todo.proved[path] === kept[path] || keptBefore[path] !== kept[path]
  const proofsLeft = takenBack.rules.has(KEPT_RULE) ? [] : Object.keys(kept).filter((path) => !takenBack.kept.has(path) && !isProved(path))

  const final = Object.fromEntries(Object.entries(records).filter(([path]) => !left.has(path) && !takenBack.files.has(path)))
  const proved = Object.fromEntries(Object.entries(kept).filter(([path]) => !proofsLeft.includes(path) && !takenBack.kept.has(path)))
  const written = Object.fromEntries(Object.entries(states).map(([name, s]) => [name, { ...s, writers: s.writers.join(', ') }]))
  const versions = Object.fromEntries(Object.entries(rules).map(([rule, version]) => [rule, takenBack.rules.has(rule) ? 0 : version]))
  const misses = open.map((miss) => (miss.path ? { ...miss, path: nowPath(miss.path) } : miss)).filter((miss) => !miss.path || miss.path in records || miss.path in kept)
  save(join(repo, LOG), sealed({ ran: today(), rules: versions, files: final, states: written, kept: proved, misses }))
  const count = left.size + proofsLeft.length
  addToBook(repo, runFolder, { ran: today(), read: Object.keys(todo.read).length + Object.keys(todo.proved).length, skipped: todo.skipped, spotted: spotted.size, left: count })
  format(repo)

  const due = Object.fromEntries([...left].map(([path, by]) => [path, { why: ['left unread'], rules: [...by] }]))
  save(join(runFolder, 'todo.json'), { ...todo, count, due, proofs: proofsLeft, rules, listing, files: byMain(records, before), names, mains: before.records, kept })
  writeFileSync(join(runFolder, 'judged.txt'), '')
  for (const [path, by] of left) console.log(`not read: ${path}  ->  ${[...by].join(', ')}`)
  for (const path of proofsLeft) console.log(`not read: ${path}  ->  prove it again`)
  if (misses.length) console.log(`taken back by --miss, for the next run to read:\n${linesOut(misses.map((miss) => miss.path ?? miss.rule))}`)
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
  const taken = { rule, path, print: rule === KEPT_RULE ? null : records[path].split(' ')[0] }
  delete records[path]
  const book = readBook(repo)
  book.misses = [{ found: today(), rule, path, why, open: true }, ...book.misses].slice(0, MISSES)
  const open = book.misses.filter((m) => m.rule === rule && m.open)
  const again = open.length >= MISSES_TO_RECHECK
  log.misses = [...(log.misses ?? []), { id: randomUUID().slice(0, 8), ...taken }]
  if (again) {
    log.rules[rule] = 0
    log.misses.push({ id: randomUUID().slice(0, 8), rule })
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
