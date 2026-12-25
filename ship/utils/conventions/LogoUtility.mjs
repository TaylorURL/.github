// Reads the logo a README opens with, and says what keeps its drawing from being transparent.
export const LOGO = '.github/logo.svg'
const LOGO_IMAGE = /!\[[^\]]*\]\([^)\s]*\.github\/logo\.svg\)/g

// `own` is the repo as owner/name, or undefined when its origin isn't on GitHub.
export const logoAddress = (own) => `https://raw.githubusercontent.com/${own}/main/${LOGO}`

// Takes the logo off a README's text: `shown` when it has one, `misplaced` when one isn't the line above the heading.
export const takeLogo = (text, own) => {
  const [first = '', second = ''] = text.split('\n').map((l) => l.trim()).filter(Boolean)
  const [, name, address = ''] = first.match(/^!\[(.+) logo\]\(([^)\s]+)\)$/) ?? []
  const ours = address === LOGO || (own && address.toLowerCase() === logoAddress(own).toLowerCase())
  const placed = Boolean(ours && second === `# ${name}`)
  const left = placed ? text.replace(first, '') : text
  const misplaced = left.match(LOGO_IMAGE) !== null
  return { text: left.replace(LOGO_IMAGE, ''), shown: placed || misplaced, misplaced }
}

const attributeOf = (tag, name) => tag.match(new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`))?.[1]
export const logoFaults = (svg) => {
  const faults = []
  // A rect in a mask or a clip path paints nothing.
  const drawn = svg.replace(/<!--[\s\S]*?-->/g, '').replace(/<(mask|clipPath)\b[^>]*[^/>]>[\s\S]*?<\/\1>/g, '')
  if (/<(\w+:)?image\b/.test(drawn)) faults.push('holds an <image>; draw it with shapes')
  const root = drawn.match(/<svg\b[^>]*>/)?.[0]
  if (!root) return ['holds no <svg>; draw it']
  const box = attributeOf(root, 'viewBox')?.trim().split(/[\s,]+/).map(Number)
  const [left, top, wide, high] = box ?? [0, 0, parseFloat(attributeOf(root, 'width')), parseFloat(attributeOf(root, 'height'))]
  const covers = (rect) => {
    if (attributeOf(rect, 'fill') === 'none') return false
    const size = (name, whole) => {
      const value = attributeOf(rect, name) ?? '0'
      return value.trim().endsWith('%') ? (parseFloat(value) / 100) * whole : parseFloat(value)
    }
    const [x, y] = [size('x', wide), size('y', high)]
    return x <= left && y <= top && x + size('width', wide) >= left + wide && y + size('height', high) >= top + high
  }
  if ((drawn.match(/<rect\b[^>]*>/g) ?? []).some(covers)) faults.push('has a rect over its whole viewBox; delete it so the background is transparent')
  return faults
}
