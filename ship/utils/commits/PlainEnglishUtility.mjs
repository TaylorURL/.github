// Finds what a reader who has never seen the code could not follow in a commit's title or its reason.
// It reads for code, not for style: whether a sentence is a good one is left to whoever writes it.
const TITLE_LONGEST = 120
const TITLE_WORDS = 3
const WHY_WORDS = 6

const PREFIX = /^(feat|fix|chore|docs?|refactor|style|perf|tests?|build|ci|wip|hotfix)(\([^)]*\))?!?:/i
const CODE = [
  ['a file name', /(?<![\w.])\.?[\w-]+\.(?:py|[cm]?js|jsx|tsx?|sh|ps1|json|txt|md|sql|s?css|html|ya?ml|toml|[ct]sv|swift|kt|java|plist|lock)\b/],
  ['a folder path', /(?:^|\s)(?:~\/|\.{0,2}\/)?[\w.-]+\/[\w.-]+\/[\w./-]*|(?:^|\s)[~.]?\/[\w.-]+/],
  ['a code name', /\b[a-z][a-z0-9]*_[a-z0-9_]+\b|\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b|\b\w+\(\)|\b[a-z]{2,}[A-Z]\w*\b/],
  ['a command option', /(?:^|\s)--[a-z][\w-]*/],
  ['a commit id', /\b(?=[0-9a-f]*[a-f])(?=[0-9a-f]*[0-9])[0-9a-f]{7,40}\b/],
]
// Names people know by sight that happen to be shaped like code.
const NAMES = /\b(?:(?:Node|Next|Vue|Nuxt|Three|Chart)\.js|mac(?:OS)|tvOS|watchOS|visionOS|eBay|npm)\b/g

const words = (text) => text.split(/\s+/).filter((word) => /[a-z0-9]/i.test(word)).length
const codeIn = (text) => {
  const read = text.replace(/https?:\/\/\S+/g, ' ').replace(NAMES, ' ')
  for (const [kind, shape] of CODE) {
    const found = read.match(shape)
    if (found) return `${kind} (${found[0].trim()})`
  }
  return read.includes('`') ? 'code marks' : ''
}

export const titleProblems = (title) => {
  // GitHub adds the pull request's number to a squash, and a revert repeats a title judged once already.
  const said = title.replace(/\s*\(#\d+\)$/, '').trim()
  if (/^Revert "/.test(said)) return []
  const problems = []
  if (PREFIX.test(said)) problems.push('The title starts with a code prefix. Start with what changed.')
  if (words(said) < TITLE_WORDS) problems.push('The title is too short to say what changed.')
  if (said.length > TITLE_LONGEST) problems.push(`The title is ${said.length} characters. Keep it to ${TITLE_LONGEST}.`)
  const code = codeIn(said)
  if (code) problems.push(`The title holds ${code}. Say what it is in everyday words.`)
  return problems
}

export const whyProblems = (body) => {
  const why = body.replace(/\r/g, '').match(/^\**Why:\**[ \t]*([\s\S]*?)(?=\n\s*\n|$(?![\s\S]))/m)?.[1].trim()
  if (!why) return ['Nothing says why. Add a line that starts with "Why:" and gives the reason in plain English.']
  if (words(why) < WHY_WORDS) return ['The "Why:" line is too short to give a reason.']
  const code = codeIn(why)
  return code ? [`The "Why:" line holds ${code}. Say what it is in everyday words.`] : []
}
