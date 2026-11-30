import assert from 'node:assert/strict'
import test from 'node:test'
import { createMediaReader, parseRange } from '../src/hongguo/media.js'
import { readMovieBox } from '../src/hongguo/mp4.js'
import { unwrapSpade } from '../src/hongguo/spade.js'
import { buildCencMp4, rangeFetch } from './support/cenc-fixture.mjs'

// Truth pairs captured from libttmplayer at runtime; see
// ref/hongguo-desktop-mac/backend/frida/unwrap_spade.py `_TRUTH`.
const vectors = [
  ['93bc1df253ba1bf7618b19c448b806f64d810afc45b715fe5eb925f26cbf12f541ba098282', '287216bfa89e662a0f748120c305e199'],
  ['a1bc2ff164b91df04dbf00f17dba00f47cbb35c27b922aec67a628eb52972fdc7ea036a7a7', 'd742b28967e4e6c92b699f4375add27f'],
  ['9cbc12fb588721cd69b739f977b70be7429c08e074990ec847843dcc738638cf76b33ebcbc', '113fb30d9767d80e3edbb905b052204f'],
  ['a3bc2df760ba2bc27b8b34c04a8907f557be19f249be35c748ba03f64fbc1ff161ba29a2a2', 'b5674a8384f25d757585dadf343274d5'],
  ['9cbc12f45aba11f76fb814f444bd15f459b225cb5e8c15dd459a0fd170ac0ad358aa108b8b', '121846f9d5829130ebc0397023feaf8c'],
]

test('spade payloads unwrap to the runtime content keys', () => {
  for (const [spade, expected] of vectors) {
    assert.equal(unwrapSpade(Buffer.from(spade, 'hex')), expected)
  }
  assert.equal(unwrapSpade(Buffer.from('00', 'hex')), null)
  assert.equal(unwrapSpade(Buffer.alloc(40)), null)
})

test('ver2 payloads are rejected instead of producing a wrong key', () => {
  const payload = Buffer.from('616e792d6170705f76324e414d45', 'hex')
  assert.equal(unwrapSpade(payload), null)
})

test('moov parsing rewrites CENC sample entries and finds every sample', () => {
  const fixture = buildCencMp4({ count: 3 })
  const moov = fixture.file.subarray(fixture.moovStart, fixture.mdatStart)
  const { tracks, codecs } = readMovieBox(Buffer.from(moov))
  assert.deepEqual(codecs, ['avc1'])
  assert.equal(tracks.length, 1)
  assert.equal(tracks[0].handler, 'vide')
  assert.equal(tracks[0].sizes.length, 3)
  assert.equal(tracks[0].offsets[0], fixture.mdatStart + 8)
  assert.equal(tracks[0].baseIv.toString('hex'), '93bc1df253ba1bf7')
  assert.equal(moov.includes('encv'), true)
})

test('a byte range is decrypted sample by sample and keeps the file layout', async () => {
  const fixture = buildCencMp4({ count: 4, nestedSenc: true })
  const track = {
    url: 'https://cdn.example.test/a.mp4',
    spade: Buffer.from(vectors[0][0], 'hex').toString('base64'),
    size: fixture.file.length,
  }
  const reader = createMediaReader({ fetchImpl: rangeFetch(fixture.file) })
  const media = await reader.open(track)
  assert.equal(media.size, fixture.file.length)
  assert.equal(media.encrypted, true)

  const whole = await reader.read(track, { start: 0, end: fixture.file.length })
  assert.equal(whole.bytes.length, fixture.file.length)
  // moov is patched in place: CENC boxes become free boxes, encv becomes avc1.
  assert.equal(whole.bytes.includes('encv'), false)
  assert.equal(whole.bytes.includes('avc1'), true)
  assert.equal(whole.bytes.includes('senc'), false)
  // Every media sample now matches the plaintext frames.
  const plainBytes = whole.bytes.subarray(fixture.mdatStart + 8)
  assert.deepEqual(Buffer.from(plainBytes), Buffer.concat(fixture.samples))
})

