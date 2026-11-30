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

export function recentUnfinishedShows(entries, sources) {
  const enabled = new Set(sources.map(source => source.id))
  const shows = []
  for (const group of groupWatchHistory(entries)) {
    const [entry] = group.entries
    if (!enabled.has(entry.sourceId) || entry.seconds <= 0) continue
    const watched = new Map(group.entries.map(record => [record.episodeId, record]))
    const visited = new Set()
    let { episodeId, episodeNumber } = entry
    while (!visited.has(episodeId)) {
      const resume = watched.get(episodeId)
      if (!resume || resume.seconds < resume.duration) {
        shows.push({ key: group.key, entry, episodeId, episodeNumber, resume })
        break
      }
      const next = resume.nextEpisode
      if (!resume.episodic || resume.preview || !next?.id || !Number.isSafeInteger(next.number) || next.number < 1) break
      visited.add(episodeId)
      episodeId = next.id
      episodeNumber = next.number
    }
    if (shows.length === 3) break
  }
  return shows
}

export function historyTargetEpisode(episodes, { entry, episodeId }) {
  const episode = episodes.find(item => item.id === episodeId)
  if (!episode) throw new Error(episodeId === entry.episodeId ? 'historyEpisodeMissing' : 'historyNextEpisodeMissing')
  return episode
}

export function seriesPlaybackTarget(episodes, progress) {
  if (!episodes.length) return null
  let latest
  let index = -1
  for (const [i, episode] of episodes.entries()) {
    const saved = progress.get(episode.id)
    if (saved && (!latest || saved.updatedAt > latest.updatedAt)) {
      latest = saved
      index = i
    }
  }
  if (!latest) return { episode: episodes[0], label: 'startEpisode' }
  if (latest.seconds < latest.duration) return { episode: episodes[index], resume: latest, label: 'resumeEpisode' }
  if (!latest.preview) {
    for (const episode of episodes.slice(index + 1)) {
      const saved = progress.get(episode.id)
      if (!saved) return { episode, label: 'startEpisode' }
      if (saved.seconds < saved.duration) return { episode, resume: saved, label: 'resumeEpisode' }
      if (saved.preview) return { episode, resume: saved, label: 'replayEpisode' }
    }
  }
  return { episode: episodes[index], resume: latest, label: 'replayEpisode' }
}

function searchText(text) {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
}

export function historyEpisodeLabel(entry, pattern) {
  const number = pattern.replace('{number}', entry.episodeNumber)
  const title = entry.episodeTitle
  if (typeof title !== 'string' || !title || title === entry.title || searchText(title) === searchText(number)) return number
  return number + ' · ' + title
}

export function groupWatchHistory(entries, { sourceId, query = '', episodeLabel = '{number}' } = {}) {
  const needle = searchText(query)
  const groups = new Map()
  for (const entry of entries) {
    if (sourceId && sourceId !== entry.sourceId) continue
    if (needle && !searchText(entry.title).includes(needle)
        && !(entry.episodic && searchText(historyEpisodeLabel(entry, episodeLabel)).includes(needle))) continue
    const key = JSON.stringify([entry.sourceId, entry.itemId])
    if (!groups.has(key)) groups.set(key, { key, entries: [] })
    groups.get(key).entries.push(entry)
  }
  return Array.from(groups.values())
}

export function trackWatchProgress(source, setSaveFailed, nextEpisode) {
  const key = episodeKey(source)
  const stamp = readWatchHistory().then(history => ({
    revision: history.revision, entryRevision: history.removals?.[key] ?? 0,
  }), () => { setSaveFailed(true); return null })
  let lastSave
  return ({ seconds, duration, preview }, force) => {
    const updatedAt = Date.now()
    if (lastSave && ((lastSave.seconds === seconds && lastSave.duration === duration)
        || (!force && updatedAt - lastSave.updatedAt < 5000))) return

    const { sourceId, itemId, title, episodeId, episodeNumber, episodeTitle, episodic, sourceName } = source
    const entry = { sourceId, itemId, title, episodeId, episodeNumber, episodeTitle, episodic, sourceName, seconds, duration, preview, updatedAt }
    if (nextEpisode) entry.nextEpisode = { id: nextEpisode.id, number: nextEpisode.number }
    lastSave = entry
    void stamp.then(async value => {
      if (value === null) return
      await saveWatchProgress(value, entry)
      setSaveFailed(false)
    }).catch(() => setSaveFailed(true))
  }
}
