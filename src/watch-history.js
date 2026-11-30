const storeName = 'history'
const stateKey = 'state'
const emptyHistory = { revision: 0, entries: [] }
let database

function openHistory() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('dsh-plugin-djplayer', 1)
    request.onupgradeneeded = () => request.result.createObjectStore(storeName)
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

export function saveWatchProgress(revision, entry) {
  return accessHistory(history => {
    if (history.revision !== revision) return history
    const existing = history.entries.find(item => item.seriesId === entry.seriesId)
    if (existing && existing.updatedAt > entry.updatedAt) return history
    return {
      revision,
      entries: [entry, ...history.entries.filter(item => item.seriesId !== entry.seriesId)]
        .sort((a, b) => b.updatedAt - a.updatedAt),
    }
  })
}

export function clearWatchHistory() {
  return accessHistory(history => ({ revision: history.revision + 1, entries: [] }))
}

export function watchPercentage(entry) {
  return Math.floor(100 * (entry.seconds / entry.duration))
}

export function trackWatchProgress(source, setSaveFailed) {
  const revision = readWatchHistory().then(history => history.revision, () => { setSaveFailed(true); return null })
  let lastSave
  return (video, preview, force) => {
    const { currentTime, duration, ended } = video
    if (!Number.isFinite(currentTime) || !Number.isFinite(duration) || duration <= 0) return
    const seconds = ended ? duration : Math.max(0, Math.min(currentTime, duration))
    const updatedAt = Date.now()
    if (lastSave && ((lastSave.seconds === seconds && lastSave.duration === duration)
        || (!force && updatedAt - lastSave.updatedAt < 5000))) return

    const entry = { seriesId: source.seriesId, title: source.title, episode: source.episode, seconds, duration, preview, updatedAt }
    lastSave = entry
    void revision.then(async value => {
      if (value === null) return
      await saveWatchProgress(value, entry)
      setSaveFailed(false)
    }).catch(() => setSaveFailed(true))
  }
}
