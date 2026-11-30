import test from 'node:test'
import assert from 'node:assert/strict'
import { attachMedia, isTimeBuffered, localSeekCopy, localSource, seekAt } from '../src/media.js'
import { NextEpisode, nextEpisodeBufferState } from '../src/next-episode.js'
import { PlaybackProgress } from '../src/playback-progress.js'
import { turnCompletionProjection } from '../src/turn-completion.js'

const playlist = { kind: 'hls', url: 'https://media.example.test/playlist.m3u8' }
const episode = (itemId, episodeId, sourceId = 'huangguo') => ({ sourceId, itemId, episodeId })

test('the session publishes a new playback pause sequence only when a turn succeeds', () => {
  const { init, apply, wire } = turnCompletionProjection
  const first = init()
  const otherSession = init()
  assert.equal(wire.view(first), null)
  assert.equal(apply(first, { type: 'turn/start', seq: 1 }), first)
  assert.equal(apply(first, { type: 'step/end', seq: 2 }), first)
  const done = apply(first, { type: 'turn/end', seq: 3, data: { reason: { kind: 'completed' } } })
  assert.equal(wire.viewSchema.parse(wire.view(done)), 3)
  assert.equal(apply(done, { type: 'turn/end', seq: 4, data: { reason: { kind: 'aborted' } } }), done)
  assert.equal(apply(done, { type: 'turn/end', seq: 5, data: { reason: { kind: 'blocked' } } }), done)
  assert.equal(wire.view(otherSession), null)
  assert.equal(apply(done, { type: 'turn/end', seq: 6, data: { reason: { kind: 'completed' } } }), 6)
})

function videoStub(nativeHls = '') {
  return {
    canPlayType: () => nativeHls,
    pause() { this.paused = true },
    removeAttribute(name) { delete this[name] },
    load() { this.released = true },
  }
}

function mockHls() {
  let engine
  class Hls {
    static Events = { ERROR: 'error' }
    static ErrorTypes = { MEDIA_ERROR: 'media', NETWORK_ERROR: 'network' }
    static isSupported() { return true }

    constructor() { engine = this }
    on(_, callback) { this.emit = data => callback('error', data) }
    attachMedia(video) { this.video = video }
    loadSource(url) { this.url = url }
    recoverMediaError() { this.recoveries = (this.recoveries ?? 0) + 1 }
    destroy() { this.destroys = (this.destroys ?? 0) + 1 }
  }
  return { Hls, getEngine: () => engine }
}

test('local video and native HLS release their media source on teardown', async () => {
  const video = videoStub()
  assert.equal(localSource(new File(['x'], 'notes.txt')), null)
  const file = localSource(new File(['sample'], 'clip.webm', { type: 'video/webm' }))
  const releaseFile = attachMedia(video, file, null, assert.fail)
  const blobUrl = video.src
  assert.equal(await (await fetch(blobUrl)).text(), 'sample')
  releaseFile()
  assert.equal(video.src, undefined)
  assert.equal(video.paused, true)
  assert.equal(video.released, true)
  await assert.rejects(fetch(blobUrl))

  const native = videoStub('probably')
  const releaseHls = attachMedia(native, playlist, { isSupported: () => false }, assert.fail)
  assert.equal(native.src, playlist.url)
  releaseHls()
  assert.equal(native.src, undefined)
})

test('desktop MP4 attaches the anonymous seekable URL and keeps the same-origin recovery address', async t => {
  const video = videoStub()
  const url = '/api/djplayer/media?ticket=test'
  const desktopUrl = 'http://127.0.0.1:12345' + url
  const source = { kind: 'video', url, desktopUrl }
  const release = attachMedia(video, source, null, assert.fail)
  assert.equal(video.src, desktopUrl)
  assert.equal(video.crossOrigin, 'anonymous')
  release()
  const page = 'dsh-app://app/'
  t.mock.method(globalThis, 'fetch', async address => {
    assert.equal(address.href, new URL(url, page).href)
    return new Response('sample', { headers: { 'content-type': 'video/mp4' } })
  })
  const local = await localSeekCopy(source, page)(new AbortController().signal)
  assert.equal(await local.file.text(), 'sample')
})

test('MSE takes precedence over tentative native HLS and cleans up on failure', () => {
  const { Hls, getEngine } = mockHls()
  const failures = []
  const video = videoStub('maybe')
  const release = attachMedia(video, playlist, Hls, reason => failures.push(reason))
  const engine = getEngine()
  assert.equal(video.src, undefined)
  assert.equal(engine.url, playlist.url)
  assert.equal(engine.video, video)

  engine.emit({ fatal: false, type: 'network' })
  engine.emit({ fatal: true, type: 'media' })
  assert.equal(engine.recoveries, 1)
  assert.deepEqual(failures, [])

  engine.emit({ fatal: true, type: 'network' })
  release()
  engine.emit({ fatal: true, type: 'network' })
  assert.equal(engine.destroys, 1)
  assert.deepEqual(failures, ['hlsNetworkError'])
})

