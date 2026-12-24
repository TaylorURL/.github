// One site, one address: what the pages, the sitemap and robots.txt name is the host that serves,
// not one that redirects. Search engines file the icon and the ranking under whichever host they are told.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CODE } from '../../utils/conventions/FileNameUtility.mjs'

const SITE_FILE = [
  [/\.html$/i, /<link\b(?=[^>]*\brel=["']canonical["'])[^>]*\bhref=["']https?:\/\/([^/"'%{]+)/gi],
  [/(^|\/)sitemap[^/]*\.xml$/i, /<loc>\s*https?:\/\/([^/<\s]+)/gi],
  [/(^|\/)robots\.txt$/i, /^Sitemap:\s*https?:\/\/([^/\s%{]+)/gim],
]
// Read only when no page, sitemap or robots.txt spells the address out, as when a build fills it in.
const SITE_CONSTANT = [CODE, /\bSITE_(?:ORIGIN|URL)\s*=\s*(?:[\w.]+\s*(?:\|\||\?\?)\s*)?["'`]https?:\/\/([^/"'`$]+)/g]

// Records addresses that differ or redirect and home pages with no icon. Returns a note for each site it could not load.
export const checkSites = async ({ repo, files, add }) => {
  const named = new Map() // host -> the first file that names it
  const readSites = (kinds) => {
    for (const f of files) {
      if (/(^|\/)(vendor|dist|build|__tests__)\//.test(f)) continue
      for (const [kind, pattern] of kinds) {
        if (!kind.test(f)) continue
        for (const m of readFileSync(join(repo, f), 'utf8').matchAll(pattern)) {
          const host = m[1].toLowerCase()
          if (!named.has(host) && !/^localhost\b/.test(host)) named.set(host, f)
        }
      }
    }
  }
  readSites(SITE_FILE)
  if (!named.size) readSites([SITE_CONSTANT])
  const bare = (h) => h.replace(/^www\./, '')
  const siteNotes = []
  await Promise.all(
    [...named].map(async ([host, f]) => {
      if (host === bare(host) && named.has(`www.${host}`)) {
        add('site-address', f, `names ${host} while ${named.get(`www.${host}`)} names www.${host}; name the one that serves everywhere`)
      }
      try {
        const page = await fetch(`https://${host}/`, { signal: AbortSignal.timeout(10000) })
        const served = new URL(page.url).host
        if (served !== host) {
          add('site-address', f, `names ${host}, which redirects to ${served}; name ${served} everywhere, or make ${host} the host that serves`)
          return
        }
        if (!page.ok) throw new Error(`answered ${page.status}`)
        const tag = (await page.text()).match(/<link\b(?=[^>]*\brel=["'](?:shortcut )?icon["'])[^>]*>/i)?.[0]
        const href = tag?.match(/\bhref=["']([^"']+)/i)?.[1].replace(/&amp;/g, '&')
        const icon = await fetch(new URL(href ?? '/favicon.ico', page.url), { signal: AbortSignal.timeout(10000) })
        if (!icon.ok || !/^image\//.test(icon.headers.get('content-type') ?? '')) {
          add('site-icon', f, `https://${host}/ ${href ? `names ${href} as its icon, which does not load as an image` : 'names no icon'}; add one that loads`)
        }
      } catch (e) {
        siteNotes.push(`site not checked live: ${host} (${e.cause?.code ?? e.message})`)
      }
    }),
  )
  return siteNotes
}
