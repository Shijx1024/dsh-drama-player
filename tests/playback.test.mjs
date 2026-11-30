import test from 'node:test'
import assert from 'node:assert/strict'
import { attachMedia, localSource, seekAt } from '../src/media.js'
import { turnCompletionProjection } from '../src/turn-completion.js'

const playlist = { kind: 'hls', url: 'https://media.example.test/playlist.m3u8' }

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

test('seek positions clamp to the track and skip live or unloaded timelines', () => {
  const rect = { left: 10, width: 100 }
  assert.equal(seekAt(0, rect, 180), 0)
  assert.equal(seekAt(60, rect, 180), 90)
  assert.equal(seekAt(130, rect, 180), 180)
  assert.equal(seekAt(60, rect, Infinity), null)
  assert.equal(seekAt(60, rect, NaN), null)
})
