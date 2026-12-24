// Works out what a conventions run must read again, and what it left unread. Each file's record holds a print of everything its verdict rested
// on: its own text, and what it covers, names or shares state with. A record that no longer matches is due.
import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import { CODE, stemOf, testSubject } from './FileNameUtility.mjs'
import { FOLDER } from './SettingsUtility.mjs'

const MD = /\.(md|markdown)$/i
const SCRIPT = /\.(sh|bash|zsh|sql)$/
const NOT_READ = /(^|\/)node_modules\/|\.min\./
const TESTING = /test|spec|replay/i
const COMMENT = /^\s*(#(?!!)|\/\/|\/\*|\*|--|<!--)|\s\/\/ /m
const TEST_NAME = /(^|[^a-z])(tests?|spec|selftest|replay)(?![a-z])|(Tests?|Spec|Self[Tt]est|Replay)(?![a-z])/
const COMMON = /^(index|main|mod|lib|__init__)$/
const TWO_WORDS = /[a-z\d][A-Z]|[A-Z]{2}[a-z]/
const LETTER = '[\\p{L}\\p{M}\\p{N}_.@-]'
// A path in prose, a path with a folder like (shop) or [id] in it, and whatever is quoted or linked whole.
const NAMED_AS = [new RegExp(`${LETTER}+(?:/${LETTER}+)*`, 'gu'), /[\p{L}\p{M}\p{N}_.@()[\]/-]+/gu, /`([^`\n]+)`/g, /\]\(([^)\s]+)\)/g]
const SCRIPT_RUN = /\b(?:npm|pnpm|yarn|bun) (?:run )?([\w:-]+)/g
const NOT_MD = ['folders', 'names', 'migrations', 'shared-state', 'tests', 'comments']
const SAMPLE = 5

export const KEPT_RULE = 'what-stays-as-it-is'
export const hashOf = (text) => createHash('sha256').update(text).digest('hex').slice(0, 12)
export const fingerprint = (text) => hashOf(text.replace(/\r\n/g, '\n'))
export const isRead = (path, text) =>
  !NOT_READ.test(path) && !path.startsWith(`${FOLDER}/`) && (CODE.test(path) || SCRIPT.test(path) || MD.test(path) || text.startsWith('#!'))

// The seal covers the parsed log, so a formatter can't break it and a hand edit or a bad merge does.
const sealOf = ({ seal, ...log }) => hashOf(JSON.stringify(log))
export const sealed = (log) => ({ ...log, seal: sealOf(log) })
// A file's own print, from its record.
export const ownPrint = (record) => record?.split(' ')[0]
export const isSealed = (log) => Boolean(log?.files && log.rules && log.states && log.kept && log.seal === sealOf(log))

// Whether a rule of the standard has anything to say about a file. A rule not named here reads every file.
const applies = (rule, path, text) => {
  if (rule === KEPT_RULE) return false
  if (rule === 'md-files') return MD.test(path)
  if (NOT_MD.includes(rule) && MD.test(path)) return false
  if (rule === 'tests') return TESTING.test(path) || TESTING.test(text)
  if (rule === 'comments') return COMMENT.test(text)
  return true
}

const nameOf = (path) => path.split('/').pop()
const isTest = (path) => testSubject(nameOf(path)) !== null || TEST_NAME.test(nameOf(path)) || /(^|\/)(__tests__|tests?)\//.test(path)
const codeSubjects = (texts) => {
  const byStem = new Map()
  for (const path of texts.keys()) {
    if (!CODE.test(path) || testSubject(nameOf(path)) !== null) continue
    const stem = stemOf(nameOf(path))
    byStem.set(stem, [...(byStem.get(stem) ?? []), path])
  }
  return byStem
}

// The record of every file: "<own print> <rule>:<print of what it rests on> ...".
// tracked: path -> a function that gives the print of any file in the repo. scripts: package.json's scripts.
export const recordsOf = ({ texts, tracked, scripts, states }) => {
  const byName = new Map()
  const byWord = new Map()
  const folders = new Set()
  for (const path of tracked.keys()) {
    byName.set(nameOf(path), [...(byName.get(nameOf(path)) ?? []), path])
    const stem = stemOf(nameOf(path))
    if (CODE.test(path) && TWO_WORDS.test(stem)) byWord.set(stem, [...(byWord.get(stem) ?? []), path])
    for (let at = path.indexOf('/'); at > 0; at = path.indexOf('/', at + 1)) folders.add(path.slice(0, at))
  }
  const named = (text) => {
    const found = new Set()
    const spelled = NAMED_AS.flatMap((pattern) => [...text.matchAll(pattern)].map((m) => m[1] ?? m[0]))
    for (const token of new Set(spelled.map((raw) => raw.replace(/^\.\/|[./]+$/g, '')))) {
      if (tracked.has(token)) found.add(`${token} ${tracked.get(token)()}`)
      else if (folders.has(token)) found.add(`${token}/`)
      else for (const path of (token.includes('.') ? byName : byWord).get(token) ?? []) found.add(`${path} ${tracked.get(path)()}`)
    }
    for (const [, name] of text.matchAll(SCRIPT_RUN)) if (scripts[name]) found.add(`npm ${name} ${scripts[name]}`)
    return [...found].sort()
  }
  const byStem = codeSubjects(texts)
  const covered = (path, text) => {
    const subject = testSubject(nameOf(path))
    const words = new Set(text.match(/\w+/g))
    const imports = new Set([...text.matchAll(/['"](\.[^'"\n]*)['"]/g)].map((m) => posix.join(posix.dirname(path), m[1])))
    const isImported = (p) => [p, p.replace(/\.[^./]+$/, ''), posix.dirname(p)].some((form, i) => imports.has(form) && (i < 2 || COMMON.test(stemOf(nameOf(p)))))
    const isNamed = (stem) => stem === subject || (stem.length > 3 && !COMMON.test(stem) && words.has(stem))
    return [...byStem].flatMap(([stem, paths]) => paths.filter((p) => p !== path && (isNamed(stem) || isImported(p)))).map((p) => tracked.get(p)()).sort()
  }
  const shared = new Map()
  for (const { writers } of Object.values(states)) {
    for (const path of writers) shared.set(path, [...(shared.get(path) ?? []), ...writers.filter((w) => w !== path && tracked.has(w)).map((w) => tracked.get(w)())])
  }
  const records = {}
  for (const path of [...texts.keys()].sort()) {
    const text = texts.get(path)
    const rests = MD.test(path)
      ? [['md-files', named(text)]]
      : [['tests', isTest(path) ? covered(path, text) : []], ['shared-state', (shared.get(path) ?? []).sort()]]
    records[path] = [fingerprint(text), ...rests.filter(([, on]) => on.length).map(([rule, on]) => `${rule}:${hashOf(on.join('\n'))}`)].join(' ')
  }
  return records
}

const WHY = { tests: 'covers a changed file', 'md-files': 'names something that changed', 'shared-state': 'shares state with a changed file' }

const partsOf = (record = '') => {
  const [own, ...rests] = record.split(' ')
  return { own, ...Object.fromEntries(rests.map((rest) => rest.split(':'))) }
}

// The log's states with each writer that only moved named where it is now.
export const statesNow = (states, log, texts) => {
  const at = new Map([...texts].filter(([path]) => !(path in (log?.files ?? {}))).map(([path, text]) => [fingerprint(text), path]))
  return Object.fromEntries(Object.entries(states).map(([name, state]) => [name, { ...state, writers: state.writers.map((path) => (texts.has(path) ? path : (at.get(partsOf(log.files[path]).own) ?? path))) }]))
}

// Compares the records as they are now with the last run's log, or null. kept: path -> proof.
// Returns due: path -> { why, rules }, and the kept paths to prove again.
export const dueFiles = ({ texts, records, log, rules, kept }) => {
  const due = new Map()
  const mark = (path, rule, why) => {
    if (!(rule in rules)) return
    const entry = due.get(path) ?? { why: new Set(), rules: new Set() }
    entry.rules.add(rule)
    entry.why.add(why)
    due.set(path, entry)
  }
  const known = log?.files ?? {}
  const gone = new Map(Object.keys(known).filter((path) => !texts.has(path)).map((path) => [known[path].split(' ')[0], path]))
  for (const [path, record] of Object.entries(records)) {
    const text = texts.get(path)
    const [own, ...rests] = record.split(' ')
    const from = path in known ? path : gone.get(own)
    const [ownBefore, ...restsBefore] = (known[from] ?? '').split(' ')
    if (own !== ownBefore) {
      for (const rule of Object.keys(rules)) if (applies(rule, path, text)) mark(path, rule, !log ? 'never read' : from ? 'edited' : 'not read yet')
      continue
    }
    if (from !== path) for (const rule of Object.keys(rules)) if (applies(rule, path, text) && (['folders', 'names', 'md-files'].includes(rule) || !applies(rule, from, text))) mark(path, rule, `moved from ${from}`)
    const ruleOf = (rest) => rest.split(':')[0]
    for (const rule of new Set([...rests.filter((r) => !restsBefore.includes(r)), ...restsBefore.filter((r) => !rests.includes(r))].map(ruleOf))) mark(path, rule, WHY[rule])
  }
  for (const rule of Object.keys(rules)) {
    if (!log || log.rules[rule] === rules[rule]) continue
    const why = log.rules[rule] === undefined ? `${rule} is a new rule` : log.rules[rule] === 0 ? `${rule} missed something here` : `${rule} changed`
    for (const [path, text] of texts) if (applies(rule, path, text)) mark(path, rule, why)
  }
  const proofs = Object.entries(kept).filter(([path, proof]) => log?.kept[path] !== hashOf(proof) || log.rules[KEPT_RULE] !== rules[KEPT_RULE]).map(([path]) => path)
  return { due, proofs }
}

// Which files nobody vouches for as they are now: path -> the rules to read it by. A log vouches for a record it holds,
// and this run for one it judged. The reviewer reads the branch's diff, so it vouches for a new file whole, and for changed
// text where the text before it was vouched for, but never for what else a verdict rests on. logs are this branch's and
// main's; read is path on main -> { record, main, rules }, each judgement with main's record and the rules as they were
// then. What doubted holds was missed before this run, so only this run's own judgement counts for it.
export const unreadFiles = ({ texts, records, logs, rules, read, before, takenBack, doubted, statesRead }) => {
  const left = new Map()
  const logged = logs.map((log) => ({ log, gone: new Map(Object.keys(log.files).filter((path) => !texts.has(path)).map((path) => [partsOf(log.files[path]).own, path])) }))
  for (const [path, record] of Object.entries(records)) {
    if (takenBack.files.has(path)) continue
    const was = before.wasAt.get(path) ?? path
    const now = partsOf(record)
    const main = partsOf(before.records[was]).own
    const isNew = before.added.has(path)
    const vouchers = []
    if (read[was]) vouchers.push({ ...read[was], parts: partsOf(read[was].record), judged: true })
    if (!doubted.files.has(path)) {
      for (const { log, gone } of logged) {
        const held = log.files[path] ?? log.files[was]
        const from = held === undefined ? gone.get(now.own) : undefined
        if (held !== undefined || from) vouchers.push({ parts: partsOf(held ?? log.files[from]), rules: log.rules, moved: Boolean(from) })
      }
    }
    const knowsText = ({ parts, judged, main: then }) => parts.own === now.own || (now.own !== main && (parts.own === main || Boolean(judged && partsOf(then).own === main)))
    const byText = vouchers.filter(knowsText)
    const due = new Set()
    for (const rule of Object.keys(rules)) {
      if (!applies(rule, path, texts.get(path)) || takenBack.rules.has(rule) || isNew) continue
      const byRule = byText.filter((v) => v.rules[rule] === rules[rule] && (v.judged || !doubted.rules.has(rule)) && !(v.moved && ['folders', 'names', 'md-files'].includes(rule)))
      const isRest = ['md-files', 'tests', 'shared-state'].includes(rule)
      if (!byRule.length || (isRest && !byRule.some((v) => v.parts[rule] === now[rule]) && !(rule === 'shared-state' && statesRead(path)))) due.add(rule)
    }
    if (due.size) left.set(path, due)
  }
  return left
}

// Files the run skips, picked at random, that the reviewer reads to test the log itself.
export const sampleOf = (texts, due) => {
  const unread = [...texts.keys()].filter((path) => !due.has(path))
  const sample = []
  while (sample.length < SAMPLE && unread.length) sample.push(...unread.splice(Math.floor(Math.random() * unread.length), 1))
  return sample
}
