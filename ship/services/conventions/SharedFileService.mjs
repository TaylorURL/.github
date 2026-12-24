// Changes a JSON file that several sessions on one machine write at once, such as the skill's tally and rule versions.
import { randomUUID } from 'node:crypto'
import { existsSync, linkSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'

const PAUSE_MS = 25
// A change takes milliseconds, so a lock this old was left by a process that died.
const DEAD_MS = 10000

const pause = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, PAUSE_MS)
const orGone = (read) => {
  try {
    return read()
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}
const ownerOf = (lock) => orGone(() => readFileSync(lock, 'utf8'))

// The lock is a file that names its owner and appears whole or not at all.
const takeLock = (lock, owner) => {
  const mine = `${lock}.${owner}`
  writeFileSync(mine, owner)
  try {
    for (;;) {
      try {
        // The lock keeps this file's time, so a long wait must not make it look old the moment it is taken.
        const now = new Date()
        utimesSync(mine, now, now)
        linkSync(mine, lock)
        return
      } catch (error) {
        if (error.code !== 'EEXIST') throw error
      }
      const holder = ownerOf(lock)
      const since = orGone(() => statSync(lock).mtimeMs)
      // Only the waiter that made the holder's grave takes the lock away, and only while that holder's name is still on it.
      if (holder && since && Date.now() - since > DEAD_MS) {
        const grave = `${lock}.dead-${holder}`
        try {
          writeFileSync(grave, owner, { flag: 'wx' })
          if (ownerOf(lock) === holder) rmSync(lock, { force: true })
          rmSync(grave, { force: true })
        } catch (error) {
          if (error.code !== 'EEXIST') throw error
          if (Date.now() - (orGone(() => statSync(grave).mtimeMs) ?? Date.now()) > DEAD_MS) rmSync(grave, { force: true })
        }
      }
      pause()
    }
  } finally {
    rmSync(mine, { force: true })
  }
}

// Reads the file, lets `change` edit it, and saves it before another writer reads. Returns what `change` returns.
// `change` runs again when this process stalled so long that its lock was taken away, so it touches only its argument.
export const updateShared = (path, empty, change) => {
  const lock = `${path}.lock`
  for (;;) {
    const owner = randomUUID()
    takeLock(lock, owner)
    const next = `${path}.${owner}`
    try {
      const value = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : structuredClone(empty)
      const result = change(value)
      writeFileSync(next, JSON.stringify(value, null, 2) + '\n')
      if (ownerOf(lock) !== owner) continue
      renameSync(next, path)
      return result
    } finally {
      rmSync(next, { force: true })
      if (ownerOf(lock) === owner) rmSync(lock, { force: true })
    }
  }
}
