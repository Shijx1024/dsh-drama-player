// Preparation ownership adapted from HGhub's nextEpisode.ts (revision 9a2585e).
import { bufferedAhead } from './media.js'

const lifetime = 90_000
const warmTimeout = 8_000
const refreshMargin = 5_000
const retryDelay = 10_000
const offerLimit = 3

function episodeKey(seriesId, episode) {
  return seriesId + ':' + episode
}

export function nextEpisodeBufferState(video) {
  if (video.seeking) return 'low'
  const remaining = video.duration - video.currentTime
  // The final frames naturally consume the buffer. Keep a prepared episode for ended.
  if (remaining <= 0.25) return 'finishing'
  return bufferedAhead(video) >= Math.min(8, remaining - 0.25) ? 'ready' : 'low'
}

export class NextEpisode {
  constructor(requestSource, createSession, now = Date.now) {
    this.requestSource = requestSource
    this.createSession = createSession
    this.now = now
  }

  offer(seriesId, episode) {
    const key = episodeKey(seriesId, episode)
    const now = this.now()
    if (this.entry?.key === key && this.entry.expires > now + refreshMargin) return
    this.clear()
    if (this.lastKey !== key || this.lastOffer + lifetime <= now) {
      this.lastKey = key
      this.attempts = 0
      this.lastOffer = -Infinity
    }
    if (this.attempts >= offerLimit || this.lastOffer + retryDelay > now) return
    this.attempts++
    this.lastOffer = now

    const controller = new AbortController()
    const entry = { key, controller, expires: now + lifetime }
    this.entry = entry
    entry.expiryTimer = setTimeout(() => this.discard(entry), lifetime)
    entry.pending = this.requestSource({ operation: 'play', id: seriesId, episode }, controller.signal)
      .then(source => {
        if (controller.signal.aborted) return
        const session = this.createSession(source, this.entry === entry)
        if (this.entry === entry) {
          entry.session = session
          this.warm(entry)
        }
        return session
      }, () => this.discard(entry))
  }

  warm(entry) {
    const { session } = entry
    const { video } = session
    const stop = () => {
      video.removeEventListener('progress', buffered)
      video.removeEventListener('canplay', buffered)
      video.removeEventListener('error', failed)
      clearTimeout(timer)
    }
    const failed = () => this.discard(entry)
    const buffered = () => {
      const target = Math.min(3, video.duration)
      if (video.readyState >= 2 && target > 0 && bufferedAhead(video) >= target - 0.05) {
        entry.warmed = true
        stop()
        session.rest()
      }
    }
    const timer = setTimeout(failed, warmTimeout)
    entry.stopWatching = stop
    video.addEventListener('progress', buffered)
    video.addEventListener('canplay', buffered)
    video.addEventListener('error', failed)
    session.onFailure(failed)
    if (session.failed) failed()
    else buffered()
  }

  available(seriesId, episode) {
    const entry = this.entry
    if (!entry || entry.key !== episodeKey(seriesId, episode)
      || entry.expires <= this.now() + refreshMargin || entry.session?.failed) return
    return entry
  }

  takeReady(seriesId, episode) {
    const entry = this.available(seriesId, episode)
    if (!entry?.warmed || entry.session.video.readyState < 3) return
    this.detach(entry)
    return entry.session
  }

  async take(seriesId, episode, signal) {
    const entry = this.available(seriesId, episode)
    if (!entry) {
      this.clear()
      return
    }

    this.detach(entry)
    const cancel = () => entry.controller.abort()
    if (signal.aborted) cancel()
    else signal.addEventListener('abort', cancel, { once: true })
    try {
      const session = await entry.pending
      if (!session) return
      if (signal.aborted || session.failed) session.dispose()
      else return session
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  }

  detach(entry) {
    this.entry = undefined
    clearTimeout(entry.expiryTimer)
    entry.stopWatching?.()
  }

  discard(entry) {
    if (this.entry !== entry) return
    this.detach(entry)
    entry.controller.abort()
    entry.session?.dispose()
  }

  stopWarmup() {
    if (this.entry && !this.entry.warmed) this.discard(this.entry)
  }

  clear() {
    if (this.entry) this.discard(this.entry)
  }
}
