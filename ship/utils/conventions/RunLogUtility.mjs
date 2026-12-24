// Works out what a conventions run must read again, from what the last run read and what is there now.
import { createHash } from 'node:crypto'
import { CODE, stemOf } from './FileNameUtility.mjs'

export const MD = /\.(md|markdown)$/i
const SCRIPT = /\.(sh|bash|zsh|sql)$/
const NOT_READ = /(^|\/)(vendor|dist|build|node_modules)\/|\.min\./
const TESTING = /test|spec|replay/i
const COMMENT = /^\s*(#(?!!)|\/\/|\/\*|\*|--|<!--)|\s\/\/ /m
// Names too common to say which file a line means.
const COMMON = new Set(['index', 'main', 'mod', 'lib', '__init__', 'page', 'layout', 'route'])
const PLACE_RULES = ['folders', 'names']
const SAMPLE = 5

export const hashOf = (text) => createHash('sha256').update(text).digest('hex').slice(0, 12)
export const fingerprint = (text) => hashOf(text.replace(/\r\n/g, '\n'))
export const isRead = (path, text) =>
  !NOT_READ.test(path) && !path.startsWith('conventions/') && (CODE.test(path) || SCRIPT.test(path) || MD.test(path) || text.startsWith('#!'))

// The seal covers the parsed log, so a formatter can't break it and a hand edit or a bad merge does.
const sealOf = ({ seal, ...log }) => hashOf(JSON.stringify(log))
export const sealed = (log) => ({ ...log, seal: sealOf(log) })
export const isSealed = (log) => Boolean(log?.files && log.rules && log.states && log.kept && log.seal === sealOf(log))

// Whether a rule of the standard has anything to say about a file. A rule not named here reads every file.
export const applies = (rule, path, text) => {
  if (rule === 'what-stays-as-it-is') return false
  if (rule === 'md-files') return MD.test(path)
  if (['folders', 'names', 'migrations', 'shared-state', 'tests', 'comments'].includes(rule) && MD.test(path)) return false
  if (rule === 'tests') return TESTING.test(path) || TESTING.test(text)
  if (rule === 'comments') return COMMENT.test(text)
  return true
}

const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const wordIn = (words) => (words.length ? new RegExp(`(?<![\\w-])(?:${words.map(escaped).join('|')})(?![\\w-])`) : null)

// texts: path -> text of each file a run reads. log: the last run's, or null. rules: rule -> version. kept: path -> proof.
// Returns due: path -> { why, rules }, the kept paths to prove again, and unread files for the reviewer to spot-check.
export const dueFiles = ({ texts, log, rules, kept, random = Math.random }) => {
  const due = new Map()
  const mark = (path, rule, why) => {
    const entry = due.get(path) ?? { why: new Set(), rules: new Set() }
    entry.rules.add(rule)
    entry.why.add(why)
    due.set(path, entry)
  }
  const names = Object.keys(rules)
  const prints = new Map([...texts].map(([path, text]) => [path, fingerprint(text)]))
  const known = log?.files ?? {}
  const gone = Object.keys(known).filter((path) => !texts.has(path))
  const goneByPrint = new Map(gone.map((path) => [known[path], path]))
  const touched = [...gone]

  for (const [path, print] of prints) {
    if (known[path] === print) continue
    const from = path in known ? undefined : goneByPrint.get(print)
    touched.push(path)
    const why = !log ? 'never read' : from ? `moved from ${from}` : path in known ? 'edited' : 'not read yet'
    for (const rule of from ? PLACE_RULES : names) if (rule in rules && applies(rule, path, texts.get(path))) mark(path, rule, why)
  }
  for (const rule of names) {
    if (!log || log.rules[rule] === rules[rule]) continue
    const why = log.rules[rule] === undefined ? `${rule} is a new rule` : log.rules[rule] === 0 ? `${rule} missed something here` : `${rule} changed`
    for (const [path, text] of texts) if (applies(rule, path, text)) mark(path, rule, why)
  }

  if (log && touched.length) {
    const code = touched.filter((path) => !MD.test(path))
    const subjects = code.map((path) => (COMMON.has(stemOf(path.split('/').pop())) ? path.split('/').at(-2) : stemOf(path.split('/').pop())))
    const subject = wordIn(subjects.filter((s) => s?.length > 3))
    const named = wordIn(touched.flatMap((path) => (COMMON.has(stemOf(path.split('/').pop())) ? [path] : [path, path.split('/').pop()])))
    for (const [path, text] of texts) {
      if (due.get(path)?.why.has('edited') || due.get(path)?.why.has('not read yet')) continue
      if ('tests' in rules && subject && TESTING.test(path) && applies('tests', path, text) && subject.test(text)) mark(path, 'tests', 'covers a changed file')
      if ('md-files' in rules && MD.test(path) && named?.test(text)) mark(path, 'md-files', `names ${text.match(named)[0]}, which changed`)
    }
    for (const [state, { writers }] of Object.entries(log.states)) {
      const list = writers.split(', ')
      if (!list.some((path) => touched.includes(path))) continue
      for (const path of list) if (texts.has(path)) mark(path, 'shared-state', `writes ${state}, whose writers changed`)
    }
  }

  const proofs = Object.entries(kept).filter(([path, proof]) => log?.kept[path] !== hashOf(proof) || log.rules['what-stays-as-it-is'] !== rules['what-stays-as-it-is']).map(([path]) => path)
  const unread = [...texts.keys()].filter((path) => !due.has(path))
  const sample = []
  while (sample.length < SAMPLE && unread.length) sample.push(...unread.splice(Math.floor(random() * unread.length), 1))
  return { due, proofs, sample, prints }
}
