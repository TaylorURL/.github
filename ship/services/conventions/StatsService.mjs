// Changes stats.json, the skill's tally. Several landings on one machine write it at once, so each change holds a lock.
import { existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, statSync, writeFileSync } from 'node:fs'

const PAUSE_MS = 25
// A change takes milliseconds, so a lock this old was left by a process that died.
const DEAD_MS = 10000

const pause = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, PAUSE_MS)
const takeLock = (lock) => {
  for (;;) {
    try {
      mkdirSync(lock)
      return
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
    try {
      if (Date.now() - statSync(lock).mtimeMs > DEAD_MS) rmdirSync(lock)
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    pause()
  }
}

// Reads the tally, lets `change` edit it in place, and saves it before anyone else can read. Returns what `change` returns.
export const updateStats = (path, change) => {
  const lock = `${path}.lock`
  takeLock(lock)
  try {
    const stats = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : { records: 0, rules: {}, sizes: {} }
    const result = change(stats)
    writeFileSync(`${path}.new`, JSON.stringify(stats, null, 2) + '\n')
    renameSync(`${path}.new`, path)
    return result
  } finally {
    rmdirSync(lock)
  }
}
