// Judges comments: written by no one, to no one, about the code as it is.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CODE } from '../../utils/conventions/FileNameUtility.mjs'
import { PERSON_I, personPatterns } from '../../utils/conventions/PersonUtility.mjs'

const HASH_LANG = /\.(py|rb|sh|bash|zsh)$/
const HISTORY = /\b(as requested|per (the |his |her |your )?(request|review|feedback|convention)|changed from|renamed from|moved from|used to (be|live|sit)|previously|fix(ed|es)? (the|a|for the) (bug|issue|problem)|bug ?fix|was (added|changed|removed|moved) (for|to|in|after)|new(ly)? added|updated version)\b/i
const INSTRUCT = /\b(make sure|be sure to|remember to|don'?t forget|do not (change|touch|remove|edit) this|IMPORTANT|NOTE TO SELF|never ever)\b/
const BANNER = /([=\-*#~_])\1{5,}/
const DIRECTIVE = /^(!|\s*(type:|noqa|pylint|pragma|eslint|prettier|@ts-|ts-|istanbul|c8|swiftlint|MARK:|region|endregion|shellcheck|-\*-|nolint|go:|cspell))/

export const checkComments = ({ repo, files, cfg, names, add }) => {
  const { PERSON } = personPatterns(names, cfg)
  for (const f of files) {
    const hash = HASH_LANG.test(f)
    if (!hash && !CODE.test(f)) continue
    if (/(^|\/)(vendor|dist|build|node_modules)\//.test(f) || /\.min\./.test(f)) continue
    let text
    try {
      text = readFileSync(join(repo, f), 'utf8')
    } catch {
      continue
    }
    const lines = text.split('\n')
    for (let n = 0; n < lines.length; n++) {
      const line = lines[n].trim()
      let body = null
      if (hash) {
        if (line.startsWith('#')) body = line.slice(1)
      } else if (line.startsWith('//')) body = line.replace(/^\/+/, '')
      else if (line.startsWith('/*') || (line.startsWith('*') && !line.startsWith('*/'))) body = line.replace(/^\/?\*+/, '')
      if (body === null || DIRECTIVE.test(body)) continue
      const at = `${f}:${n + 1}`
      // Text in double quotes or backticks is the screen's own words, not the writer's.
      body = body.replace(/"[^"]*"|“[^”]*”|`[^`]*`/g, '""')
      const m = body.match(PERSON) || body.match(PERSON_I)
      if (m) add('comment-person', at, `"${m[0]}": write it with no one in it; say what the code does or why`)
      else if (HISTORY.test(body)) add('comment-history', at, 'tells the story of a change; say what is true now, or delete it')
      else if (INSTRUCT.test(body)) add('comment-instruction', at, 'gives an order with no reason; state the reason as a fact, or delete it')
      else if (BANNER.test(body)) add('comment-banner', at, 'delete the divider')
    }
  }
}
