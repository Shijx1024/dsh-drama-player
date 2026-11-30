// Ported from hongguo-desktop-mac/backend/frida/{decutil.py,oracle.py} (revision 21fd193).
// Reads the CENC bits of a `moov` box and rewrites the encryption signalling in
// place, so decrypted media keeps the exact byte layout of the CDN object and
// HTTP range requests map 1:1 to the source file.

const textDecoder = new TextDecoder()

function toType(buffer, offset) {
  return String.fromCharCode(buffer[offset], buffer[offset + 1], buffer[offset + 2], buffer[offset + 3])
}

/** Iterate sibling boxes in [start, end) without descending. */
export function* boxes(buffer, start = 0, end = buffer.length) {
  let offset = start
  while (offset + 8 <= end) {
    let size = buffer.readUInt32BE(offset)
    const type = toType(buffer, offset + 4)
    let header = 8
    if (size === 1) {
      if (offset + 16 > end) return
      size = Number(buffer.readBigUInt64BE(offset + 8))
      header = 16
    } else if (size === 0) {
      size = end - offset
    }
    if (size < header || offset + size > end) return
    yield { type, start: offset, body: offset + header, end: offset + size, header }
    offset += size
  }
}

/** Descend a box path, returning the payload bounds of the last element. */
export function findBox(buffer, path, start = 0, end = buffer.length) {
  let low = start
  let high = end
  let found
  for (const type of path) {
    found = undefined
    for (const box of boxes(buffer, low, high)) {
      if (box.type === type) { found = box; break }
    }
    if (!found) return undefined
    low = found.body
    high = found.end
  }
  return { start: low, end: high }
}

function handlerOf(buffer, trak) {
  const mdia = findBox(buffer, ['mdia'], trak.body, trak.end)
  if (!mdia) return null
  const hdlr = [...boxes(buffer, mdia.start, mdia.end)].find(box => box.type === 'hdlr')
  if (!hdlr) return null
  // FullBox payload: version/flags(4), pre_defined(4), handler_type(4).
  return toType(buffer, hdlr.body + 8)
}

function sampleSizes(buffer, stbl) {
  const stsz = findBox(buffer, ['stsz'], stbl.start, stbl.end)
  if (!stsz) return []
  const constant = buffer.readUInt32BE(stsz.start + 4)
  const count = buffer.readUInt32BE(stsz.start + 8)
  if (constant) return Array.from({ length: count }, () => constant)
  const sizes = []
  for (let index = 0; index < count; index++) sizes.push(buffer.readUInt32BE(stsz.start + 12 + 4 * index))
  return sizes
}

function chunkOffsets(buffer, stbl) {
  const stco = findBox(buffer, ['stco'], stbl.start, stbl.end)
  if (stco) {
    const count = buffer.readUInt32BE(stco.start + 4)
    return Array.from({ length: count }, (_, index) => buffer.readUInt32BE(stco.start + 8 + 4 * index))
  }
  const co64 = findBox(buffer, ['co64'], stbl.start, stbl.end)
  if (!co64) return []
  const count = buffer.readUInt32BE(co64.start + 4)
  return Array.from({ length: count }, (_, index) => Number(buffer.readBigUInt64BE(co64.start + 8 + 8 * index)))
}

/** stsz + stco/co64 + stsc -> absolute file offset of every sample. */
function sampleOffsets(buffer, stbl, sizes) {
  const stsc = findBox(buffer, ['stsc'], stbl.start, stbl.end)
  const chunks = chunkOffsets(buffer, stbl)
  if (!stsc || !chunks.length) return []
  const runs = []
  const count = buffer.readUInt32BE(stsc.start + 4)
  for (let index = 0; index < count; index++) {
    const base = stsc.start + 8 + 12 * index
    runs.push({
      first: buffer.readUInt32BE(base),
      perChunk: buffer.readUInt32BE(base + 4),
    })
  }
  const offsets = []
  let sample = 0
  for (let chunk = 0; chunk < chunks.length && sample < sizes.length; chunk++) {
    const run = runs.reduce((current, item) => (item.first <= chunk + 1 ? item : current), undefined)
    const perChunk = run?.perChunk ?? 0
    let offset = chunks[chunk]
    for (let index = 0; index < perChunk && sample < sizes.length; index++) {
      offsets.push(offset)
      offset += sizes[sample]
      sample += 1
    }
  }
  return offsets
}

function sencBaseIv(buffer, trak, stbl) {
  const senc = findBox(buffer, ['senc'], stbl.start, stbl.end) ?? findBox(buffer, ['senc'], trak.body, trak.end)
  // FullBox version/flags(4) + sample_count(4) + first sample IV(8).
  return senc && senc.start + 16 <= senc.end ? Buffer.from(buffer.subarray(senc.start + 8, senc.start + 16)) : null
}

function codecOf(buffer, stsdEntry, type) {
  if (type === 'enca') return 'mp4a'
  for (const box of boxes(buffer, stsdEntry.body + 78, stsdEntry.end)) {
    if (box.type === 'avcC') return 'avc1'
    if (box.type === 'hvcC') return 'hvc1'
    if (box.type === 'av1C') return 'av01'
    if (box.type === 'vvcC') return 'vvc1'
  }
  return type === 'encv' ? 'avc1' : type
}

