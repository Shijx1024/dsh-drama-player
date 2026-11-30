// Ported from hongguo-desktop-mac/backend/frida/unwrap_spade.py (revision 21fd193).
// spade_a -> content key is a pure byte transform; no network, no device state.

const popcount = value => {
  let count = 0
  for (let rest = value & 0xffffffff; rest; rest >>>= 1) count += rest & 1
  return count
}

function signed8(value) {
  const byte = value & 0xff
  return byte >= 0x80 ? byte - 0x100 : byte
}

function equalsPrefix(bytes, prefix, length) {
  for (let index = 0; index < length; index++) {
    const left = index < bytes.length ? bytes[index] : 0
    const right = index < prefix.length ? prefix[index] : 0
    if (left !== right) return false
    if (left === 0) return true
  }
  return true
}

/**
 * Unwrap a ver1 spade payload into the 32 hex character content key.
 * `flag` is the player option 0x97 value observed as 0; non-zero reverses the
 * per-byte rotation. Returns null for ver2 payloads and malformed input.
 */
export function unwrapSpade(spade, flag = 0) {
  const length = spade.length
  if (length < 3) return null
  const typeBits = spade[0] ^ spade[1] ^ spade[2]
  const typeLength = typeBits - 0x30
  if (typeLength < 1) return null
  const workLength = length - typeBits + 0x2f
  if (workLength < 1 || 1 + workLength > length) return null
  const dest = spade.slice(1, 1 + workLength)

  const high = spade[length - typeLength - 2]
  const low = spade[length - typeLength - 1]
  const type = new Uint8Array(typeLength)
  for (let index = 0; index < typeLength; index++) {
    type[index] = low ^ high ^ spade[index + length - typeLength]
  }
  if (equalsPrefix(type, new TextEncoder().encode('app_v2'), typeLength)
      || equalsPrefix(type, new TextEncoder().encode('web_v2'), typeLength)) {
    return null
  }

  let previous = 0x55
  let current = 0xfa
  for (let index = 0; index < workLength; index++) {
    const byte = dest[index]
    const bits = popcount(index)
    let savedByte = byte
    let savedPrevious = previous
    if (index & 1) {
      savedByte = current
      savedPrevious = byte
      current = previous
    }
    const rotation = flag ? bits + 0x15 : signed8(-0x15 - bits)
    dest[index] = (rotation + (current ^ byte)) & 0xff
    previous = savedPrevious
    current = savedByte
  }

  const head = dest[0]
  let keyLength
  if (head >= 0x30 && head <= 0x39) keyLength = head - 0x30
  else if (head >= 0x61 && head <= 0x7a) keyLength = head - 0x57
  else return null
  const end = workLength - keyLength
  if (end < 2) return null
  return Buffer.from(dest.subarray(1, end)).toString('latin1')
}

/** content key from the base64 `encrypt_info.spade_a` field. */
export function spadeContentKey(spadeBase64, flag = 0) {
  if (typeof spadeBase64 !== 'string' || !spadeBase64) return null
  let bytes
  try {
    bytes = Buffer.from(spadeBase64, 'base64')
  } catch {
    return null
  }
  return unwrapSpade(bytes, flag)
}
