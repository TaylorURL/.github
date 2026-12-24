// Reads a repo's files as they are now, and as they were where this branch left main.
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { hashOf, isRead } from '../../utils/conventions/RunLogUtility.mjs'
import { LOG, LOGBOOK, settingsPath } from '../../utils/conventions/SettingsUtility.mjs'

export const parsed = (text) => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
// Every kept path with its proof, or with none when the settings give none.
export const proofsIn = (cfg) => ({ ...Object.fromEntries((cfg?.keep ?? []).map((path) => [path, ''])), ...cfg?.keepWhy, ...cfg?.longWhy })

// `read` gives a path's text, or null. Returns the texts a run reads, a print for every file, and package.json's scripts.
const viewOf = (paths, read, isKept) => {
  const texts = new Map()
  const tracked = new Map()
  for (const path of paths) {
    let text
    const textOf = () => (text === undefined ? (text = read(path)) : text)
    let print
    // A run rewrites its own log, so a file that names the log rests only on its being there.
    tracked.set(path, () => (print ??= hashOf((textOf() ?? '').replace(/\r\n/g, '\n'))))
    if (!isKept(path) && textOf() !== null && isRead(path, text)) texts.set(path, text)
  }
  // Every run rewrites these two, so a file that names one rests on nothing in it, whether or not it exists yet.
  for (const path of [LOG, LOGBOOK]) tracked.set(path, () => 'kept by the run')
  const scripts = parsed((tracked.has('package.json') && read('package.json')) || '')?.scripts ?? {}
  return { texts, tracked, scripts }
}
export const viewNow = ({ repo, files, isKept }) => {
  const read = (path) => {
    try {
      return readFileSync(join(repo, path), 'utf8')
    } catch {
      return null
    }
  }
  return viewOf(files, read, isKept)
}

const quietly = (repo, args, env = process.env) => {
  try {
    return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'], env })
  } catch {
    return null
  }
}

// What the branch did to each path, unstaged and untracked files included, by staging them in a copy of the index.
const branchChanges = (repo, base) => {
  const scratch = mkdtempSync(join(tmpdir(), 'conventions-index-'))
  try {
    const env = { ...process.env, GIT_INDEX_FILE: join(scratch, 'index') }
    const index = resolve(repo, quietly(repo, ['rev-parse', '--git-path', 'index']).trim())
    if (existsSync(index)) copyFileSync(index, env.GIT_INDEX_FILE)
    quietly(repo, ['add', '-A'], env)
    return quietly(repo, ['diff', '--cached', '--name-status', '-z', '-M', base], env) ?? ''
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

// A conflict settled with one side's log would drop what --miss wrote in the other, so each commit's log is read.
const pastLogs = (repo, base) => {
  const commits = quietly(repo, ['rev-list', '--full-history', `${base}..HEAD`, '--', LOG])?.split('\n').filter(Boolean) ?? []
  return commits.map((commit) => parsed(quietly(repo, ['show', `${commit}:${LOG}`])))
}

// Returns main's view as the branch left it, its proofs and run log, every log the branch committed, the `added` paths, and `wasAt`: a path now -> its path there.
export const viewBefore = ({ repo, files, isKept }, now) => {
  const main = ['origin/HEAD', 'origin/main'].find((ref) => quietly(repo, ['rev-parse', '-q', '--verify', ref]))
  if (!main) throw new Error('origin/main is not here, so what this branch changed cannot be told; run git fetch origin')
  const base = quietly(repo, ['merge-base', main, 'HEAD'])?.trim()
  if (!base) throw new Error('this branch shares no commit with origin/main')
  const changed = new Set()
  const added = new Set()
  const wasAt = new Map()
  const parts = branchChanges(repo, base).split('\0')
  while (parts.length > 1) {
    const status = parts.shift()
    const path = parts.shift()
    changed.add(path)
    if (status === 'A') added.add(path)
    if (status[0] !== 'R') continue
    const to = parts.shift()
    changed.add(to)
    wasAt.set(to, path)
  }
  const nowAt = new Map([...wasAt].map(([to, from]) => [from, to]))
  const at = (path) => quietly(repo, ['show', `${base}:${path}`])
  const paths = quietly(repo, ['ls-tree', '-r', '--name-only', '-z', base]).split('\0').filter((path) => path && !path.split('/').includes('node_modules'))
  const read = (path) => (changed.has(path) || !files.includes(path) ? at(path) : (now.texts.get(path) ?? at(path)))
  const settings = settingsPath((path) => paths.includes(path))
  return { ...viewOf(paths, read, (path) => isKept(path) || isKept(nowAt.get(path) ?? path)), added, wasAt, nowAt, kept: proofsIn(settings && parsed(at(settings))), log: parsed(at(LOG)), pastLogs: pastLogs(repo, base) }
}