test('an expired HLS resource is reported before destroying buffered media or retrying the stale URL', () => {
  const { Hls, getEngine } = mockHls()
  const results = []
  const release = attachMedia(videoStub(), playlist, Hls, (reason, status) => {
    results.push({ reason, status, destroyed: getEngine().destroys })
  })
  getEngine().emit({ fatal: false, type: 'network', response: { code: 403 } })
  assert.deepEqual(results, [{ reason: 'hlsNetworkError', status: 403, destroyed: undefined }])
  release()
  assert.equal(getEngine().destroys, 1)
})

function testSession() {
  const video = Object.assign(new EventTarget(), {
    currentTime: 0, duration: 30, readyState: 0,
    buffered: { length: 0, start: () => 0, end: () => 4 },
  })
  return {
    video,
    onFailure(callback) { this.fail = callback },
    rest() { this.rested = true },
    dispose() { this.disposed = true },
  }
}

test('next episode promotion reuses the buffered element and stops speculative listeners', async t => {
  const session = testSession()
  const requests = []
  const next = new NextEpisode(async payload => { requests.push(payload); return playlist }, () => session)
  t.after(() => next.clear())
  next.offer(episode(20, 2))
  next.offer(episode(20, 2))
  await Promise.resolve()
  assert.equal(requests.length, 1)
  assert.equal(session.rested, undefined)
  assert.equal(next.takeReady(episode(20, 2)), undefined)
  session.video.readyState = 2
  session.video.buffered.length = 1
  session.video.dispatchEvent(new Event('progress'))
  assert.equal(session.rested, true)
  assert.equal(next.takeReady(episode(20, 2)), undefined)
  session.video.readyState = 3
  next.stopWarmup()
  assert.equal(next.takeReady(episode(20, 2)), session)
  session.video.dispatchEvent(new Event('error'))
  next.clear()
  assert.equal(session.disposed, undefined)
  assert.equal(await next.take(episode(20, 2), new AbortController().signal), undefined)
})

test('the final time update preserves the next episode until automatic advance', () => {
  const { video } = testSession()
  assert.equal(nextEpisodeBufferState(video), 'low')
  video.currentTime = 29.92
  assert.equal(nextEpisodeBufferState(video), 'finishing')
  video.seeking = true
  assert.equal(nextEpisodeBufferState(video), 'low')
})

test('next-episode warming reserves eight seconds at the current playback speed', () => {
  const { video } = testSession()
  video.buffered.length = 1
  video.buffered.end = () => 10
  assert.equal(nextEpisodeBufferState(video), 'ready')
  video.playbackRate = 2
  assert.equal(nextEpisodeBufferState(video), 'low')
  video.buffered.end = () => 16
  assert.equal(nextEpisodeBufferState(video), 'ready')
})

test('identical item and episode IDs from different sources cannot promote the same prebuffer', async t => {
  const session = testSession()
  const offered = []
  const next = new NextEpisode(async reference => { offered.push(reference); return playlist }, () => session)
  t.after(() => next.clear())
  const original = episode('shared', 'ep2')
  const other = episode('shared', 'ep2', 'json:second')
  next.offer(original)
  await Promise.resolve()
  session.video.readyState = 3
  session.video.buffered.length = 1
  session.video.dispatchEvent(new Event('progress'))
  assert.equal(next.takeReady(other), undefined)
  assert.equal(await next.take(other, new AbortController().signal), undefined)
  assert.deepEqual(offered, [original])
  assert.equal(session.disposed, true)
})

test('stopping speculation aborts stale resolution and blocks an immediate retry', async t => {
  const pending = Promise.withResolvers()
  let signal, calls = 0, now = 1000
  const next = new NextEpisode((_payload, requestSignal) => {
    signal = requestSignal
    calls++
    return pending.promise
  }, () => assert.fail('Cancelled speculation attached a source'), () => now)
  t.after(() => next.clear())
  next.offer(episode(21, 3))
  next.stopWarmup()
  assert.equal(signal.aborted, true)
  next.offer(episode(21, 3))
  assert.equal(calls, 1)
  pending.resolve(playlist)
  assert.equal(await next.take(episode(21, 3), new AbortController().signal), undefined)
  now += 11_000
  next.offer(episode(21, 3))
  next.clear()
  assert.equal(calls, 2)
})

