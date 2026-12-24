// Reads what a file name says: its words, whether it is code, and the subject a test is named for.
// Words of a name: "ElevenTtsService" -> Eleven, Tts, Service; "TTSVoice" -> TTS, Voice
export const wordsOf = (stem) => stem.match(/[A-Z]+(?![a-z])|[A-Z][a-z0-9]*|[a-z0-9]+/g) ?? []

export const CODE = /\.([mc]?[jt]sx?|vue|svelte|py|swift|kt|java|go|rb|rs|dart|cs|php)$/
export const PASCAL = /^[A-Z][A-Za-z0-9]*$/
export const WEB = /\.([mc]?[jt]sx?|vue|svelte)$/
export const stemOf = (name) => name.split('.')[0]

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
