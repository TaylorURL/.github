// Reads what a file name says: its words, whether it is code, and the subject a test is named for.
// Words of a name: "ElevenTtsService" -> Eleven, Tts, Service; "TTSVoice" -> TTS, Voice
export const wordsOf = (stem) => stem.match(/[A-Z]+(?![a-z])|[A-Z][a-z0-9]*|[a-z0-9]+/g) ?? []

export const CODE = /\.([mc]?[jt]sx?|vue|svelte|py|swift|kt|java|go|rb|rs|dart|cs|php)$/
export const PASCAL = /^[A-Z][A-Za-z0-9]*$/
export const WEB = /\.([mc]?[jt]sx?|vue|svelte)$/
export const stemOf = (name) => name.split('.')[0]

// The acronyms every name writes in all caps, with the ones a project adds.
export const acronymsWith = (extra) =>
  new Set(
    'AI API CLI CPU CSS CSV DB DNS GPS GPU HTML HTTP HTTPS ID IO IP JSON JWT LLM MCP NFC OS PDF RSS SDK SMS SQL SSE SSH STT TCP TTS UDP UI URL USB UX VAD XML'
      .split(' ')
      .concat(extra.map((l) => l.toUpperCase()))
      .filter(Boolean),
  )

const TOOL_NAMED = /^(index|main|mod|lib)$/ // file names a language or tool looks up
const HELPER_SUFFIX = /(Helpers?|Utils?)$/
export const DUNDER = /^__\w+__$/
export const CATCH_ALL = /^(common|misc|general|shared|other|helpers?|stuff|base)$/i
export const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/
export const SNAKE = /^[a-z0-9]+(_[a-z0-9]+)*$/
export const isHookName = (name) => WEB.test(name) && /^use[A-Z]/.test(stemOf(name))

// Judges what a code file is called, wherever it sits. Returns [rule, fix] for each break.
export const nameBreaks = (name, ACRONYMS) => {
  const stem = stemOf(name)
  if (TOOL_NAMED.test(stem) || DUNDER.test(stem)) return []
  const breaks = []
  if (!isHookName(name) && !PASCAL.test(stem)) breaks.push(['file-case', 'rename to PascalCase; every code file starts with a capital'])
  const words = wordsOf(stem.replace(/^use(?=[A-Z])/, ''))
  const bad = words.filter((w) => ACRONYMS.has(w.toUpperCase()) && w !== w.toUpperCase())
  if (bad.length) breaks.push(['acronym', `write ${bad.map((w) => w.toUpperCase()).join(', ')} in all caps`])
  if (HELPER_SUFFIX.test(stem)) breaks.push(['suffix', 'a file of helper functions ends in Utility'])
  const core = words.filter((w) => !/^(Helpers?|Utils?|Utility|Constants|Config|Service|Model)$/.test(w))
  if (core.length === 1 && CATCH_ALL.test(core[0])) breaks.push(['catch-all', 'name the file for what its functions are about, or split it'])
  return breaks
}

// Returns the subject a test file is named for, or null when the file isn't a test.
export const testSubject = (name) => {
  let m
  if ((m = name.match(/^(.+)\.(test|spec)\.[^.]+$/))) return m[1]
  if ((m = name.match(/^test_(.+)\.py$/))) return m[1]
  if ((m = name.match(/^(.+)_(test|spec)\.(py|go|dart|rb|rs)$/))) return m[1]
  if ((m = name.match(/^(.+?)Tests?\.(swift|java|kt|cs)$/))) return m[1]
  return null
}

export const trim = (p) => p.replace(/^\.\//, '').replace(/\/+$/, '')
export const under = (f, dir) => f === dir || f.startsWith(dir + '/')

// The folder of each Package.swift, as its path segments.
export const swiftPackagesOf = (files) =>
  files.filter((f) => /(^|\/)Package\.swift$/.test(f)).map((f) => f.split('/').slice(0, -1))
