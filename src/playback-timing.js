// Bounded local diagnostics adapted from HGhub's playbackTiming.ts (revision 9a2585e).
const timings = []
let nextId = 0

export function startPlaybackTiming(intentAt = performance.now()) {
  const id = ++nextId
  return (phase, started = intentAt) => {
    const at = performance.now()
    const entry = { id, phase, at, elapsedMs: Math.round(at - started) }
    timings.push(entry)
    if (timings.length > 200) timings.shift()
    if (__DJPLAYER_DEBUG__) console.debug('[DJPlayer playback]', entry)
  }
}

export function readPlaybackTimings() {
  return timings.slice()
}

// Keep the first failure across the retry/remount so a later error cannot hide its cause.
const interruptionKey = 'djplayer.last-interruption.v1'
let lastInterruption

export function rememberInterruption(reason, status, video, position, ahead) {
  const entry = {
    at: Date.now(), reason,
    seconds: position?.seconds ?? null, duration: position?.duration ?? null,
    mediaTime: video && Number.isFinite(video.currentTime) ? video.currentTime : null,
    ahead, code: video?.error?.code ?? null, status: Number.isInteger(status) ? status : null,
  }
  lastInterruption = entry
  try { localStorage.setItem(interruptionKey, JSON.stringify(entry)) } catch { /* memory-only */ }
}

export function readInterruption() {
  if (lastInterruption) return lastInterruption
  try {
    const entry = JSON.parse(localStorage.getItem(interruptionKey))
    return typeof entry?.reason === 'string' && Number.isFinite(entry.at) ? entry : null
  } catch { return null }
}
