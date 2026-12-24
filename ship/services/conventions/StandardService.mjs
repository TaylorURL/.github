// Keeps rules.json beside SKILL.md: each rule of the standard, its version, and the words that version was given for.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const slugOf = (heading) => heading.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

// The standard's sections as SKILL.md has them now: rule -> text.
const readSections = (skillFolder) => {
  const path = join(skillFolder, 'SKILL.md')
  if (!existsSync(path)) return {}
  const standard = readFileSync(path, 'utf8').split(/^## The standard$/m)[1]?.split(/^## /m)[0] ?? ''
  return Object.fromEntries(standard.split(/^### /m).slice(1).map((part) => {
    const [heading, ...body] = part.split('\n')
    return [slugOf(heading), body.join('\n').trim()]
  }))
}
const readMarked = (skillFolder) => {
  const path = join(skillFolder, 'rules.json')
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
}

// Returns each rule's version, and the rules whose words changed since anyone said what the change was.
export const readStandard = (skillFolder) => {
  const sections = readSections(skillFolder)
  const marked = readMarked(skillFolder)
  const unmarked = Object.keys(sections).filter((rule) => marked[rule]?.text !== sections[rule])
  return { rules: Object.fromEntries(Object.keys(sections).map((rule) => [rule, marked[rule]?.version ?? 1])), unmarked }
}

// The lines a rule lost and gained since its version was given.
export const changedLines = (skillFolder, rule) => {
  const was = (readMarked(skillFolder)[rule]?.text ?? '').split('\n')
  const now = readSections(skillFolder)[rule].split('\n')
  return [...was.filter((l) => l && !now.includes(l)).map((l) => `- ${l}`), ...now.filter((l) => l && !was.includes(l)).map((l) => `+ ${l}`)]
}

// Records what a change to a rule was. "wording" keeps its version; "meaning" raises it, so every repo reads for it again.
export const markRule = (skillFolder, rule, kind) => {
  const sections = readSections(skillFolder)
  if (!(rule in sections)) throw new Error(`no rule called ${rule}; the rules are ${Object.keys(sections).join(', ')}`)
  if (!['wording', 'meaning'].includes(kind)) throw new Error('say "wording" or "meaning"')
  const marked = readMarked(skillFolder)
  const version = marked[rule] ? marked[rule].version + (kind === 'meaning' ? 1 : 0) : 1
  const next = Object.fromEntries(Object.keys(sections).filter((r) => r === rule || marked[r]).map((r) => [r, r === rule ? { version, text: sections[r] } : marked[r]]))
  const path = join(skillFolder, 'rules.json')
  writeFileSync(`${path}.new`, JSON.stringify(next, null, 2) + '\n')
  renameSync(`${path}.new`, path)
  return version
}
