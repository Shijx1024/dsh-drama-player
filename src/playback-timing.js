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
