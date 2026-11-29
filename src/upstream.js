// Guest transport adapted from HGhub's edge_crypto.rs and api.rs (revision 1d6cc47).
import { webcrypto } from 'node:crypto'

const origin = 'https://huangguoai.com'
const { subtle } = webcrypto
const text = new TextEncoder()
const protocol = 'dx150-edge-v1'

class SourceError extends Error {
  constructor(code) {
    super(code)
    this.code = code
  }
}

async function send(scope, body, signal, options) {
  const response = await fetch(origin + '/api/' + scope + '/request', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...options },
    body: JSON.stringify(body),
    redirect: 'error',
    signal,
  })
  if (!response.ok) {
    throw new SourceError([401, 403].includes(response.status) ? 'sourceDenied' : 'sourceGateway')
  }
  return response.json()
}

function unwrap(payload) {
  if (payload?.status !== 1 || !payload.data) throw new SourceError('sourceDenied')
  return payload.data
}

async function guestRequest(scope, request, signal) {
  const curve = { name: 'ECDH', namedCurve: 'P-256' }
  const keys = await subtle.generateKey(curve, false, ['deriveBits'])
  const clientPub = Buffer.from(await subtle.exportKey('raw', keys.publicKey))
  const hello = await send(scope, { v: 1, type: 'hello', client_pub: clientPub.toString('base64url') }, signal)
  const { kid, sid, site, server_time: ts, expires_at: expires } = hello
  const keyId = /^[\w-]{1,64}$/
  const sessionId = /^[\w-]{16,128}$/
  if (hello.v !== 1 || hello.type !== 'hello' || !keyId.test(kid ?? '') || !sessionId.test(sid ?? '')
      || typeof site !== 'string' || !site || site.length > 256 || !Number.isSafeInteger(ts)
      || !Number.isSafeInteger(expires) || expires <= ts || expires - ts > 600
      || typeof hello.server_pub !== 'string' || typeof hello.salt !== 'string') {
    throw new SourceError('sourceChanged')
  }
  const salt = Buffer.from(hello.salt, 'base64url')
  if (salt.length !== 32) throw new SourceError('sourceChanged')
  const peer = await subtle.importKey('raw', Buffer.from(hello.server_pub, 'base64url'), curve, false, [])
  const bits = await subtle.deriveBits({ name: 'ECDH', public: peer }, keys.privateKey, 256)
  const secret = await subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey'])
  const info = [protocol, scope, site, kid, sid].join('\n')
  const seq = 1
  const nonce = Buffer.alloc(12)
  nonce.writeUInt32BE(seq, 8)

  async function cipher(direction, usage) {
    const key = await subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: text.encode(info + '\n' + direction) },
      secret, { name: 'AES-GCM', length: 256 }, false, [usage])
    return [{ name: 'AES-GCM', iv: nonce, additionalData: text.encode([info, direction, seq, ts].join('\n')) }, key]
  }

  const [req, res] = await Promise.all([cipher('req', 'encrypt'), cipher('res', 'decrypt')])
  const ciphertext = Buffer.from(await subtle.encrypt(...req, text.encode(JSON.stringify({ request }))))
  const result = await send(scope, { v: 1, type: 'call', kid, sid, seq, ts, ciphertext: ciphertext.toString('base64url') }, signal)
  if (result.v !== 1 || result.type !== 'result' || result.kid !== kid || result.sid !== sid
      || result.seq !== seq || result.ts !== ts || typeof result.ciphertext !== 'string') {
    throw new SourceError('sourceChanged')
  }
  const bytes = await subtle.decrypt(...res, Buffer.from(result.ciphertext, 'base64url'))
  const inner = JSON.parse(Buffer.from(bytes).toString('utf8'))
  if (inner.status === 401 || inner.status === 403) throw new SourceError('sourceDenied')
  if (!(inner.status >= 200 && inner.status < 300) || typeof inner.body !== 'string') {
    throw new SourceError('sourceGateway')
  }
  return unwrap(JSON.parse(Buffer.from(inner.body, 'base64').toString('utf8')))
}

function titleOf(item) {
  return typeof item.title === 'string' ? item.title.trim().slice(0, 160) : ''
}

function recognizedId(id) {
  return Number.isSafeInteger(id) && id > 0
}

function projectCatalog(data) {
  if (!Array.isArray(data.items)) throw new SourceError('sourceChanged')
  return data.items.slice(0, 12).flatMap(item => recognizedId(item?.id) && titleOf(item)
    ? [{ id: item.id, title: titleOf(item), episodeCount: item.episode_count }]
    : [])
}

function projectEpisodes(data) {
  if (!Array.isArray(data.episodes)) throw new SourceError('sourceChanged')
  return [...new Map(data.episodes.filter(item => recognizedId(item?.ep_num))
    .map(item => [item.ep_num, { number: item.ep_num, title: titleOf(item) }])).values()]
    .sort((a, b) => a.number - b.number)
}

function projectMedia(data) {
  for (const [value, preview] of [[data.streams?.main, false], [data.video_url, false], [data.streams?.preview, true]]) {
    if (typeof value !== 'string' || !value) continue
    const url = URL.canParse(value) ? new URL(value) : null
    if (url?.protocol === 'https:' && !url.username && !url.password) {
      return { url: url.href, kind: /\.m3u8$/i.test(url.pathname) ? 'hls' : 'video', preview }
    }
  }
  throw new SourceError('sourceNoStream')
}

export async function queryUpstream(input, signal) {
  const budget = AbortSignal.any([signal, AbortSignal.timeout(14000)])
  const { operation, id, episode } = input ?? {}
  switch (operation) {
    case 'catalog':
      return projectCatalog(unwrap(await send('public', {
        method: 'GET', path: '/api/videos?page=1&size=12', body: '', content_type: '',
      }, budget, { 'x-hg-public-json': '1' })))
    case 'episodes':
      if (!recognizedId(id)) throw new SourceError('sourceChanged')
      return projectEpisodes(await guestRequest('dynamic', {
        method: 'GET', path: '/api/videos/' + id, body: '', content_type: '',
      }, budget))
    case 'play':
      if (!recognizedId(id) || !recognizedId(episode)) throw new SourceError('sourceChanged')
      return projectMedia(await guestRequest('playback', {
        method: 'POST', path: '/api/videos/' + id + '/episodes/' + episode + '/playback',
        body: 'e30=', content_type: 'application/json',
      }, budget))
    default:
      throw new SourceError('sourceChanged')
  }
}

export function upstreamFailure(error) {
  if (error instanceof SourceError) return error.code
  if (error instanceof SyntaxError) return 'sourceChanged'
  const code = error?.cause?.code ?? error?.code
  if (error?.name === 'TimeoutError' || code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'ETIMEDOUT') return 'sourceTimeout'
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'sourceDns'
  return 'sourceUnavailable'
}
