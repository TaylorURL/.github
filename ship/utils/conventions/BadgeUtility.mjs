// Reads a README badge: the badges in a text, and the version one shows.
export const BADGE = /\[!\[[^\]]*\]\(([^)\s]+)\)\]\([^)\s]+\)|!\[[^\]]*\]\(([^)\s]+)\)/g
export const badgesOf = (text) => [...text.matchAll(BADGE)].map((m) => (m[1] ?? m[2]).replace(/&amp;/g, '&'))
// A fixed badge spells its version in the address: /badge/<label>-<version>-<color>, where -- is a dash, __ an underscore and _ a space.
export const fixedBadge = (address) => {
  const path = address.match(/^https?:\/\/img\.shields\.io\/badge\/([^/?#]+)/)?.[1]
  if (!path) return null
  let plain = path
  try {
    plain = decodeURIComponent(path)
  } catch {}
  const m = plain.match(/^(?:((?:[^-]|--)*)-)?((?:[^-]|--)+)-((?:[^-]|--)+)$/)
  const text = (t = '') => t.replace(/--/g, '-').replace(/__|_/g, (u) => (u === '__' ? '_' : ' ')).trim()
  return { label: text(m?.[1]), version: text(m?.[2]) }
}

// What a live badge would read from this text: true for a version, false for none, null when it can't be told here.
const keysOf = (query) =>
  /^\$(\.[\w-]+|\['[^']*'\]|\["[^"]*"\]|\[\d+\])+$/.test(query)
    ? [...query.matchAll(/\.([\w-]+)|\['([^']*)'\]|\["([^"]*)"\]|\[(\d+)\]/g)].map((m) => (m[4] === undefined ? (m[1] ?? m[2] ?? m[3]) : +m[4]))
    : null
const yamlAt = (text, keys) => {
  const indent = (l) => l.search(/\S/)
  let block = text.split(/\r?\n/).filter((l) => l.trim() && !/^\s*#|^---/.test(l))
  let value = null
  for (const key of keys) {
    if (value !== null) return /^[[{&*]/.test(value) ? null : false
    if (!block.length) return false
    const base = indent(block[0])
    const top = block.flatMap((l, i) => (indent(l) === base ? [i] : []))
    const isItem = (l) => /^\s*-(\s|$)/.test(l)
    if (typeof key === 'number') {
      const items = top.filter((i) => isItem(block[i]))
      if (items[key] === undefined) return false
      const item = block.slice(items[key], items[key + 1])
      item[0] = item[0].replace('-', ' ')
      block = item.filter((l) => l.trim())
      if (block.length === 1 && !/:(\s|$)/.test(block[0])) value = block[0].trim()
      continue
    }
    const at = top.find((i) => {
      const m = block[i].trim().match(/^(?:"([^"]*)"|'([^']*)'|([^\s:"'][^:]*?))\s*:(?:\s|$)/)
      return m && (m[1] ?? m[2] ?? m[3]) === key
    })
    if (at === undefined) return top.some((i) => /^\s*(<<\s*:|[[{])/.test(block[i])) ? null : false
    const after = block[at].trim().replace(/^("[^"]*"|'[^']*'|[^:]*?)\s*:\s*/, '').replace(/(^|\s)#.*$/, '')
    if (after) value = after
    else {
      const end = block.findIndex((l, i) => i > at && (indent(l) < base || (indent(l) === base && !isItem(l))))
      block = block.slice(at + 1, end < 0 ? undefined : end)
    }
  }
  if (value === null) return false
  return /^[[{&*|>]/.test(value) ? null : /\d/.test(value)
}
export const drawsVersion = (kind, params, text) => {
  try {
    if (kind === 'regex') {
      const m = text.match(new RegExp(params.get('search'), (params.get('flags') ?? '').replace('g', '')))
      return m ? /\d/.test((params.get('replace') ?? '$&').replace(/\$(\d|&)/g, (_, n) => m[n === '&' ? 0 : n] ?? '')) : false
    }
    const keys = keysOf(params.get('query') ?? '')
    if (!keys) return null
    if (kind === 'yaml') return yamlAt(text, keys)
    if (kind !== 'json') return null
    const value = keys.reduce((v, k) => v?.[k], JSON.parse(text))
    return ['string', 'number'].includes(typeof value) && /\d/.test(value)
  } catch {
    return null
  }
}
