// Ported from hongguo-desktop-mac/backend/server.py `_ensure_decrypted` plus
// frida/offline_decrypt.py (revision 21fd193). The reference downloads the whole
// CDN object, decrypts it and serves the cached file; this reader decrypts only
// the requested byte range, so the sidebar player starts without waiting for a
// full episode download.
import { createDecipheriv } from 'node:crypto'
import { HongguoError } from './api.js'
import { decryptSample, isEncryptedMovie, looksLikeSample, readMovieBox } from './mp4.js'
import { spadeContentKey } from './spade.js'

const maxChunkBytes = 3 * 1024 * 1024
const maxMoovBytes = 12 * 1024 * 1024
const openCacheLimit = 4

export function parseRange(header, size) {
  if (!header) return { start: 0, end: Math.min(size, maxChunkBytes), partial: size > maxChunkBytes }
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match) return null
  const [, rawStart, rawEnd] = match
  let start
  let end
  if (rawStart === '') {
    const suffix = Number(rawEnd)
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return null
    start = Math.max(0, size - suffix)
    end = size
  } else {
    start = Number(rawStart)
    end = rawEnd === '' ? size : Number(rawEnd) + 1
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return null
    if (start >= size) return { unsatisfiable: true }
    if (end <= start) return null
  }
  if (start >= size) return { unsatisfiable: true }
  end = Math.min(end, size)
  const clamped = Math.min(end, start + maxChunkBytes)
  return { start, end: clamped, partial: start > 0 || clamped < size }
}

async function readRange(address, start, end, fetchImpl, signal) {
  const response = await fetchImpl(address, {
    headers: { range: 'bytes=' + start + '-' + (end - 1) },
    redirect: 'error',
    signal,
  })
  if (response.status === 416) throw new HongguoError('hongguoNoStream')
  if (!response.ok) throw new HongguoError('hongguoGateway')
  const bytes = Buffer.from(await response.arrayBuffer())
  if (response.status !== 200) return bytes
  // The CDN ignored the range: only a request that starts at zero can be served.
  if (start !== 0) throw new HongguoError('hongguoNoStream')
  return bytes.subarray(0, Math.min(bytes.length, end - start))
}

function firstBox(buffer, offset, size) {
  if (buffer.length < 8) return null
  let length = buffer.readUInt32BE(0)
  const type = buffer.toString('latin1', 4, 8)
  let header = 8
  if (length === 1) {
    if (buffer.length < 16) return null
    length = Number(buffer.readBigUInt64BE(8))
    header = 16
  } else if (length === 0) {
    length = size - offset
  }
  if (length < header) return null
  return { type, start: offset, body: offset + header, end: offset + length }
}

function strongTag(response) {
  const tag = response.headers.get('etag')
  return tag?.startsWith('"') && tag.endsWith('"') ? tag : null
}

async function sourceInfo(address, fetchImpl, signal) {
  try {
    const head = await fetchImpl(address, { method: 'HEAD', redirect: 'error', signal })
    const length = Number(head.headers.get('content-length'))
    if (head.ok && Number.isSafeInteger(length) && length > 0) return { size: length, tag: strongTag(head) }
  } catch {
    signal?.throwIfAborted()
    // HEAD is optional; the ranged probe below is authoritative.
  }
  const probe = await fetchImpl(address, { headers: { range: 'bytes=0-0' }, redirect: 'error', signal })
  await probe.body?.cancel()
  if (!probe.ok) throw new HongguoError('hongguoNoStream')
  const total = Number(/^bytes \d+-\d+\/(\d+)$/.exec(probe.headers.get('content-range') ?? '')?.[1])
  if (Number.isSafeInteger(total) && total > 0) return { size: total, tag: strongTag(probe) }
  const length = Number(probe.headers.get('content-length'))
  if (probe.status === 200 && Number.isSafeInteger(length) && length > 0) return { size: length, tag: strongTag(probe) }
  throw new HongguoError('hongguoNoStream')
}

/** Walk top-level boxes by ranged reads until `moov` is found. */
async function locateMoov(address, size, fetchImpl) {
  let offset = 0
  let afterMedia = false
  let window = Buffer.alloc(0)
  let windowStart = 0
  for (let guard = 0; guard < 32; guard++) {
    if (offset + 8 > size) throw new HongguoError('hongguoNoStream')
    if (offset + Math.min(16, size - offset) > windowStart + window.length) {
      window = await readRange(address, offset, Math.min(offset + 4096, size), fetchImpl)
      windowStart = offset
    }
    const rest = window.subarray(offset - windowStart)
    const box = firstBox(rest, offset, size)
    if (!box || box.end <= offset) throw new HongguoError('hongguoNoStream')
    if (box.type === 'moov') {
      if (box.end - box.start > maxMoovBytes) throw new HongguoError('hongguoNoStream')
      if (afterMedia) throw new HongguoError('hongguoNotFastStart')
      const length = box.end - box.start
      const bytes = length <= rest.length ? Buffer.from(rest.subarray(0, length))
        : await readRange(address, box.start, box.end, fetchImpl)
      return { start: box.start, bytes }
    }
    if (box.type === 'mdat') afterMedia = true
    offset = box.end
  }
  throw new HongguoError('hongguoNoStream')
}

