// Holds every code file and class to a length, tests and scripts outside src included. `keep` pins a path, not a
// length, so only a path with its proof under longWhy (vendored, generated, or loaded whole) is let off.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { swiftPackagesOf, testSubject, trim, under } from '../../utils/conventions/FileNameUtility.mjs'

const LINE_MAX = 500
const SIZED = /\.([mc]?[jt]sx?|vue|svelte|py|swift|kt|java|go|rb|rs|dart|cs|php|lua|ks|sh|bash|zsh)$/
// The owners whose repos are held to it; every other repo, and tiretracker, which is someone else's, is only noted.
const LENGTH_HELD = /github\.com[/:](bradley-t-t|taylorurl(?!\/tiretracker(\.git)?\/*$))\//i
const lineCount = (t) => (t ? t.replace(/\n$/, '').split('\n').length : 0)
const HEAD_OF_CLASS = /^(\s*)(?:(?:export|default|public|private|protected|internal|open|final|abstract|static|sealed|@MainActor)\s+)*class\s+(\w+)([^{]*)/

// Records files and classes over the limit. Returns a note when the repo is not held to it yet.
export const checkLength = ({ repo, files, cfg, origin, changedRef, baseCommit, addedFiles, addedLines, found }) => {
  const swiftPackages = swiftPackagesOf(files)
  const longOk = Object.entries(cfg.longWhy ?? {}).filter(([, why]) => String(why).trim()).map(([p]) => trim(p))
  const longFiles = []
  const swiftTypes = new Map() // package or top folder + type -> { lines, files }
  const classes = new Map() // name -> { file, lines, bases }, or null when two files define it
  const readClasses = (f, lines) => {
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(HEAD_OF_CLASS)
      if (!m) continue
      const [, indent, name, rest] = m
      const py = f.endsWith('.py')
      const bases = (py ? rest.match(/^\(([^)]*)\)/)?.[1].split(',').filter((b) => !b.includes('=')) : rest.match(/(?:extends|:)\s*(\w+)/)?.slice(1)) ?? []
      let end = i + 1
      while (end < lines.length && !(lines[end].trim() && (lines[end].match(/^\s*/)[0].length < indent.length || (lines[end].startsWith(indent) && /^\S/.test(lines[end].slice(indent.length)) && !/^[){]/.test(lines[end].trim()))))) end++
      while (py && end > i + 1 && !lines[end - 1].trim()) end--
      classes.set(name, classes.has(name) ? null : { file: f, lines: end - i + (py ? 0 : 1), bases: bases.map((b) => b.trim().split('.').pop()) })
    }
  }
  const lengthBefore = (f) => {
    try {
      return lineCount(execFileSync('git', ['-C', repo, 'show', `${baseCommit}:${f}`], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] }))
    } catch {
      return 0
    }
  }
  for (const f of files) {
    const page = /\.html?$/i.test(f)
    if ((!page && !SIZED.test(f)) || /\.min\./.test(f) || /(^|\/)(vendor|dist|build)\//.test(f) || longOk.some((k) => under(f, k))) continue
    const text = readFileSync(join(repo, f), 'utf8')
    // In a page, only the script written inside it is code.
    const size = page ? [...text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].reduce((n, m) => n + lineCount(m[1].trim()), 0) : lineCount(text)
    // A landing answers only for a file it makes too long; one that already was is a whole count's job.
    if (size > LINE_MAX && (!changedRef || ((addedFiles.has(f) || addedLines.has(f)) && lengthBefore(f) <= LINE_MAX))) longFiles.push([f, size])
    const lines = text.split('\n')
    if (!page && !testSubject(f.split('/').pop())) readClasses(f, lines)
    if (!f.endsWith('.swift')) continue
    const home = swiftPackages.map((p) => p.join('/')).filter((p) => p && under(f, p)).sort((a, b) => b.length - a.length)[0] ?? f.split('/')[0]
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^(?:@\w+(?:\([^)]*\))?\s+)*(?:(?:public|private|fileprivate|internal|open|final|indirect|nonisolated)\s+)*(class|struct|enum|actor|extension)\s+([\w.]+)/)
      if (!m) continue
      let end = i
      if (!/\}\s*$/.test(lines[i])) while (end + 1 < lines.length && !/^\}/.test(lines[++end]));
      const key = `${home}\0${m[2]}`
      const type = swiftTypes.get(key) ?? { name: m[2], lines: 0, own: false, files: new Set() }
      type.lines += end - i + 1
      type.own ||= m[1] !== 'extension'
      type.files.add(f)
      swiftTypes.set(key, type)
      i = end
    }
  }
  const lengthWaits = origin !== '' && !LENGTH_HELD.test(origin)
  if (!lengthWaits) {
    for (const [f, size] of longFiles) found.push({ rule: 'file-long', path: f, fix: `${size} lines; split it by what its parts do, each part a file of at most ${LINE_MAX}` })
    for (const t of swiftTypes.values()) {
      if (!t.own || t.files.size < 2 || t.lines <= LINE_MAX || (changedRef && ![...t.files].some((f) => addedFiles.has(f)))) continue
      found.push({ rule: 'class-long', path: [...t.files][0], fix: `${t.name} is ${t.lines} lines across ${t.files.size} files; an extension is still the same class, so move parts of it into types of their own` })
    }
    // A parent with one child only holds that child's overflow, so the two are counted as one class.
    const heirs = new Map()
    for (const c of classes.values()) for (const b of c?.bases ?? []) heirs.set(b, (heirs.get(b) ?? 0) + 1)
    const chain = (name, seen = new Set()) => {
      const c = classes.get(name)
      if (!c || seen.has(name)) return []
      seen.add(name)
      return [c, ...c.bases.filter((b) => heirs.get(b) === 1).flatMap((b) => chain(b, seen))]
    }
    for (const [name, c] of classes) {
      if (!c || heirs.get(name) === 1) continue
      const parts = chain(name)
      const size = parts.reduce((n, p) => n + p.lines, 0)
      if (parts.length < 2 || size <= LINE_MAX || (changedRef && !parts.some((p) => addedFiles.has(p.file)))) continue
      found.push({ rule: 'class-long', path: c.file, fix: `${name} is ${size} lines with the parents only it uses (${parts.slice(1).map((p) => p.file).join(', ')}); make them parts it holds` })
    }
  }
  return lengthWaits && longFiles.length ? [`length not counted: this repo is not held to ${LINE_MAX} lines yet, and ${longFiles.length} files are over it`] : []
}
