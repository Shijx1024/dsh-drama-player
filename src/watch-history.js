import { episodeKey, huangguoId } from './sources.js'

const storeName = 'history'
const stateKey = 'state'
const emptyHistory = { revision: 0, entries: [] }
let database

function openHistory() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('dsh-plugin-djplayer', 2)
    request.onupgradeneeded = event => {
      if (event.oldVersion === 0) {
        request.result.createObjectStore(storeName)
      } else {
        const store = request.transaction.objectStore(storeName)
        const stored = store.get(stateKey)
        stored.onsuccess = () => {
          const history = stored.result
          if (!history) return
          const entries = history.entries.map(({ seriesId, episode, ...entry }) => ({
            ...entry, sourceId: huangguoId, itemId: seriesId, episodeId: episode, episodeNumber: episode, episodic: true,
          }))
          store.put({ ...history, entries }, stateKey)
        }
      }
    }
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => { db.close(); database = undefined }
      resolve(db)
    }
    request.onerror = () => { database = undefined; reject(request.error) }
  })
  return database
}

async function accessHistory(change) {
  const db = await openHistory()
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, change ? 'readwrite' : 'readonly')
    const store = transaction.objectStore(storeName)
    const request = store.get(stateKey)
    let result
    request.onsuccess = () => {
      const previous = request.result ?? emptyHistory
      result = change ? change(previous) : previous
      if (result !== previous) store.put(result, stateKey)
    }
    transaction.oncomplete = () => resolve(result)
    transaction.onabort = () => reject(transaction.error)
  })
}

export function readWatchHistory() {
  return accessHistory()
}

export function saveWatchProgress(stamp, entry) {
  return accessHistory(history => {
    const key = episodeKey(entry)
    if (history.revision !== stamp.revision || (history.removals?.[key] ?? 0) !== stamp.entryRevision) return history
    const existing = history.entries.find(item => episodeKey(item) === key)
    if (existing && existing.updatedAt > entry.updatedAt) return history
    return {
      ...history,
      entries: [entry, ...history.entries.filter(item => episodeKey(item) !== key)]
        .sort((a, b) => b.updatedAt - a.updatedAt),
    }
  })
}

export function removeWatchEntry(entry) {
  const key = episodeKey(entry)
  return accessHistory(history => {
    const entries = history.entries.filter(item => episodeKey(item) !== key)
    if (entries.length === history.entries.length) return history
    return {
      ...history, entries,
      removals: { ...history.removals, [key]: (history.removals?.[key] ?? 0) + 1 },
    }
  })
}

export function clearWatchHistory() {
  return accessHistory(history => ({ revision: history.revision + 1, entries: [] }))
}

export function watchPercentage(entry) {
  return Math.floor(100 * (entry.seconds / entry.duration))
}

export function groupWatchHistory(entries) {
  const groups = new Map()
  for (const entry of entries) {
    const key = JSON.stringify([entry.sourceId, entry.itemId])
    if (!groups.has(key)) groups.set(key, { key, entries: [] })
    groups.get(key).entries.push(entry)
  }
  return Array.from(groups.values())
}

export function trackWatchProgress(source, setSaveFailed) {
  const key = episodeKey(source)
  const stamp = readWatchHistory().then(history => ({
    revision: history.revision, entryRevision: history.removals?.[key] ?? 0,
  }), () => { setSaveFailed(true); return null })
  let lastSave
  return (video, preview, force) => {
    const { currentTime, duration, ended } = video
    if (!Number.isFinite(currentTime) || !Number.isFinite(duration) || duration <= 0) return
    const seconds = ended ? duration : Math.max(0, Math.min(currentTime, duration))
    const updatedAt = Date.now()
    if (lastSave && ((lastSave.seconds === seconds && lastSave.duration === duration)
        || (!force && updatedAt - lastSave.updatedAt < 5000))) return

    const { sourceId, itemId, title, episodeId, episodeNumber, episodic, sourceName } = source
    const entry = { sourceId, itemId, title, episodeId, episodeNumber, episodic, sourceName, seconds, duration, preview, updatedAt }
    lastSave = entry
    void stamp.then(async value => {
      if (value === null) return
      await saveWatchProgress(value, entry)
      setSaveFailed(false)
    }).catch(() => setSaveFailed(true))
  }
}
