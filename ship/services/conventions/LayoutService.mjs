// Judges where each file sits and what it is called.
import { CODE, PASCAL, WEB, stemOf, swiftPackagesOf, testSubject, under, wordsOf } from '../../utils/conventions/FileNameUtility.mjs'

const CATCH_ALL = /^(common|misc|general|shared|other|helpers?|stuff|base)$/i
const TOOL_NAMED = /^(index|main|mod|lib)$/ // file names a language or tool looks up
const HELPER_SUFFIX = /(Helpers?|Utils?)$/
const LAYERS = ['components', 'hooks', 'models', 'services', 'utils', 'views', 'constants', 'context']
const IMPORT_PATH_LANG = /\.(py|java|kt|go|rs|dart)$/ // a folder name is part of an import, so no hyphens
const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/
const SNAKE = /^[a-z0-9]+(_[a-z0-9]+)*$/
const DUNDER = /^__\w+__$/
const FOLDER_FREE = /^(__\w+__$|[_.[(@])|\./ // names a language, framework or tool dictates (Foo.xcodeproj, [id], _shared)
const CONFIG_FILE = /\.(config|setup)\.[^.]+$|^Package\.swift$/ // a tool reads it by name
// Folders of code that isn't the product's. The list is here, not in a repo's config, so no repo picks what it is judged on.
const NOT_PRODUCT = /^(scripts|ops|deploy|docs|design|brand|vendor|node_modules|\..+)$/i
const SERVICE_FOLDER = /[-_]service$/ // one backend function per domain
const ENTRY = /^(main|index|mod|lib|App|AppDelegate|Main)$/
const SUFFIX_LAYER = [
  ['View', 'views'],
  ['Service', 'services'],
  ['Utility', 'utils'],
  ['Constants', 'constants'],
  ['Context', 'context'],
]

// Records the breaks of place and name. Returns the code files under no source folder, by top folder.
export const checkLayout = ({ files, roots, guessed, entries, isKept, origin, ACRONYMS, add }) => {
  const subjects = new Set(
    files
      .filter((f) => CODE.test(f) && testSubject(f.split('/').pop()) === null)
      .map((f) => stemOf(f.split('/').pop())),
  )

  // A source folder whose code is mostly in an import-path language takes snake_case folders.
  const snakeRoot = Object.fromEntries(
    roots.map((r) => {
      const code = files.filter((f) => under(f, r) && CODE.test(f))
      return [r, code.filter((f) => IMPORT_PATH_LANG.test(f)).length * 2 > code.length]
    }),
  )

  const unlisted = new Map() // top folder -> its code files under no src folder
  const seenFolders = new Set()

  // Swift looks up Sources/<Module> and Tests/<Module> beside a Package.swift by these exact names.
  const swiftPackages = swiftPackagesOf(files)
  const swiftNamed = (segs, i) =>
    swiftPackages.some((p) => p.every((d, n) => d === segs[n]) && /^(Sources|Tests)$/.test(segs[p.length]) && (i === p.length || i === p.length + 1))

  // The repository itself, by its origin; a repo with no remote is judged by its first landing.
  const repoName = origin.replace(/\/+$/, '').replace(/\.git$/, '').split(/[/:]/).pop()
  if (repoName !== repoName.toLowerCase()) {
    add('repo-name', repoName, `rename the repository to ${repoName.toLowerCase()} on GitHub, then set origin to match`)
  }

  for (const f of files) {
    const segs = f.split('/')
    const name = segs.pop()

    if (
      segs.some((d) => /^migrations?$/i.test(d)) ||
      /(^|\/)alembic\/versions\//.test(f) ||
      /^\d{8,14}[_-].+\.sql$/.test(name)
    ) {
      add('migration', f, 'delete it; migrations do not exist in my projects')
      continue
    }

    const subject = CODE.test(name) ? testSubject(name) : null
    const isTest = subject !== null
    if (isTest) {
      if ((WEB.test(name) || name.endsWith('.py')) && !segs.includes('__tests__')) {
        add('test-place', f, 'move into a __tests__ folder beside its subject, or delete it')
      }
      if (!subjects.has(stemOf(subject))) {
        add('test-subject', f, `no source file named ${subject}; rename it for its subject, or delete it`)
      }
    }

    const root = roots.find((r) => under(f, r))
    if (!root) {
      if (!guessed && segs.length && CODE.test(name) && !CONFIG_FILE.test(name) && !segs.some((d) => NOT_PRODUCT.test(d)) && !isKept(f)) {
        const folder = segs[0] + '/'
        unlisted.set(folder, (unlisted.get(folder) ?? []).concat(f))
      }
      continue
    }

    const rootDepth = root.split('/').length
    const inner = segs.slice(rootDepth)
    const folderRule = snakeRoot[root] ? SNAKE : KEBAB
    for (let i = 0; i < segs.length; i++) {
      const folder = segs.slice(0, i + 1).join('/')
      if (seenFolders.has(folder)) continue
      seenFolders.add(folder)
      if (i >= rootDepth && CATCH_ALL.test(segs[i])) {
        add('catch-all', folder + '/', 'rename the folder for the business thing its files are about, or split it')
      }
      const cased = i < rootDepth ? KEBAB.test(segs[i]) || SNAKE.test(segs[i]) : folderRule.test(segs[i])
      if (!cased && !FOLDER_FREE.test(segs[i]) && !swiftNamed(segs, i)) {
        add('folder-case', folder + '/', `rename the folder to ${snakeRoot[root] ? 'snake_case (its name is part of an import)' : 'kebab-case'}`)
      }
    }

    if (!CODE.test(name) || name.endsWith('.d.ts') || CONFIG_FILE.test(name)) continue
    if (isTest && !/\.(test|spec)\./.test(name)) continue // named the way its test tool requires
    const stem = stemOf(name)
    const isHook = WEB.test(name) && /^use[A-Z]/.test(stem)
    const toolNamed = TOOL_NAMED.test(stem) || DUNDER.test(stem)

    if (!toolNamed && !isHook && !PASCAL.test(stem)) {
      add('file-case', f, 'rename to PascalCase; every code file starts with a capital')
    }
    if (!toolNamed) {
      const words = wordsOf(stem.replace(/^use(?=[A-Z])/, ''))
      const bad = words.filter((w) => ACRONYMS.has(w.toUpperCase()) && w !== w.toUpperCase())
      if (bad.length) {
        add('acronym', f, `write ${bad.map((w) => w.toUpperCase()).join(', ')} in all caps`)
      }
      if (HELPER_SUFFIX.test(stem)) {
        add('suffix', f, 'a file of helper functions ends in Utility')
      }
      const core = words.filter((w) => !/^(Helpers?|Utils?|Utility|Constants|Config|Service|Model)$/.test(w))
      if (core.length === 1 && CATCH_ALL.test(core[0])) {
        add('catch-all', f, 'name the file for what its functions are about, or split it')
      }
    }
    if (isTest) continue

    const layered = inner.some((d) => LAYERS.includes(d) || SERVICE_FOLDER.test(d) || d.startsWith('_'))
    const entry = entries.has(f) || (inner.length <= 1 && (ENTRY.test(stem) || DUNDER.test(stem)))
    if (!layered && !entry) {
      add('no-layer', f, `move under a layer folder (${LAYERS.join(', ')}) and a domain folder`)
    }

    if (isHook && !segs.includes('hooks')) {
      add('hook-place', f, 'move into hooks/<domain>/')
    }
    for (const [suffix, layer] of SUFFIX_LAYER) {
      if (stem !== suffix && stem.endsWith(suffix) && !segs.includes(layer)) {
        add('layer', f, `a ${suffix} file belongs under ${layer}/`)
      }
    }
  }
  return unlisted
}

// Code in a folder missing from src would never be judged, so the missing folder is itself a break.
export const checkUnlisted = ({ changedRef, addedFiles, found }, unlisted) => {
  for (const [folder, code] of unlisted) {
    if (changedRef && !code.some((f) => addedFiles.has(f))) continue
    found.push({ rule: 'src-missing', path: folder, fix: `holds ${code.length} code file${code.length === 1 ? '' : 's'} src leaves out, such as ${code[0]}; list its folder under src in .conventions/conventions.json` })
  }
}
