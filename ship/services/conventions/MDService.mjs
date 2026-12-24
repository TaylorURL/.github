// Judges MD files: each one instructs an agent, sits in agents/, and carries no story, filler or decoration.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PASCAL, under, wordsOf } from '../../utils/conventions/FileNameUtility.mjs'
import { PERSON_I, PRONOUN, personPatterns } from '../../utils/conventions/PersonUtility.mjs'

// Every MD file lives here, at the top of the repo, beside the source folders and never inside one.
const agentsDir = 'agents'
const MD = /\.(md|markdown)$/i
const MD_MAX = 150
const MD_POINTER = /^(CLAUDE|AGENTS)\.md$/ // loaded by name from the repo top; holds only @ import lines
const MD_TOOL_LOADED = /^\.(claude|github)\//
const MD_LEGAL = /^(LICEN[SC]E|NOTICE)\b/i
const MD_HISTORY = /\b(changelog|release notes|what'?s new|roadmap|to-?do|wip|work in progress|coming soon|recently|status update)\b/i
const MD_FILLER = /\b(please note|note that|it is important|keep in mind|feel free|in order to|as you (may|might|can) (know|see)|this (document|file|section|guide|page) (describes|explains|covers|outlines|provides|contains)|welcome to|make sure|be sure to|remember to|don'?t forget)\b/i
const MD_SHOUT = /\b(IMPORTANT|CRITICAL|WARNING|NOTE|MUST|NEVER|ALWAYS|DO NOT)\b|!!/
const MD_DECORATION = /!\[|<\/?(div|p|br|img|details|summary|center|span|a|h[1-6])\b|\p{Extended_Pictographic}|^ {0,3}([-*_])( *\2){2,} *$/iu

export const checkMD = ({ repo, files, roots, cfg, names, inScope, ACRONYMS, add }, readmeBreaks) => {
  const { PERSON, NAMED, business } = personPatterns(names, cfg)
  for (const f of files) {
    if (!MD.test(f) || /(^|\/)(vendor|dist|build)\//.test(f)) continue
    const segs = f.split('/')
    const name = segs.pop()
    if (MD_LEGAL.test(name)) continue
    const root = roots.find((r) => under(f, r))
    if (root && segs.slice(root.split('/').length).includes('constants')) continue // text the product reads
    const pointer = !segs.length && MD_POINTER.test(name)
    const inAgents = segs.join('/') === agentsDir
    const readme = f === 'README.md'
    if (!pointer && !inAgents && !readme && !MD_TOOL_LOADED.test(f)) {
      if (segs.some((d) => /^agents$/i.test(d))) add('agents-place', f, `move to ${agentsDir}/${name}; the agents folder sits at the top of the repo`)
      else add('md-place', f, `merge what instructs an agent into ${agentsDir}/<Topic>.md and delete the rest`)
    }
    if (inAgents) {
      const stem = name.replace(MD, '')
      const bad = wordsOf(stem).filter((w) => ACRONYMS.has(w.toUpperCase()) && w !== w.toUpperCase())
      if (!PASCAL.test(stem) || bad.length) add('md-name', f, 'name it for its topic in PascalCase, acronyms in all caps')
    }
    let text
    try {
      text = readFileSync(join(repo, f), 'utf8')
    } catch {
      continue
    }
    if (readme && inScope('readme-shape', f)) for (const fix of readmeBreaks(text)) add('readme-shape', f, fix)
    const lines = text.replace(/\n+$/, '').split('\n')
    if (!pointer && lines.length > MD_MAX) add('md-long', f, `${lines.length} lines; cut or merge down to ${MD_MAX}`)
    let fenced = false
    let front = lines[0] === '---'
    for (let n = 0; n < lines.length; n++) {
      const raw = lines[n]
      if (front) {
        if (n > 0 && raw.trim() === '---') front = false
        continue
      }
      if (/^\s*(```|~~~)/.test(raw)) {
        fenced = !fenced
        continue
      }
      if (fenced || !raw.trim()) continue
      const at = `${f}:${n + 1}`
      if (pointer) {
        if (!raw.trim().startsWith('@')) add('md-pointer', at, `move this line into ${agentsDir}/; this file holds only @ import lines`)
        continue
      }
      const body = raw.replace(/`[^`]*`/g, '')
      const m = readme && business
        ? body.match(new RegExp(PRONOUN)) || body.replaceAll(business, '""').match(new RegExp(NAMED)) || body.match(PERSON_I)
        : body.match(PERSON) || body.match(PERSON_I)
      if (m) add('md-person', at, `"${m[0]}": write it with no one in it, as an instruction`)
      else if (MD_HISTORY.test(body)) add('md-history', at, 'history or status; say what is true now, or delete it')
      else if (MD_FILLER.test(body) || MD_SHOUT.test(body)) add('md-filler', at, 'filler or emphasis; state the instruction plainly, with its reason')
      else if (!readme && MD_DECORATION.test(body)) add('md-decoration', at, 'delete the image, emoji, HTML or divider')
    }
  }
}
