#!/usr/bin/env node
// Loads a site in Chrome and fails when a visitor would see it broken.
//
//   smoke.mjs --dir <built folder>   serve the folder and load it, before a merge
//   smoke.mjs --url <address>        load the live site, after a deploy
//
// A page fails on an uncaught script error, a first-party page, script or
// stylesheet that does not load, or a body that renders nothing. It loads the
// front page, up to five pages the front page links to, and any path listed
// under "paths" in .ship.json at the repo top.
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, normalize, resolve } from 'node:path'

const args = process.argv.slice(2)
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : '')
const dir = flag('--dir')
const live = flag('--url')
if (!dir && !live) {
  console.error('usage: smoke.mjs --dir <folder> | --url <address>')
  process.exit(2)
}

const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain', '.xml': 'application/xml',
  '.webmanifest': 'application/manifest+json', '.map': 'application/json',
}

function serve(root) {
  const base = resolve(root)
  const isFile = (path) => existsSync(path) && statSync(path).isFile()
  const server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url, 'http://local').pathname)
    const wanted = normalize(join(base, path))
    if (!wanted.startsWith(base)) return response.writeHead(403).end()
    const hit = [wanted, `${wanted}.html`, join(wanted, 'index.html')].find(isFile)
    // A path with an extension that is not on disk is a missing asset. Anything
    // else is a route the app answers from its front page.
    const file = hit ?? (extname(path) ? '' : join(base, 'index.html'))
    if (!file || !isFile(file)) return response.writeHead(404).end('not found')
    response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
    response.end(readFileSync(file))
  })
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done(server)))
}

const require = createRequire(`${process.env.SMOKE_MODULES ?? process.cwd()}/`)
const { chromium } = require('playwright-core')

async function visit(browser, address) {
  const origin = new URL(address).origin
  const problems = []
  const page = await browser.newPage()
  page.on('pageerror', (error) => problems.push(`script error: ${String(error.message).split('\n')[0]}`))
  page.on('response', (response) => {
    const request = response.request()
    const firstParty = response.url().startsWith(origin)
    const matters = ['document', 'script', 'stylesheet'].includes(request.resourceType())
    // The host answers these paths itself, so a folder served here never has them.
    const hosted = dir && /^\/(_vercel|api)\//.test(new URL(response.url()).pathname)
    if (firstParty && matters && !hosted && response.status() >= 400) {
      problems.push(`${response.status()} ${new URL(response.url()).pathname}`)
    }
  })
  let links = []
  try {
    await page.goto(address, { waitUntil: 'load', timeout: 30000 })
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {})
    // Some sites start their app a moment after load, so an error there needs
    // time to surface before the page is judged.
    await page.waitForTimeout(2500)
    const drawn = await page.evaluate(
      () => document.body.innerText.trim().length + document.querySelectorAll('img,svg,canvas,video').length,
    )
    if (!drawn) problems.push('the page rendered nothing')
    links = await page.evaluate(() => [...document.querySelectorAll('a[href]')].map((a) => a.href))
  } catch (error) {
    problems.push(`did not load: ${String(error.message).split('\n')[0]}`)
  }
  await page.close()
  return { problems, links }
}

async function run(address) {
  const browser = await chromium.launch({ channel: 'chrome' })
  const origin = new URL(address).origin
  const front = await visit(browser, address)
  const found = [`${new URL(address).pathname}: ${front.problems.join('; ') || 'ok'}`]
  let failed = front.problems.length

  const linked = front.links
    .filter((href) => href.startsWith(origin))
    .map((href) => new URL(href).pathname)
    .filter((path) => path !== '/' && !extname(path))
  const listed = existsSync('.ship.json') ? (JSON.parse(readFileSync('.ship.json', 'utf8')).paths ?? []) : []
  for (const path of [...new Set([...listed, ...[...new Set(linked)].slice(0, 5)])]) {
    const { problems } = await visit(browser, origin + path)
    found.push(`${path}: ${problems.join('; ') || 'ok'}`)
    failed += problems.length
  }
  await browser.close()
  return { failed, found }
}

let server
let address = live
if (dir) {
  server = await serve(dir)
  address = `http://127.0.0.1:${server.address().port}/`
}
// A live site can answer from the old build for a moment after a deploy, so a
// live failure is read twice more before it counts.
const tries = live ? 3 : 1
// A client's site can be paused on purpose: every page answers 503 with this
// header until they pay. That is not a broken release.
if (live && (await fetch(live).then((r) => r.headers.has('x-site-paused'), () => false))) {
  console.log(`${live} is paused on purpose, so there is nothing to load`)
  process.exit(0)
}
let result
for (let attempt = 1; attempt <= tries; attempt++) {
  result = await run(address)
  if (!result.failed) break
  if (attempt < tries) await new Promise((wait) => setTimeout(wait, 20000))
}
server?.close()
console.log(result.found.join('\n'))
if (result.failed) {
  console.log(`::error title=ship:smoke::${dir ? 'The built site' : live} is broken: ${result.found.filter((line) => !line.endsWith(': ok')).join(' | ')}`)
  process.exit(1)
}
console.log(`smoke passed: ${result.found.length} pages`)
