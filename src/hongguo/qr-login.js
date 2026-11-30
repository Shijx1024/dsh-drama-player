import { randomUUID } from 'node:crypto'
import { HongguoError } from './api.js'

const origin = 'https://hongguoduanju.com'
const hosts = new Set(['hongguoduanju.com', 'www.hongguoduanju.com', 'security.snssdk.com'])
const params = {
  aid: '513755', next: origin + '/', language: 'zh', is_from_ttaccountsdk: '1',
  passport_jssdk_version: '2.4.13', passport_jssdk_type: 'normal', account_sdk_source: 'web',
}
const headers = {
  accept: 'application/json', origin, referer: origin + '/',
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
}
const authCookies = new Set(['sessionid', 'sessionid_ss', 'sid_tt', 'sid_guard', 'sid_ucp_v1', 'ssid_ucp_v1', 'tt_sessionid'])
const sessionCookies = new Set([...authCookies, 'uid_tt', 'uid_tt_ss', 'passport_csrf_token',
  'passport_csrf_token_default', 'passport_auth_status', 'passport_auth_status_ss'])
const pollAfterMs = 1500
const maxImageBytes = 512 * 1024
const redirectStatuses = new Set([301, 302, 303, 307, 308])
const text = (value, max = 8192) => typeof value === 'string' && value.length > 0 && value.length <= max && !/[\x00-\x1f\x7f]/.test(value)
const invalid = () => new HongguoError('hongguoQrInvalid')

function imageUrl(value) {
  if (typeof value !== 'string' || value.length > maxImageBytes * 2) throw invalid()
  const encoded = value.replace(/^data:image\/(?:png|jpeg);base64,/i, '')
  const bytes = Buffer.from(encoded, 'base64')
  if (bytes.length > maxImageBytes || bytes.toString('base64') !== encoded) throw invalid()
  const format = bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' ? 'png'
    : bytes.subarray(0, 3).toString('hex') === 'ffd8ff' ? 'jpeg' : ''
  if (!format) throw invalid()
  return `data:image/${format};base64,${encoded}`
}

function authUrl(value, base) {
  if (!text(value, 16384) || !URL.canParse(value, base)) throw invalid()
  const url = new URL(value, base)
  if (url.protocol !== 'https:' || !hosts.has(url.hostname) || url.port || url.username || url.password
      || (url.pathname !== '/' && !url.pathname.startsWith('/passport/'))) throw invalid()
  return url
}

