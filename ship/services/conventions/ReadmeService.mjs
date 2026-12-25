// The README is the one file for people: a logo, a name, one to three sentences, then badges with an icon and a version.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BADGE, badgesOf, drawsVersion, fixedBadge } from '../../utils/conventions/BadgeUtility.mjs'
import { LOGO, logoAddress, logoFaults, takeLogo } from '../../utils/conventions/LogoUtility.mjs'

const SEARCH_MS = 8000
const LOGO_OWNER = 'bradley-t-t' // whose READMEs must open with a logo

// Returns `readmeBreaks`, which judges a README's text, and `checkLiveBadges`, which loads its live badges. Both add to `badgeNotes`.
export const readmeRules = ({ repo, files, git, origin, changedRef, add }) => {
  const badgeNotes = []
  const own = origin.replace(/\/+$/, '').replace(/\.git$/, '').match(/github\.com[/:]([^/]+\/[^/]+)$/)?.[1]
  // The versions among these that no tracked text file but the README holds, whole: 5.2 is not in 1.5.2 or 5.21.
  // A repo too big to read in time leaves them unsettled, which a note says. Files near the top are read first.
  const versionsNowhere = (versions) => {
    const left = new Map(
      versions.map((v) => {
        const core = v.replace(/^v(?=\d)|\+$/gi, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        return [v, new RegExp(`(?<!\\d|\\d\\.)${core}(?![\\da-z])`, 'i')]
      }),
    )
    const depth = (f) => f.split('/').length
    const tracked = left.size ? git('ls-files', '-z', '--cached').split('\0').filter((f) => f && f !== 'README.md') : []
    tracked.sort((a, b) => depth(a) - depth(b))
    const stop = Date.now() + SEARCH_MS
    for (const [n, f] of tracked.entries()) {
      if (!left.size) break
      if (Date.now() > stop) {
        badgeNotes.push(`badge version not settled: ${[...left.keys()].join(', ')} (not found in ${n} of ${tracked.length} files when the ${SEARCH_MS / 1000} s search ended); look for it by hand`)
        return new Set()
      }
      let text
      try {
        const raw = readFileSync(join(repo, f))
        if (raw.subarray(0, 8000).includes(0)) continue // not text
        text = raw.toString('utf8')
      } catch {
        continue
      }
      for (const [v, pattern] of left) if (pattern.test(text)) left.delete(v)
    }
    return new Set(left.keys())
  }
  const logoBreaks = () => {
    if (!files.includes(LOGO) || !git('ls-files', '--cached', '--', LOGO)) return [`the README shows ${LOGO}, which git does not track; add it`]
    let svg
    try {
      svg = readFileSync(join(repo, LOGO), 'utf8')
    } catch {
      return [`${LOGO} can't be read; add it as a file`]
    }
    return logoFaults(svg).map((fault) => `${LOGO} ${fault}`)
  }
  const readmeBreaks = (whole) => {
    const { text, shown, misplaced } = takeLogo(whole, own)
    const badges = badgesOf(text)
    const [title, ...rest] = text.replace(BADGE, '').split('\n').map((l) => l.trim()).filter(Boolean)
    const sentences = rest.join(' ').split(/[.!?](?=\s|$)/).filter((t) => t.trim()).length
    const breaks = shown ? logoBreaks() : []
    if (misplaced) breaks.push(`show the logo once, as "![<Name> logo](<address>)" above the "# <Name>" heading, from ${LOGO} or its raw address on this repo's main`)
    if (!/^# \S/.test(title ?? '')) breaks.push('open with one "# <Name>" heading')
    if (rest.some((l) => /^(#|[-*+] |\d+\. |>|\||```|<)/.test(l))) breaks.push('delete everything but the heading, the sentences and the badges')
    else if (sentences < 1 || sentences > 3) breaks.push(`${sentences} sentences; say what it is and what it is used for in one to three`)
    if (!badges.length) breaks.push('add a badge for each part of the tech stack')
    const bare = badges.filter((b) => !/[?&]logo=[^&]/.test(b)).length
    if (bare) breaks.push(`${bare} badges have no icon; give each a logo`)
    const unversioned = badges.filter((b) => !/\/(dynamic|v)\//.test(b) && !/\d/.test(fixedBadge(b)?.version ?? '')).length
    if (unversioned) breaks.push(`${unversioned} badges show no version`)
    const fixed = badges.map((b) => ({ address: b.split('?')[0], ...fixedBadge(b) })).filter((b) => /\d/.test(b.version ?? ''))
    const nowhere = versionsNowhere(fixed.map((b) => b.version))
    for (const b of fixed.filter((b) => nowhere.has(b.version))) {
      breaks.push(`the ${b.label || 'unlabelled'} badge says ${b.version}, which no other file in the repo holds; set ${b.address} to the version in use`)
    }
    return breaks
  }

  const quietGit = (...a) => {
    try {
      return execFileSync('git', ['-C', repo, ...a], {
        encoding: 'utf8', maxBuffer: 1 << 28, timeout: 10000, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      })
    } catch {
      return null
    }
  }
  // main as the remote has it now when that commit is here (a copy's origin/main can be old), else origin/main.
  let mainCommit
  const onMain = (path) => {
    if (!mainCommit) {
      const now = quietGit('ls-remote', 'origin', 'refs/heads/main')?.split(/\s/)[0]
      mainCommit = now && quietGit('cat-file', '-e', `${now}^{commit}`) !== null ? now : 'origin/main'
    }
    return quietGit('show', `${mainCommit}:${path}`)
  }
  // Why a badge with no version yet will draw one once this work is on main, or null when it won't.
  const drawsAfterLanding = (address) => {
    try {
      const { pathname, searchParams } = new URL(address)
      const [, owner, name, path] = new URL(searchParams.get('url')).href.match(/^https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/(?:refs\/heads\/)?main\/([^?#]+)/) ?? []
      if (!path || `${owner}/${name}`.toLowerCase() !== own?.toLowerCase()) return null
      const file = decodeURIComponent(path)
      if (!files.includes(file)) return null
      const kind = pathname.split('/')[3]
      const text = readFileSync(join(repo, file), 'utf8')
      const here = drawsVersion(kind, searchParams, text)
      if (here === false) return null
      const main = onMain(file)
      if (main === null) return `${file} is not on main yet`
      if (quietGit('diff', '--quiet', mainCommit, '--', file) !== null) return null
      if (here === null) return main === text ? null : `${file} differs from main and its key can't be read here`
      return drawsVersion(kind, searchParams, main) === true ? null : `${file} on main does not hold it yet`
    } catch {
      return null
    }
  }

  const checkLiveBadges = async () => {
    // A live badge reads its version from main, so only a whole-repo count judges it, and not one that is waiting to land.
    if (!changedRef && files.includes('README.md')) {
      const live = badgesOf(readFileSync(join(repo, 'README.md'), 'utf8')).filter((b) => /^https?:\/\/img\.shields\.io\/badge\/dynamic\//.test(b))
      const plain = (t) => t.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
      const drawn = await Promise.all(
        live.map(async (address) => {
          const label = address.match(/[?&]label=([^&]*)/)?.[1] ?? ''
          let name = label
          try {
            name = decodeURIComponent(label.replace(/\+/g, ' '))
            const answer = await fetch(address, { signal: AbortSignal.timeout(10000) })
            if (!answer.ok) throw new Error(`answered ${answer.status}`)
            const title = plain((await answer.text()).match(/<title>([^<]*)/)?.[1] ?? '')
            if (!title) throw new Error('drew nothing')
            const says = title.startsWith(`${name}: `) ? title.slice(name.length + 2) : title.replace(/^[^:]*: /, '')
            // What shields.io draws when the file's server fails or refuses, which says nothing about the file.
            if (/^(inaccessible|invalid|unresponsive|.*\b(rate limited|timed? ?out|unavailable)\b.*)$/i.test(says)) throw new Error(says)
            return { name, address, says, gone: /^invalid /i.test(says) || !/\d/.test(says) }
          } catch (e) {
            return { name, failed: e.cause?.code ?? e.message }
          }
        }),
      )
      for (const { name, address, says, gone, failed } of drawn) {
        if (failed) badgeNotes.push(`badge not checked live: ${name || 'unlabelled'} (${failed})`)
        else if (!gone) continue
        else if (drawsAfterLanding(address)) badgeNotes.push(`badge not counted until this lands: ${name || 'unlabelled'} (${drawsAfterLanding(address)})`)
        else add('readme-shape', 'README.md', `the ${name || 'unlabelled'} badge draws "${says}" and no version; point it at the file and key that set the version now`)
      }
    }

    if (!changedRef && !files.includes('README.md')) {
      add('readme-missing', 'README.md', 'add one at the repo top: a name, one to three sentences and the badges')
    }
    if (!changedRef && files.includes('README.md') && own?.split('/')[0].toLowerCase() === LOGO_OWNER) {
      const text = readFileSync(join(repo, 'README.md'), 'utf8')
      const name = text.match(/^# (.+)$/m)?.[1].trim() ?? '<Name>'
      if (!takeLogo(text, own).shown) add('readme-logo', 'README.md', `add ${LOGO} and open the README with ![${name} logo](${logoAddress(own)}), or its relative path in a private repo`)
    }
  }
  return { badgeNotes, readmeBreaks, checkLiveBadges }
}