const containers = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'dinf'])

/** Yield every box under [start, end), descending into container boxes only. */
function* deepBoxes(buffer, start, end) {
  for (const box of boxes(buffer, start, end)) {
    yield box
    if (containers.has(box.type)) yield* deepBoxes(buffer, box.body, box.end)
  }
}

/**
 * Parse a `moov` payload and neutralize CENC signalling in place.
 * Returns per-track sample maps plus the codec each encrypted sample entry was
 * rewritten to. Callers must keep the mutated buffer to serve `moov` bytes.
 */
export function readMovieBox(buffer) {
  const moov = findBox(buffer, ['moov'])
  if (!moov) throw new Error('moovMissing')
  const tracks = []
  const renames = []
  for (const trak of boxes(buffer, moov.start, moov.end)) {
    if (trak.type !== 'trak') continue
    const handler = handlerOf(buffer, trak)
    if (handler !== 'vide' && handler !== 'soun') continue
    const stbl = findBox(buffer, ['mdia', 'minf', 'stbl'], trak.body, trak.end)
    if (!stbl) continue
    const sizes = sampleSizes(buffer, stbl)
    const offsets = sampleOffsets(buffer, stbl, sizes)
    tracks.push({
      handler,
      codec: null,
      baseIv: sencBaseIv(buffer, trak, stbl),
      sizes,
      offsets,
    })
  }
  for (const box of deepBoxes(buffer, moov.start, moov.end)) {
    if (['senc', 'saiz', 'saio'].includes(box.type)) renames.push(box.start + 4)
  }
  const codecs = []
  for (const trak of boxes(buffer, moov.start, moov.end)) {
    if (trak.type !== 'trak') continue
    const handler = handlerOf(buffer, trak)
    if (handler !== 'vide' && handler !== 'soun') continue
    const stbl = findBox(buffer, ['mdia', 'minf', 'stbl'], trak.body, trak.end)
    if (!stbl) continue
    const stsd = findBox(buffer, ['stsd'], stbl.start, stbl.end)
    if (!stsd) continue
    // stsd: version/flags(4) + entry_count(4) then the sample entries.
    let entryCount = buffer.readUInt32BE(stsd.start + 4)
    for (const entry of boxes(buffer, stsd.start + 8, stsd.end)) {
      if (entryCount-- <= 0) break
      if (entry.type !== 'encv' && entry.type !== 'enca') continue
      const codec = codecOf(buffer, entry, entry.type)
      codecs.push(codec)
      renames.push({ offset: entry.start + 4, codec })
      const entryHeader = entry.type === 'encv' ? 78 : 28
      for (const child of boxes(buffer, entry.body + entryHeader, entry.end)) {
        if (child.type === 'sinf') renames.push(child.start + 4)
      }
    }
  }
  for (const rename of renames) {
    if (typeof rename === 'object') buffer.write(rename.codec, rename.offset, 4, 'latin1')
    else buffer.write('free', rename, 4, 'latin1')
  }
  const video = tracks.find(track => track.handler === 'vide')
  if (video) video.codec = codecs[0] ?? null
  return { tracks, codecs }
}

/** True when the media uses MP4 encrypted sample entries (`encv`/`enca`). */
export function isEncryptedMovie(buffer, moovRange) {
  const moov = findBox(buffer, ['moov'], moovRange.start, moovRange.end)
  if (!moov) return false
  for (const box of boxes(buffer, moov.start, moov.end)) {
    if (box.type === 'trak') {
      const stbl = findBox(buffer, ['mdia', 'minf', 'stbl'], box.body, box.end)
      if (!stbl) continue
      const stsd = findBox(buffer, ['stsd'], stbl.start, stbl.end)
      if (!stsd) continue
      for (const entry of boxes(buffer, stsd.start + 8, stsd.end)) {
        if (entry.type === 'encv' || entry.type === 'enca') return true
      }
    }
  }
  return false
}

/** AES-128-CTR decrypt one sample: IV high 64 bits = base + index, low 64 zero. */
export function decryptSample(key, baseIv, index, ciphertext, decipher) {
  const iv = Buffer.alloc(16)
  const counter = (BigInt('0x' + baseIv.toString('hex')) + BigInt(index)) & 0xffffffffffffffffn
  iv.writeBigUInt64BE(counter, 0)
  const engine = decipher(key, iv)
  return engine.update(ciphertext)
}

/**
 * Cheap self-check that a decrypted video sample is a plausible NAL payload:
 * either a 4-byte length-prefixed chain that consumes the sample exactly, or an
 * Annex B start code. Mirrors oracle.py `_nal_ok` + `verify_key_iv` intent.
 */
export function looksLikeSample(plain) {
  if (plain.length >= 3 && plain[0] === 0 && plain[1] === 0 && (plain[2] === 1 || (plain.length >= 4 && plain[2] === 0 && plain[3] === 1))) {
    return true
  }
  let at = 0
  while (at + 4 <= plain.length) {
    const length = plain.readUInt32BE(at)
    if (length === 0 || at + 4 + length > plain.length) return false
    at += 4 + length
  }
  return at === plain.length
}