function rememberCookies(jar, response, url) {
  for (const line of response.headers.getSetCookie()) {
    const [pair, ...attributes] = line.split(';')
    const separator = pair.indexOf('=')
    if (separator < 1) continue
    const name = pair.slice(0, separator).trim()
    const value = pair.slice(separator + 1).trim()
    if (!/^[!#$%&'*+.^_`|~\w-]+$/.test(name) || !/^[\x21-\x7e]*$/.test(value)) continue
    const options = new Map(attributes.map(attribute => {
      const [key, ...rest] = attribute.trim().split('=')
      return [key.toLowerCase(), rest.join('=')]
    }))
    const explicitDomain = options.has('domain')
    const domain = explicitDomain ? options.get('domain').toLowerCase().replace(/^\./, '') : url.hostname
    if (!hosts.has(domain) || (url.hostname !== domain && !url.hostname.endsWith('.' + domain))) continue
    const path = options.get('path')?.startsWith('/') ? options.get('path')
      : url.pathname.slice(0, url.pathname.lastIndexOf('/')) || '/'
    const age = options.get('max-age')
    const expires = /^-?\d+$/.test(age ?? '') ? Date.now() + Number(age) * 1000 : Date.parse(options.get('expires'))
    const key = JSON.stringify([domain, path, name])
    if (!value || expires <= Date.now()) jar.delete(key)
    else jar.set(key, { domain, path, name, value, expires, explicitDomain })
  }
}

function liveCookies(jar) {
  return [...jar.values()].filter(cookie => !(cookie.expires <= Date.now()))
}

async function responseData(response) {
  if (response.status !== 200) {
    await response.body?.cancel()
    throw new HongguoError('hongguoQrNetwork')
  }
  if (!response.body) throw invalid()
  const chunks = []
  let length = 0
  for await (const chunk of response.body) {
    length += chunk.byteLength
    if (length > maxImageBytes * 2) throw invalid()
    chunks.push(chunk)
  }
  let payload
  try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw invalid() }
  const data = payload?.data
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw invalid()
  if (data.captcha) throw new HongguoError('hongguoQrVerification')
  const code = data.error_code ?? payload.code ?? 0
  if (code === 2035 || code === '2035') throw new HongguoError('hongguoQrExpired')
  if (code !== 0 && code !== '0') throw new HongguoError('hongguoQrRejected')
  return data
}

export function createQrLogin({ fetchImpl, verify, commit }) {
  let current

  function finish(attempt, status) {
    attempt.status = status
    clearTimeout(attempt.expiry)
    attempt.controller.abort()
    attempt.jar.clear()
    attempt.token = ''
  }

  function active(attempt) {
    return current === attempt && !attempt.controller.signal.aborted
  }

  function cancel(id) {
    if (current && (id === undefined || id === current.id) && active(current)) finish(current, 'cancelled')
    if (id === undefined) current = undefined
    return { status: 'cancelled' }
  }

  async function get(attempt, url) {
    const cookies = liveCookies(attempt.jar).filter(({ domain, explicitDomain, path }) =>
      (url.hostname === domain || (explicitDomain && url.hostname.endsWith('.' + domain)))
      && (url.pathname === path || url.pathname.startsWith(path.endsWith('/') ? path : path + '/')))
    cookies.sort((a, b) => b.path.length - a.path.length)
    const requestHeaders = { ...headers }
    if (cookies.length) requestHeaders.cookie = cookies.map(({ name, value }) => `${name}=${value}`).join('; ')
    const signal = AbortSignal.any([attempt.controller.signal, AbortSignal.timeout(12000)])
    let response
    try { response = await fetchImpl(url, { headers: requestHeaders, redirect: 'manual', signal }) }
    catch { throw new HongguoError('hongguoQrNetwork') }
    signal.throwIfAborted()
    rememberCookies(attempt.jar, response, url)
    return response
  }

  async function read(attempt, path, query) {
    const url = new URL(path, origin)
    url.search = new URLSearchParams({ ...params, ...query })
    try { return await responseData(await get(attempt, url)) }
    catch (error) {
      if (error instanceof HongguoError) throw error
      throw new HongguoError('hongguoQrNetwork')
    }
  }

  async function candidate(attempt, redirect) {
    let token = ''
    if (redirect) {
      let url = authUrl(redirect, origin)
      for (let hop = 0; ; hop++) {
        const response = await get(attempt, url)
        const nextToken = response.headers.get('x-tt-token')
        if (text(nextToken)) token = nextToken
        await response.body?.cancel()
        if (response.status === 200) break
        if (hop === 5 || !redirectStatuses.has(response.status)) throw new HongguoError('hongguoQrRejected')
        url = authUrl(response.headers.get('location'), url)
      }
    }
    const cookies = new Map(liveCookies(attempt.jar).filter(({ name }) => sessionCookies.has(name))
      .map(({ name, value }) => [name, value]))
    if (!token && ![...cookies.keys()].some(name => authCookies.has(name))) throw new HongguoError('hongguoQrAccount')
    return { token, cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; ') }
  }

  function view(attempt) {
    if (attempt.status === 'confirmed') return { status: 'confirmed', account: attempt.account }
    return { status: attempt.status, pollAfterMs }
  }

  async function poll(attempt) {
    try {
      const data = await read(attempt, '/passport/web/check_qrconnect/', { token: attempt.token })
      if (!active(attempt)) return view(attempt)
      switch (String(data.status)) {
        case '1': case 'new':
          attempt.status = 'waiting'
          break
        case '2': case 'scanned':
          attempt.status = 'scanned'
          break
        case '4': {
          if (!text(data.token)) throw invalid()
          const imageDataUrl = imageUrl(data.qrcode)
          attempt.token = data.token
          attempt.status = 'waiting'
          return { ...view(attempt), imageDataUrl }
        }
        case '5': case 'expired':
          finish(attempt, 'expired')
          break
        case '6': case 'cancelled': case 'rejected':
          finish(attempt, 'cancelled')
          break
        case '3': case 'confirmed': {
          const credentials = await candidate(attempt, data.redirect_url)
          if (!active(attempt)) break
          const profile = await verify(credentials, attempt.controller.signal)
          if (active(attempt)) {
            attempt.account = commit({ ...credentials, ...profile })
            finish(attempt, 'confirmed')
          }
          break
        }
        default:
          throw invalid()
      }
      return view(attempt)
    } catch (error) {
      if (!active(attempt)) return view(attempt)
      if (error.code === 'hongguoQrExpired') {
        finish(attempt, 'expired')
        return view(attempt)
      }
      finish(attempt, 'failed')
      throw error
    } finally {
      attempt.polling = undefined
      attempt.nextPoll = Date.now() + pollAfterMs
    }
  }

  return {
    async start() {
      cancel()
      const attempt = { id: randomUUID(), status: 'waiting', controller: new AbortController(), jar: new Map(), nextPoll: Infinity }
      current = attempt
      try {
        const data = await read(attempt, '/passport/web/get_qrcode/')
        if (!active(attempt)) return view(attempt)
        if (!text(data.token)) throw invalid()
        const imageDataUrl = imageUrl(data.qrcode)
        const ttl = data.expire_time == null ? 60000 : Number(data.expire_time) * 1000 - Date.now()
        if (!(ttl > 0 && ttl <= 600000)) throw new HongguoError('hongguoQrExpired')
        attempt.token = data.token
        attempt.expiry = setTimeout(() => finish(attempt, 'expired'), ttl).unref()
        attempt.nextPoll = Date.now() + pollAfterMs
        return { ...view(attempt), id: attempt.id, imageDataUrl }
      } catch (error) {
        if (!active(attempt)) return view(attempt)
        finish(attempt, 'failed')
        throw error
      }
    },

    status(id) {
      if (!current || current.id !== id) return { status: 'cancelled' }
      if (!active(current) || Date.now() < current.nextPoll) return view(current)
      return current.polling ??= poll(current)
    },

    cancel,
  }
}