/**
 * Reader for one track: resolves the byte layout once, then answers arbitrary
 * output ranges with decrypted bytes. The output keeps the source layout, so a
 * browser range maps onto the CDN object unchanged.
 */
export function createMediaReader({
  fetchImpl = fetch,
  decipher = (key, iv) => createDecipheriv('aes-128-ctr', key, iv),
} = {}) {
  const opened = new Map()
  const opening = new Map()

  async function inspect(track, address) {
    const { size, tag } = await sourceInfo(address, fetchImpl)
    const moov = await locateMoov(address, size, fetchImpl)
    const media = { size, tag, address, moovStart: moov.start, moov: moov.bytes, encrypted: false, key: null, tracks: [] }
    if (isEncryptedMovie(moov.bytes, { start: 0, end: moov.bytes.length })) {
      const key = spadeContentKey(track.spade)
      if (!key || !/^[0-9a-f]{32}$/i.test(key)) throw new HongguoError('hongguoDecryptFailed')
      media.encrypted = true
      media.key = Buffer.from(key, 'hex')
      media.tracks = readMovieBox(moov.bytes).tracks.filter(item => item.baseIv)
      const video = media.tracks.find(item => item.handler === 'vide')
      if (!video) throw new HongguoError('hongguoDecryptFailed')
      // A wrong content key yields garbage; verify before serving any byte.
      const probe = decryptSample(media.key, video.baseIv, 0,
        await readRange(address, video.offsets[0], video.offsets[0] + video.sizes[0], fetchImpl), decipher)
      if (!looksLikeSample(probe)) throw new HongguoError('hongguoDecryptFailed')
    }
    return media
  }

  async function inspectWithBackup(track) {
    try { return await inspect(track, track.url) }
    catch (error) {
      if (!track.backup || track.backup === track.url) throw error
      return inspect(track, track.backup)
    }
  }

  function open(track) {
    const key = JSON.stringify([track.url, track.backup, track.spade])
    if (opened.has(key)) return Promise.resolve(opened.get(key))
    if (opening.has(key)) return opening.get(key)
    const pending = inspectWithBackup(track).then(media => {
      if (opened.size >= openCacheLimit) opened.delete(opened.keys().next().value)
      opened.set(key, media)
      return media
    }).finally(() => opening.delete(key))
    opening.set(key, pending)
    return pending
  }

  async function fillTrack(address, media, track, output, start, end, signal) {
    for (let index = 0; index < track.sizes.length; index++) {
      const offset = track.offsets[index]
      const size = track.sizes[index]
      const low = Math.max(offset, start)
      const high = Math.min(offset + size, end)
      if (low >= high) continue
      const inside = offset >= start && offset + size <= end
      const cipher = inside
        ? output.subarray(offset - start, offset - start + size)
        : await readRange(address, offset, offset + size, fetchImpl, signal)
      const plain = decryptSample(media.key, track.baseIv, index, cipher, decipher)
      plain.copy(output, low - start, low - offset, high - offset)
    }
  }

  async function slice(address, media, range, signal) {
    const raw = await readRange(address, range.start, range.end, fetchImpl, signal)
    if (!media.encrypted) return raw
    const output = Buffer.from(raw)
    const moovFrom = Math.max(range.start, media.moovStart)
    const moovTo = Math.min(range.start + output.length, media.moovStart + media.moov.length)
    if (moovFrom < moovTo) media.moov.copy(output, moovFrom - range.start, moovFrom - media.moovStart, moovTo - media.moovStart)
    for (const track of media.tracks) await fillTrack(address, media, track, output, range.start, range.start + output.length, signal)
    return output
  }

  return {
    open,
    async read(track, range, signal) {
      const media = await open(track)
      signal?.throwIfAborted()
      const address = media.address
      try {
        return { media, bytes: await slice(address, media, range, signal) }
      } catch (error) {
        signal?.throwIfAborted()
        if (address === track.backup || !track.backup || !media.tag) throw error
        // The browser may already have bytes from the primary object.
        const backup = await sourceInfo(track.backup, fetchImpl, signal)
        if (backup.size !== media.size || backup.tag !== media.tag) throw error
        const bytes = await slice(track.backup, media, range, signal)
        media.address = track.backup
        return { media, bytes }
      }
    },
  }
}
