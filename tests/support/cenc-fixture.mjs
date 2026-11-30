// Builds a minimal CENC (AES-128-CTR) MP4 in memory so the migrated decryption
// path can be checked byte for byte without network or upstream access.
import { createCipheriv } from 'node:crypto'

const u32 = value => {
  const bytes = Buffer.alloc(4)
  bytes.writeUInt32BE(value)
  return bytes
}

function box(type, ...parts) {
  const body = Buffer.concat(parts)
  const head = Buffer.alloc(8)
  head.writeUInt32BE(8 + body.length, 0)
  head.write(type, 4, 4, 'latin1')
  return Buffer.concat([head, body])
}

function fullBox(type, version, flags, ...parts) {
  return box(type, Buffer.from([version, (flags >> 16) & 0xff, (flags >> 8) & 0xff, flags & 0xff]), ...parts)
}

function visualSampleEntry(type, child) {
  const header = Buffer.alloc(78)
  header.writeUInt16BE(1, 6) // data_reference_index
  header.writeUInt16BE(720, 24)
  header.writeUInt16BE(1280, 26)
  header.writeUInt32BE(0x00480000, 28)
  header.writeUInt32BE(0x00480000, 32)
  header.writeUInt16BE(1, 40)
  header.writeUInt16BE(24, 74)
  header.writeUInt16BE(0xffff, 76)
  return box(type, header, child)
}

/** Fake length-prefixed "frames": each sample is a 4-byte length plus payload. */
export function frames(count, seed = 1, extraPayloadBytes = 0) {
  return Array.from({ length: count }, (_, index) => {
    const payload = Buffer.alloc(extraPayloadBytes + 64 + ((seed * 37 + index * 53) % 97))
    for (let at = 0; at < payload.length; at++) payload[at] = (seed * 31 + index * 17 + at * 7) & 0xff
    const frame = Buffer.concat([u32(payload.length), payload])
    return frame
  })
}

function encrypt(samples, key, base) {
  return samples.map((sample, index) => {
    const iv = Buffer.alloc(16)
    iv.writeBigUInt64BE((BigInt(base) + BigInt(index)) & 0xffffffffffffffffn, 0)
    return createCipheriv('aes-128-ctr', key, iv).update(sample)
  })
}

/**
 * @returns {{ file: Buffer, plain: Buffer, moovStart: number, mdatStart: number, samples: Buffer[] }}
 * `file` is the encrypted object, `plain` is the expected decrypted object with
 * the same layout (moov untouched).
 */
export function buildCencMp4({ count = 4, key = Buffer.from('287216bfa89e662a0f748120c305e199', 'hex'), base = 0x93bc1df253ba1bf7n, encrypted = true, nestedSenc = false, extraPayloadBytes = 0 } = {}) {
  const samples = frames(count, 1, extraPayloadBytes)
  const cipher = encrypted ? encrypt(samples, key, base) : samples
  const ftyp = box('ftyp', Buffer.from('isom'), u32(512), Buffer.from('isomiso2avc1mp41'))

  const build = stcoValue => {
    const senc = encrypted ? fullBox('senc', 0, 0, u32(count), ...samples.map((_, index) => {
      const iv = Buffer.alloc(8)
      iv.writeBigUInt64BE((BigInt(base) + BigInt(index)) & 0xffffffffffffffffn, 0)
      return iv
    })) : Buffer.alloc(0)
    const stbl = box('stbl',
      fullBox('stsd', 0, 0, u32(1), visualSampleEntry(encrypted ? 'encv' : 'avc1', Buffer.concat([
        box('avcC', Buffer.from([1, 0x64, 0, 0x1f, 0xff, 0xe1, 0, 4, 0x67, 0x64, 0, 0x1f])),
        ...(encrypted ? [box('sinf', box('frma', Buffer.from('avc1')), fullBox('schm', 0, 0, Buffer.from('cenc'), u32(0x00010000)))] : []),
      ]))),
      fullBox('stsz', 0, 0, u32(0), u32(count), ...samples.map(sample => u32(sample.length))),
      fullBox('stsc', 0, 0, u32(1), u32(1), u32(count), u32(1)),
      fullBox('stco', 0, 0, u32(1), u32(stcoValue)),
      ...(nestedSenc ? [senc] : []),
    )
    const mdia = box('mdia',
      fullBox('hdlr', 0, 0, u32(0), Buffer.from('vide'), Buffer.alloc(12), Buffer.from('video\0')),
      box('minf', stbl))
    return box('moov', box('trak', mdia, ...(nestedSenc ? [] : [senc])))
  }

  const probe = build(0)
  const mdatStart = ftyp.length + probe.length
  const moov = build(mdatStart + 8)
  const mdat = box('mdat', ...cipher)
  return {
    file: Buffer.concat([ftyp, moov, mdat]),
    plain: Buffer.concat([ftyp, moov, box('mdat', ...samples)]),
    moovStart: ftyp.length,
    mdatStart,
    samples,
  }
}

/** CDN stand-in that honours single byte ranges, like the 红果 media hosts. */
export function rangeFetch(file, calls = []) {
  return async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method ?? 'GET', range: options.headers?.range })
    if (options.method === 'HEAD') {
      return new Response(null, { status: 200, headers: { 'content-length': String(file.length) } })
    }
    const header = options.headers?.range
    if (!header) return new Response(file, { status: 200, headers: { 'content-length': String(file.length) } })
    const match = /^bytes=(\d+)-(\d+)$/.exec(header)
    if (!match) return new Response(null, { status: 416 })
    const start = Number(match[1])
    const end = Math.min(Number(match[2]), file.length - 1)
    if (start > end) return new Response(null, { status: 416 })
    return new Response(file.subarray(start, end + 1), {
      status: 206,
      headers: { 'content-range': `bytes ${start}-${end}/${file.length}` },
    })
  }
}