test('a range that starts mid-sample decrypts from the sample boundary', async () => {
  const fixture = buildCencMp4({ count: 3 })
  const track = {
    url: 'https://cdn.example.test/b.mp4',
    spade: Buffer.from(vectors[0][0], 'hex').toString('base64'),
  }
  const reader = createMediaReader({ fetchImpl: rangeFetch(fixture.file) })
  const start = fixture.mdatStart + 8 + 10
  const end = start + 60
  const { bytes } = await reader.read(track, { start, end })
  const expected = Buffer.concat(fixture.samples).subarray(10, 70)
  assert.deepEqual(bytes, expected)
})

test('a range starting inside moov returns the same clear metadata as a full read', async () => {
  const fixture = buildCencMp4({ nestedSenc: true })
  const track = { url: 'https://cdn.example.test/moov.mp4', spade: Buffer.from(vectors[0][0], 'hex').toString('base64') }
  const reader = createMediaReader({ fetchImpl: rangeFetch(fixture.file) })
  const start = fixture.file.indexOf('encv')
  const { bytes } = await reader.read(track, { start, end: start + 4 })
  assert.equal(bytes.toString('ascii'), 'avc1')
})

test('concurrent opens share the initial metadata window and validation', async () => {
  const fixture = buildCencMp4({ nestedSenc: true })
  const track = { url: 'https://cdn.example.test/shared.mp4', spade: Buffer.from(vectors[0][0], 'hex').toString('base64') }
  const calls = []
  const reader = createMediaReader({ fetchImpl: rangeFetch(fixture.file, calls) })
  await Promise.all([reader.open(track), reader.open(track)])
  assert.equal(calls.length, 3)
})

test('a failed range can switch to a byte-identical backup, identified by strong tag and size', async () => {
  const fixture = buildCencMp4({ nestedSenc: true })
  const track = { url: 'https://cdn.example.test/main.mp4', backup: 'https://cdn.example.test/spare.mp4',
    spade: Buffer.from(vectors[0][0], 'hex').toString('base64') }
  const serve = rangeFetch(fixture.file)
  for (const identical of [true, false]) {
    let primaryDown = false
    const reader = createMediaReader({ async fetchImpl(url, options) {
      if (url === track.url && primaryDown) return new Response(null, { status: 503 })
      const response = await serve(url, options)
      if (options.method === 'HEAD') response.headers.set('etag', url === track.url || identical ? '"same-track"' : '"different-track"')
      return response
    } })
    const before = await reader.read(track, { start: 0, end: fixture.file.length })
    primaryDown = true
    const range = { start: 0, end: fixture.file.length }
    if (identical) assert.deepEqual((await reader.read(track, range)).bytes, before.bytes)
    else await assert.rejects(reader.read(track, range), { code: 'hongguoGateway' })
  }
})

test('an unencrypted object is passed through untouched', async () => {
  const fixture = buildCencMp4({ count: 2, encrypted: false })
  const track = { url: 'https://cdn.example.test/c.mp4', spade: '' }
  const reader = createMediaReader({ fetchImpl: rangeFetch(fixture.file) })
  const { bytes, media } = await reader.read(track, { start: 0, end: 64 })
  assert.equal(media.encrypted, false)
  assert.deepEqual(bytes, fixture.file.subarray(0, 64))
})

test('a wrong spade payload fails instead of serving garbage', async () => {
  const fixture = buildCencMp4({ count: 2 })
  const track = { url: 'https://cdn.example.test/d.mp4', spade: Buffer.alloc(39).toString('base64') }
  const reader = createMediaReader({ fetchImpl: rangeFetch(fixture.file) })
  await assert.rejects(reader.open(track), { message: 'hongguoDecryptFailed' })
})

test('range parsing preserves requested spans and rejects malformed headers', () => {
  assert.deepEqual(parseRange(null, 10), { start: 0, end: 10 })
  assert.deepEqual(parseRange('bytes=0-', 10), { start: 0, end: 10 })
  assert.deepEqual(parseRange('bytes=4-99', 10), { start: 4, end: 10 })
  assert.deepEqual(parseRange('bytes=-3', 10), { start: 7, end: 10 })
  assert.deepEqual(parseRange('bytes=0-', 9 * 1024 * 1024), { start: 0, end: 9 * 1024 * 1024 })
  assert.deepEqual(parseRange('bytes=10-', 10), { unsatisfiable: true })
  assert.equal(parseRange('items=0-1', 10), null)
  assert.equal(parseRange('bytes=9-4', 10), null)
})