test('promotion can take an in-flight request and abort it with foreground ownership', async t => {
  const pending = Promise.withResolvers()
  const session = testSession()
  let preload, signal
  const next = new NextEpisode((_payload, requestSignal) => { signal = requestSignal; return pending.promise },
    (_source, speculative) => { preload = speculative; return session })
  t.after(() => next.clear())
  next.offer(episode(21, 3))
  const foreground = new AbortController()
  const claimed = next.take(episode(21, 3), foreground.signal)
  next.clear()
  assert.equal(signal.aborted, false)
  pending.resolve(playlist)
  assert.equal(await claimed, session)
  assert.equal(preload, false)
  assert.equal(session.rested, undefined)

  const owned = Promise.withResolvers()
  const cancellable = new NextEpisode((_payload, requestSignal) => { signal = requestSignal; return owned.promise },
    () => assert.fail('An aborted foreground navigation attached a source'))
  cancellable.offer(episode(20, 2))
  const abandoned = cancellable.take(episode(20, 2), foreground.signal)
  foreground.abort()
  assert.equal(signal.aborted, true)
  owned.resolve(playlist)
  assert.equal(await abandoned, undefined)
})

test('a prepared episode nearing expiry is released and must be resolved fresh', async t => {
  let now = 0
  const session = testSession()
  const next = new NextEpisode(async () => playlist, () => session, () => now)
  t.after(() => next.clear())
  next.offer(episode(21, 3))
  await Promise.resolve()
  now = 86_000
  assert.equal(await next.take(episode(21, 3), new AbortController().signal), undefined)
  assert.equal(session.disposed, true)
})

test('seek positions clamp to the track and skip live or unloaded timelines', () => {
  const rect = { left: 10, width: 100 }
  assert.equal(seekAt(0, rect, 180), 0)
  assert.equal(seekAt(60, rect, 180), 90)
  assert.equal(seekAt(130, rect, 180), 180)
  assert.equal(seekAt(60, rect, Infinity), null)
  assert.equal(seekAt(60, rect, NaN), null)
})

test('seek feedback checks the target against each buffered interval, including the end of a loaded video', () => {
  const ranges = { length: 2, start: index => [0, 40][index], end: index => [20, 60][index] }
  for (const seconds of [0, 12, 40, 55, 60]) assert.equal(isTimeBuffered(ranges, seconds, 60), true)
  for (const seconds of [20, 35, 61]) assert.equal(isTimeBuffered(ranges, seconds, 60), false)
  assert.equal(isTimeBuffered({ length: 0 }, 12, 60), false)
})

test('a click or drag outside seekable media keeps the playing position and history', () => {
  const progress = new PlaybackProgress()
  let clock = 6
  const video = {
    readyState: 4, duration: 60,
    seekable: { length: 1, start: () => 0, end: () => 0 },
    get currentTime() { return clock },
    set currentTime(value) { clock = Math.min(value, this.seekable.end(0)) },
  }
  progress.capture(video, false)
  for (const releaseX of [35, 75]) {
    progress.seek(video, seekAt(releaseX, { left: 0, width: 100 }, 60), false)
    progress.capture(video, false)
    assert.equal(video.currentTime, 6)
    assert.equal(progress.position.seconds, 6)
  }
  video.seekable.end = () => 60
  progress.seek(video, 45, false)
  assert.equal(video.currentTime, 45)
  assert.equal(progress.position.seconds, 45)
})

test('only a same-origin DSH video can be reopened as a seekable local file', async t => {
  const page = 'dsh-app://app/'
  const media = { kind: 'video', url: '/fixture.mp4', preview: true, quality: '720p' }
  const controller = new AbortController()
  const request = t.mock.method(globalThis, 'fetch', async () => new Response('fixture', {
    headers: { 'content-type': 'video/mp4' },
  }))
  assert.equal(localSeekCopy(media, 'http://localhost/'), undefined)
  for (const url of ['https://example.test/video', 'dsh-app://elsewhere/file.mp4', 'blob:test']) {
    assert.equal(localSeekCopy({ ...media, url }, page), undefined)
  }
  assert.equal(localSeekCopy({ ...media, kind: 'hls' }, page), undefined)
  const copy = localSeekCopy(media, page)
  assert.equal(request.mock.callCount(), 0)
  const result = await copy(controller.signal)
  const [address, options] = request.mock.calls[0].arguments
  assert.equal(address.href, 'dsh-app://app/fixture.mp4')
  assert.equal(options.mode, 'same-origin')
  assert.equal(options.cache, 'no-store')
  assert.equal(options.signal, controller.signal)
  assert.equal(result.kind, 'file')
  assert.equal(result.preview, true)
  assert.equal(result.quality, '720p')
  assert.equal(result.file.type, 'video/mp4')
  assert.equal(await result.file.text(), 'fixture')
  request.mock.mockImplementation(async () => new Response('partial', { status: 206 }))
  await assert.rejects(copy(controller.signal), /seekCopyFailed/)
  for (const headers of [{ 'content-length': '800' }, { 'content-range': 'bytes 0-6/800' }]) {
    request.mock.mockImplementation(async () => new Response('partial', { headers }))
    await assert.rejects(copy(controller.signal), /seekCopyFailed/)
  }
})

