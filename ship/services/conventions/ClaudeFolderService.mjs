// Judges the code in a .claude folder: a repo's own, or the one a computer keeps its setup in.
// Run through ConventionsCheckService.mjs --setup <folder> [--as <path>] [--json] --stats <file>
//   Counts the folder whole. With --as, judges one file not written yet, its text read from stdin.
//   setup.json beside the --stats file says what to check on every computer, and config/conventions.json in the folder
//   adds what only that computer holds. Either may be missing:
//     { "folders": [], "acronyms": [], "names": [], "keep": [paths left alone], "keepWhy": { path: proof }, "longWhy": { path: proof } }
// Claude Code finds a hook, tool or skill by the folder it is in, so those folders stand in for the layers, and the
// text it reads (SKILL.md, a command, an agent, a reply style) keeps the name it looks up.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { CATCH_ALL, CODE, KEBAB, SNAKE, acronymsWith, nameBreaks, testSubject, trim, under } from '../../utils/conventions/FileNameUtility.mjs'
import { checkComments } from './CommentService.mjs'
import { checkLength } from './LengthService.mjs'

const FOLDERS = ['hooks', 'tools', 'skills', 'commands', 'agents', 'output-styles', 'scheduled-tasks']
// The desktop app writes skills/synced itself.
const NOT_JUDGED = ['skills/synced']
const NOT_WALKED = /^(node_modules|__pycache__|\..*)$/
// A renamed file leaves one at its old name for programs started before the rename, until its date.
const STAND_IN = /^(?:#|\/\/) stand-in until (\d{4}-\d{2}-\d{2}): \S+/m
const STAND_IN_LINES = 12

const isStandIn = (text) => STAND_IN.test(text) && text.split('\n').length <= STAND_IN_LINES

// Records the breaks of name for files given by their path under .claude. `at` turns one into the path to print.
const checkNames = (files, ACRONYMS, add, at = (f) => f) => {
  const seen = new Set()
  for (const f of files) {
    const segs = f.split('/')
    const name = segs.pop()
    for (let i = 0; i < segs.length; i++) {
      const folder = segs.slice(0, i + 1).join('/')
      if (seen.has(folder)) continue
      seen.add(folder)
      if (CATCH_ALL.test(segs[i])) add('catch-all', at(folder) + '/', 'rename the folder for what its files are about, or split it')
      if (!KEBAB.test(segs[i]) && !SNAKE.test(segs[i]) && !/^__\w+__$/.test(segs[i])) add('folder-case', at(folder) + '/', 'rename the folder to kebab-case')
    }
    if (!CODE.test(name) || (testSubject(name) !== null && !/\.(test|spec)\./.test(name))) continue
    for (const [rule, fix] of nameBreaks(name, ACRONYMS)) add(rule, at(f), fix)
  }
}

// A repo's own .claude folder, which its src list never holds. Length and comments are counted with the rest of the repo.
export const checkRepoClaude = ({ files, ACRONYMS, add }) => {
  const own = files.filter((f) => f.startsWith('.claude/')).map((f) => f.slice('.claude/'.length))
  checkNames(own.filter((f) => FOLDERS.some((d) => under(f, d))), ACRONYMS, add, (f) => `.claude/${f}`)
}

const walk = (root, folder) =>
  readdirSync(join(root, folder), { withFileTypes: true }).flatMap((entry) => {
    const path = `${folder}/${entry.name}`
    if (entry.isDirectory()) return NOT_WALKED.test(entry.name) || NOT_JUDGED.includes(path) ? [] : walk(root, path)
    return entry.isFile() ? [path] : []
  })

const readJSON = (path) => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {})

// Both files' settings as one: lists joined, proofs merged.
const readSettings = (root, statsPath) => {
  const every = statsPath ? readJSON(join(dirname(resolve(statsPath)), 'setup.json')) : {}
  const own = readJSON(join(root, 'config', 'conventions.json'))
  const both = (key) => [...(every[key] ?? []), ...(own[key] ?? [])]
  return {
    folders: both('folders'), acronyms: both('acronyms'), names: both('names'), keep: both('keep'),
    keepWhy: { ...every.keepWhy, ...own.keepWhy }, longWhy: { ...every.longWhy, ...own.longWhy },
  }
}

const judge = (root, files, cfg, today) => {
  const found = []
  const add = (rule, path, fix) => found.push({ rule, path, fix })
  const judged = files.filter((f) => {
    const text = CODE.test(f) || /\.(sh|bash|zsh)$/.test(f) ? readFileSync(join(root, f), 'utf8') : ''
    if (!isStandIn(text)) return true
    const [, date] = text.match(STAND_IN)
    if (date < today) add('stand-in', f, `its date, ${date}, has passed; delete it`)
    return false
  })
  const names = cfg.names.filter(Boolean)
  checkNames(judged, acronymsWith(cfg.acronyms), add)
  checkLength({ repo: root, files: judged, cfg, origin: '', changedRef: undefined, baseCommit: '', addedFiles: new Set(), addedLines: new Map(), found })
  checkComments({ repo: root, files: judged, cfg, names, add })
  return found
}

// Takes the checker's arguments. Returns the exit code, 0 for no break and 1 for any, or null when they don't ask for a setup.
export const runSetup = (argv) => {
  const valueOf = (flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined)
  const given = valueOf('--setup')
  if (given === undefined) return null
  const root = resolve(given)
  const cfg = readSettings(root, valueOf('--stats'))
  const today = new Date().toISOString().slice(0, 10)
  const folders = [...new Set(FOLDERS.concat(cfg.folders).map(trim))]
  const keep = cfg.keep.map(trim)
  const isJudged = (f) => folders.some((d) => under(f, d)) && !keep.concat(NOT_JUDGED).some((k) => under(f, k)) && !f.split('/').some((d) => NOT_WALKED.test(d))
  let found
  let count = 0
  const planned = valueOf('--as')
  if (planned === undefined) {
    if (!existsSync(root)) {
      console.log(`no folder at ${root}, so nothing was checked`)
      return 2
    }
    const files = folders.filter((d) => existsSync(join(root, d))).flatMap((d) => walk(root, d)).filter(isJudged)
    count = files.length
    found = judge(root, files, cfg, today)
    for (const path of keep) if (!String(cfg.keepWhy[path] ?? '').trim()) found.push({ rule: 'keep-proof', path, fix: 'write its proof under keepWhy in setup.json, or stop keeping it' })
  } else {
    const path = relative(root, isAbsolute(planned) ? planned : join(root, planned)).split(sep).join('/')
    found = []
    if (!path.startsWith('../') && isJudged(path)) {
      const scratch = mkdtempSync(join(tmpdir(), 'conventions-'))
      try {
        mkdirSync(dirname(join(scratch, path)), { recursive: true })
        writeFileSync(join(scratch, path), readFileSync(0))
        found = judge(scratch, [path], cfg, today)
        count = 1
      } finally {
        rmSync(scratch, { recursive: true, force: true })
      }
    }
  }
  if (argv.includes('--json')) console.log(JSON.stringify({ setup: root, files: count, count: found.length, violations: found }, null, 2))
  else {
    for (const { rule, path, fix } of found) console.log(`${rule}: ${path}  ->  ${fix}`)
    console.log(`violations: ${found.length}`)
  }
  return found.length ? 1 : 0
}
