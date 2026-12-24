// Reads a repo, its .conventions/conventions.json and what a branch adds, and collects the breaks the rules find.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { trim, under } from '../../utils/conventions/FileNameUtility.mjs'
import { settingsPath } from '../../utils/conventions/SettingsUtility.mjs'

// Takes the command's arguments. Returns the repo's files, settings and scope, and `add`, which records one break.
export const readRepoScope = (argv) => {
  const flags = { src: [], keep: [], entry: [], acronyms: [], names: [], changed: [], record: [], stats: [], log: [], run: [] }
  const rest = []
  for (let i = 0; i < argv.length; i++) {
    if (['--src', '--keep', '--entry', '--acronyms', '--names', '--changed', '--record', '--stats', '--log', '--run'].includes(argv[i])) flags[argv[i].slice(2)].push(argv[++i])
    else rest.push(argv[i])
  }
  const asJson = rest.includes('--json')
  const repo = resolve(rest.find((a) => !a.startsWith('--')) ?? '.')
  const cfgPath = settingsPath((p) => existsSync(join(repo, p)))
  const cfg = cfgPath ? JSON.parse(readFileSync(join(repo, cfgPath), 'utf8')) : {}
  // A setting's values: lines of the text files given by flag, plus the config's list.
  const listOf = (flagFiles, key) =>
    flagFiles
      .flatMap((f) => readFileSync(f, 'utf8').split('\n'))
      .concat(cfg[key] ?? [])
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'))
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', maxBuffer: 1 << 28 })

  const files = execFileSync(
    'git',
    ['-C', repo, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { encoding: 'utf8', maxBuffer: 1 << 28 },
  )
    .split('\0')
    .filter((f) => f && !f.split('/').includes('node_modules') && existsSync(join(repo, f)))

  let roots = flags.src.concat(cfg.src ?? []).map(trim)
  const guessed = !roots.length
  if (guessed) roots = ['src', 'app', 'lib', 'supabase/functions']
  roots = roots.filter((r) => files.some((f) => under(f, r)))

  const keep = listOf(flags.keep, 'keep').map(trim)
  const isKept = (p) => keep.some((k) => under(trim(p).replace(/:\d+$/, ''), k))
  const entries = new Set(flags.entry.concat(cfg.entry ?? []).map(trim))

  // --changed: only what this branch adds. Old mess is a whole count's job, not a landing's.
  const changedRef = flags.changed[0]
  // GitHub's shallow test merge has no history to find a shared ancestor in, so the ref itself is the base there.
  const baseOf = (ref) => {
    try {
      return execFileSync('git', ['-C', repo, 'merge-base', ref, 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    } catch {
      return git('rev-parse', '--verify', `${ref}^{commit}`).trim()
    }
  }
  const baseCommit = changedRef ? baseOf(changedRef) : ''
  const addedFiles = new Set()
  const addedLines = new Map()
  if (changedRef) {
    for (const l of git('diff', '--name-status', '-M', baseCommit).split('\n')) {
      const parts = l.split('\t')
      if (/^[AR]/.test(parts[0])) addedFiles.add(parts[parts.length - 1])
    }
    for (const f of git('ls-files', '--others', '--exclude-standard').split('\n')) if (f) addedFiles.add(f)
    let cur = null
    for (const l of git('diff', '-U0', baseCommit).split('\n')) {
      if (l.startsWith('+++ ')) cur = l.slice(4).replace(/^b\//, '')
      const m = l.match(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/)
      if (!m || !cur) continue
      const set = addedLines.get(cur) ?? new Set()
      for (let i = 0; i < (m[2] === undefined ? 1 : +m[2]); i++) set.add(+m[1] + i)
      addedLines.set(cur, set)
    }
  }
  const inScope = (rule, path) => {
    if (!changedRef) return true
    if (['repo-name', 'agents-place', 'md-place', 'site-address', 'site-icon'].includes(rule)) return true // never old mess: every landing checks it
    if (rule === 'md-long') return addedFiles.has(path) || addedLines.has(path)
    const line = path.match(/^(.*):(\d+)$/)
    if (line) {
      const [, f, n] = line
      return addedLines.has(f) ? addedLines.get(f).has(+n) : addedFiles.has(f)
    }
    if (path.endsWith('/')) return files.filter((f) => under(f, trim(path))).every((f) => addedFiles.has(f))
    return addedFiles.has(path)
  }

  const ACRONYMS = new Set(
    'AI API CLI CPU CSS CSV DB DNS GPS GPU HTML HTTP HTTPS ID IO IP JSON JWT LLM MCP NFC OS PDF RSS SDK SMS SQL SSE SSH STT TCP TTS UDP UI URL USB UX VAD XML'
      .split(' ')
      .concat(listOf(flags.acronyms, 'acronyms').map((l) => l.toUpperCase()))
      .filter(Boolean),
  )

  let origin = ''
  try {
    origin = git('remote', 'get-url', 'origin').trim()
  } catch {}

  const found = []
  const add = (rule, path, fix) => {
    if (!inScope(rule, path)) return
    // A repo can't excuse its own stray MD file, so its keep list doesn't reach this rule.
    if (isKept(path) && rule !== 'md-place') repoScope.kept++
    else found.push({ rule, path, fix })
  }
  const repoScope = {
    repo, files, cfg, git, origin, roots, guessed, entries, keep, isKept, changedRef, baseCommit, addedFiles, addedLines, inScope, ACRONYMS, found, add,
    kept: 0, asJson, recordKind: flags.record[0], statsPath: flags.stats[0], runFolder: flags.log[0] ?? flags.run[0], wantsLog: flags.log.length > 0, wantsTodo: rest.includes('--todo'), names: listOf(flags.names, 'names'),
  }
  return repoScope
}