test('resume waits for the target range and a manual seek on the local file may reach the end', () => {
  const saved = { seconds: 45, duration: 60, preview: false }
  const progress = new PlaybackProgress(saved)
  const ends = [10, 35]
  const video = { currentTime: 6, duration: 60, readyState: 3,
    seekable: { length: 2, start: index => [0, 30][index], end: index => ends[index] } }
  assert.equal(progress.seek(video, 20, false), false)
  assert.equal(progress.restore(video, false), false)
  progress.capture(video, false)
  assert.deepEqual(progress.position, saved)
  ends[1] = 60
  assert.equal(progress.restore(video, false), true)
  assert.equal(video.currentTime, 45)
  const toEnd = new PlaybackProgress({ ...saved, seconds: 60 }, true)
  assert.equal(toEnd.restore(video, false), true)
  assert.equal(video.currentTime, 60)
})

test('a saved episode resumes once when metadata precedes a usable duration', () => {
  const saved = { seconds: 41, duration: 90, preview: false }
  for (const duration of [NaN, Infinity, 0]) {
    const progress = new PlaybackProgress(saved)
    const video = { readyState: 1, currentTime: 0, duration, seekable: { length: 1, start: () => 0, end: () => 90 } }
    assert.equal(progress.restore(video, false), false)
    progress.capture(video, false)
    assert.deepEqual(progress.position, saved)
    video.duration = 90
    assert.equal(progress.restore(video, false), true)
    assert.equal(video.currentTime, 41)
    video.currentTime = 42
    assert.equal(progress.restore(video, false), false)
    assert.equal(video.currentTime, 42)
  }
})

test('an interrupted media clock does not erase the last displayed frame or a backward seek', () => {
  const progress = new PlaybackProgress()
  const video = { readyState: 4, duration: 90, currentTime: 41 }
  progress.capture(video, false)
  video.readyState = 0
  video.currentTime = 0
  progress.capture(video, false)
  assert.equal(progress.position.seconds, 41)
  video.readyState = 2
  video.currentTime = 6
  progress.capture(video, false)
  video.error = { code: 2 }
  video.currentTime = 0
  progress.capture(video, false)
  assert.equal(progress.position.seconds, 6)
})

test('an explicit paused seek survives closing before the seek finishes', () => {
  const progress = new PlaybackProgress({ seconds: 41, duration: 90, preview: false })
  const video = { readyState: 1, paused: true, duration: 90, currentTime: 41, seekable: { length: 1, start: () => 0, end: () => 90 } }
  progress.seek(video, 8, false)
  video.seeking = true
  video.currentTime = 0
  progress.capture(video, false)
  assert.deepEqual(progress.position, { seconds: 8, duration: 90, preview: false })
  assert.equal(progress.restore(video, false), false)
})

test('completed episodes replay, previews keep separate positions and ended reaches 100 percent', () => {
  for (const saved of [{ seconds: 90, duration: 90, preview: false }, { seconds: 11, duration: 20, preview: true }]) {
    const video = { readyState: 1, duration: 90, currentTime: 0 }
    const progress = new PlaybackProgress(saved)
    assert.equal(progress.restore(video, false), false)
    assert.equal(video.currentTime, 0)
    assert.equal(progress.position, null)
    video.readyState = 4
    video.currentTime = 89.8
    progress.capture(video, false)
    video.ended = true
    video.currentTime = 89.9
    progress.capture(video, false)
    assert.equal(progress.position.seconds, 90)
  }
})

test('premature EOF preserves the last played position even if the media clock snaps to duration', () => {
  for (const finalTime of [5.9, 12]) {
    const video = { currentTime: 5.9, duration: 12, readyState: 4, ended: false, playbackRate: 2 }
    const progress = new PlaybackProgress()
    progress.capture(video, false)
    video.ended = true
    video.currentTime = finalTime
    assert.equal(progress.completed(video), false)
    progress.capture(video, false)
    assert.equal(progress.position.seconds, 5.9)
  }
})
