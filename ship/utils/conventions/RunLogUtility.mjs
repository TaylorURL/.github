// Works out what a conventions run must read again. Each file's record holds a print of everything its verdict rested
// on: its own text, and what it covers, names or shares state with. A record that no longer matches is due.
import { createHash } from 'node:crypto'
import { CODE, stemOf, testSubject } from './FileNameUtility.mjs'

const MD = /\.(md|markdown)$/i
const SCRIPT = /\.(sh|bash|zsh|sql)$/
const NOT_READ = /(^|\/)node_modules\/|\.min\./
const TESTING = /test|spec|replay/i
const COMMENT = /^\s*(#(?!!)|\/\/|\/\*|\*|--|<!--)|\s\/\/ /m
const PATH_LIKE = /[\w.@()[\]-]+(?:\/[\w.@()[\]-]+)*/g
const SCRIPT_RUN = /\bnpm (?:run )?([\w:-]+)/g
const NOT_MD = ['folders', 'names', 'migrations', 'shared-state', 'tests', 'comments']
const SAMPLE = 5

export const KEPT_RULE = 'what-stays-as-it-is'
export const hashOf = (text) => createHash('sha256').update(text).digest('hex').slice(0, 12)
export const fingerprint = (text) => hashOf(text.replace(/\r\n/g, '\n'))
export const isRead = (path, text) =>
  !NOT_READ.test(path) && !path.startsWith('conventions/') && (CODE.test(path) || SCRIPT.test(path) || MD.test(path) || text.startsWith('#!'))

// The seal covers the parsed log, so a formatter can't break it and a hand edit or a bad merge does.
const sealOf = ({ seal, ...log }) => hashOf(JSON.stringify(log))
export const sealed = (log) => ({ ...log, seal: sealOf(log) })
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
  const folders = new Set()
  for (const path of tracked.keys()) {
    byName.set(nameOf(path), [...(byName.get(nameOf(path)) ?? []), path])
    for (let at = path.indexOf('/'); at > 0; at = path.indexOf('/', at + 1)) folders.add(path.slice(0, at))
  }
  const named = (text) => {
    const found = new Set()
    for (const [raw] of text.matchAll(PATH_LIKE)) {
      const token = raw.replace(/^\.\/|[.)]+$/g, '')
      if (tracked.has(token)) found.add(`${token} ${tracked.get(token)()}`)
      else if (folders.has(token)) found.add(`${token}/`)
      else if (token.includes('.') && byName.has(token)) for (const path of byName.get(token)) found.add(`${path} ${tracked.get(path)()}`)
    }
    for (const [, name] of text.matchAll(SCRIPT_RUN)) if (scripts[name]) found.add(`npm ${name} ${scripts[name]}`)
    return [...found].sort()
  }
  const byStem = codeSubjects(texts)
  const covered = (path, text) => {
    const subject = testSubject(nameOf(path))
    const words = new Set(text.match(/\w+/g))
    return [...byStem].filter(([stem]) => stem === subject || (stem.length > 3 && words.has(stem))).flatMap(([, paths]) => paths).filter((p) => p !== path).map((p) => tracked.get(p)()).sort()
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
      : [['tests', testSubject(nameOf(path)) !== null || /(^|\/)(__tests__|tests?)\//.test(path) ? covered(path, text) : []], ['shared-state', (shared.get(path) ?? []).sort()]]
    records[path] = [fingerprint(text), ...rests.filter(([, on]) => on.length).map(([rule, on]) => `${rule}:${hashOf(on.join('\n'))}`)].join(' ')
  }
  return records
}

const WHY = { tests: 'covers a changed file', 'md-files': 'names something that changed', 'shared-state': 'shares state with a changed file' }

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

// Files the run skips, picked at random, that the reviewer reads to test the log itself.
export const sampleOf = (texts, due) => {
  const unread = [...texts.keys()].filter((path) => !due.has(path))
  const sample = []
  while (sample.length < SAMPLE && unread.length) sample.push(...unread.splice(Math.floor(Math.random() * unread.length), 1))
  return sample
}
