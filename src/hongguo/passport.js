// Ported from hongguo-desktop-mac/backend/desktop_account.py (revision 21fd193):
// xor_hex/normalize_mobile, _passport_form, _call(..., passport=True),
// send_code, sms_login, verify_mfa and the MFA replay mechanics.
//
// Why a separate host: the passport edge checks a full device fingerprint
// (device_id + iid together), the app UA, x-ss-req-ticket and x-ss-stub.
import { createHash } from 'node:crypto'
import {
  guestQuery, passportDevice, passportHost, passportUa, smsType,
} from './config.js'

const mfaCodes = new Set([2046, 2139, 2148, 4023])

/** Passport field encoding: UTF-8 bytes XOR 0x05, lowercase hex. */
export function xorHex(text) {
  return Buffer.from(String(text), 'utf8').map(byte => byte ^ 5).toString('hex')
}

/**
 * Passport expects `+86` plus 3-4-4 spacing. A bare 11-digit number is
 * reported as "system busy" (error_code=7), not as a format error.
 */
export function normalizeMobile(value) {
  let digits = String(value ?? '').replace(/\D/g, '')
  if (digits.length === 13 && digits.startsWith('86')) digits = digits.slice(2)
  if (digits.length === 11 && digits.startsWith('1')) {
    return '+86' + digits.slice(0, 3) + ' ' + digits.slice(3, 7) + ' ' + digits.slice(7)
  }
  return digits ? '+86' + digits : ''
}

export function maskMobile(value) {
  const digits = String(value ?? '').replace(/\D/g, '')
  return digits.length < 7 ? '***' : digits.slice(0, 3) + '****' + digits.slice(-4)
}

/** Join every Set-Cookie pair; the passport session is a cookie bundle. */
export function cookieHeader(response) {
  const list = typeof response.headers.getSetCookie === 'function'
    ? response.headers.getSetCookie()
    : [response.headers.get('set-cookie') ?? '']
  const pairs = []
  for (const line of list) {
    if (!line) continue
    for (const part of line.split(/,(?=\s*[A-Za-z0-9_]+=)/)) {
      const pair = part.split(';')[0].trim()
      if (pair.includes('=') && !pairs.some(item => item.split('=')[0] === pair.split('=')[0])) pairs.push(pair)
    }
  }
  return pairs.join('; ')
}

function csrfFromCookie(cookie) {
  const match = /(?:^|;\s*)passport_csrf_token=([^;]+)/.exec(cookie ?? '')
  return match ? match[1] : ''
}

function passportResult(body) {
  const data = body?.data && typeof body.data === 'object' ? body.data : {}
  if (data.error_code) {
    return { ok: false, error: String(data.description || '请求被拒绝'), code: data.error_code, data }
  }
  const message = String(body?.message ?? '').toLowerCase()
  if (message === 'success' || body?.code === 0 || body?.code === '0') return { ok: true, data }
  return { ok: false, error: String(body?.message || '请求失败'), code: undefined, data }
}

export class PassportError extends Error {
  constructor(code, detail) {
    super(code)
    this.code = code
    this.detail = detail
  }
}

/**
 * Client for the 红果 passport edge. `session()` supplies an already signed-in
 * cookie bundle so re-login and MFA replay reuse the account context.
 */
export function createPassport({
  signer, fetchImpl = fetch, device = passportDevice, now = Date.now,
  session = () => ({}),
} = {}) {
  let pendingMfa = null

  function url(path) {
    const query = new URLSearchParams({ ...guestQuery, ...device })
    query.set('_rticket', String(now()))
    return 'https://' + passportHost + path + '?' + query
  }

  function formParams({ mobile, code, withDevice = false } = {}) {
    const params = {}
    if (mobile) params.mobile = xorHex(mobile)
    if (code) params.code = xorHex(code)
    params.account_sdk_source = 'app'
    params.passport_support_flow = 'captcha,verify'
    params.mix_mode = '1'
    if (withDevice) {
      for (const [key, value] of Object.entries(device)) params[key] = String(value)
      // Local bookkeeping fields never belong in the body.
      delete params.registered
      delete params.source
    }
    return params
  }

  function encode(params) {
    return Object.entries(params)
      .map(([key, value]) => encodeURIComponent(key) + '=' + encodeURIComponent(String(value)))
      .join('&')
  }

  async function call(path, form, { cookieExtra = '' } = {}) {
    const address = url(path)
    const account = session() ?? {}
    const outgoing = {
      'user-agent': passportUa,
      'content-type': 'application/x-www-form-urlencoded',
      lc: '101',
      'x-vc-bdturing-sdk-version': '4.0.3.cn',
      'x-ss-req-ticket': String(now()),
      'passport-sdk-version': '5051452',
    }
    let cookie = account.cookie ?? ''
    if (cookieExtra) cookie = cookie ? cookie + '; ' + cookieExtra : cookieExtra
    if (cookie) outgoing.cookie = cookie
    const csrf = csrfFromCookie(cookie)
    if (csrf) outgoing['x-tt-passport-csrf-token'] = csrf
    const bytes = Buffer.from(form, 'utf8')
    outgoing['x-ss-stub'] = createHash('md5').update(bytes).digest('hex').toUpperCase()
    let signature
    try {
      signature = await signer.sign(address, outgoing, bytes)
    } catch {
      throw new PassportError('hongguoSignerMissing')
    }
    Object.assign(outgoing, signature)
    // The signer adds X-Neptune/X-Soter; real passport requests do not carry them.
    for (const name of Object.keys(outgoing)) {
      if (/^x-(neptune|soter)$/i.test(name)) delete outgoing[name]
    }
    let response
    try {
      response = await fetchImpl(address, {
        method: 'POST', headers: outgoing, body: form, redirect: 'manual',
      })
    } catch (error) {
      const code = error?.cause?.code ?? error?.code
      if (error?.name === 'TimeoutError' || code === 'ETIMEDOUT') throw new PassportError('hongguoTimeout')
      if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') throw new PassportError('hongguoDns')
      throw new PassportError('hongguoUnavailable')
    }
    const text = await response.text()
    if (!text.trim()) {
      // 403 with an empty body means the device identity was refused outright.
      if (response.status === 401 || response.status === 403) throw new PassportError('hongguoLoginDevice')
      throw new PassportError('hongguoLoginBlocked')
    }
    let body
    try {
      body = JSON.parse(text)
    } catch {
      throw new PassportError('hongguoLoginBlocked')
    }
    return { status: response.status, body, cookie: cookieHeader(response) }
  }

  function sessionFrom(result, previous = {}) {
    const data = result.body?.data && typeof result.body.data === 'object' ? result.body.data : {}
    let token = ''
    for (const key of ['token', 'session_key', 'x_tt_token', 'x-tt-token']) {
      if (data[key]) { token = String(data[key]); break }
    }
    return {
      cookie: result.cookie || previous.cookie || '',
      token: token || previous.token || '',
      userName: String(data.user_name || data.name || ''),
      uid: String(data.user_id || data.uid || data.user_id_str || ''),
    }
  }

  function mfaContext(result) {
    const data = result.body?.data && typeof result.body.data === 'object' ? result.body.data : {}
    const event = data.event_params && typeof data.event_params === 'object' ? data.event_params : {}
    const common = data.common_params && typeof data.common_params === 'object' ? data.common_params : {}
    const biz = data.biz_params && typeof data.biz_params === 'object' ? data.biz_params : {}
    const ways = Array.isArray(data.verify_ways) ? data.verify_ways : []
    return {
      smsCodeKey: String(data.sms_code_key || biz.sms_code_key || ''),
      encryptUid: String(data.encrypt_uid || ''),
      verifyScene: String(event.verify_scene || data.passport_scene || ''),
      verifyReason: String(event.verify_reason || ''),
      verifyWays: ways.map(way => ({
        way: String(way?.verify_way || ''),
        mobile: String(way?.mobile || ''),
        channelMobile: String(way?.channel_mobile || ''),
        smsContent: String(way?.sms_content || ''),
        name: String(way?.platform_screen_name || ''),
      })),
      bizParams: biz,
      schema: String(data.schema || ''),
      url: String(data.url || ''),
      desc: String(common.copywriting || '').slice(0, 600),
      cookie: result.cookie || '',
      at: now(),
    }
  }

  function hasMfaContext(ctx) {
    return Boolean(ctx && (ctx.verifyWays.length || ctx.smsCodeKey || (ctx.schema && ctx.url) || Object.keys(ctx.bizParams).length))
  }

  return {
    async sendCode(mobile) {
      const digits = String(mobile ?? '').replace(/\D/g, '')
      if (!/^1\d{10}$/.test(digits)) throw new PassportError('hongguoMobileInvalid')
      const params = formParams({ mobile: normalizeMobile(digits), withDevice: true })
      params.type = xorHex(smsType)
      params.unbind_exist = xorHex('1')
      params.auto_read = '0'
      const result = await call('/passport/mobile/send_code/v1/', encode(params))
      const outcome = passportResult(result.body)
      if (!outcome.ok) {
        throw new PassportError(result.status === 403 ? 'hongguoLoginDevice' : 'hongguoCodeSendFailed', outcome.error)
      }
      return { retryTime: Number(outcome.data.retry_time) || 0 }
    },

    /** Passwordless login. Returns `{ mfa }` when upstream asks for verification. */
    async login(mobile, code) {
      const digits = String(mobile ?? '').replace(/\D/g, '')
      const smsCode = String(code ?? '').replace(/\D/g, '')
      if (!/^1\d{10}$/.test(digits)) throw new PassportError('hongguoMobileInvalid')
      if (!/^\d{4,8}$/.test(smsCode)) throw new PassportError('hongguoCodeInvalid')
      const result = await call(
        '/passport/mobile/sms_login/',
        encode(formParams({ mobile: normalizeMobile(digits), code: smsCode, withDevice: true })),
      )
      const outcome = passportResult(result.body)
      if (!outcome.ok) {
        if (mfaCodes.has(Number(outcome.code))) {
          const mfa = mfaContext(result)
          if (hasMfaContext(mfa)) {
            pendingMfa = { ...mfa, mobile: digits, code: smsCode }
            return { mfa }
          }
        }
        throw new PassportError(loginCode(outcome.code), outcome.error)
      }
      pendingMfa = null
      return { session: sessionFrom(result, session() ?? {}) }
    },

    /**
     * Complete the 2046 challenge: poll the up-SMS endpoint, then replay
     * sms_login with the challenge's biz_params merged in (biz wins). The
     * verify_ticket is never used by the client SDK, so it is not sent.
     */
    async verifyMfa(mobile, code, context) {
      const ctx = context ?? pendingMfa
      if (!ctx) throw new PassportError('hongguoMfaMissing')
      const digits = String(mobile ?? ctx.mobile ?? '').replace(/\D/g, '')
      const smsCode = String(code ?? ctx.code ?? '').replace(/\D/g, '')
      if (!/^\d{4,8}$/.test(smsCode)) throw new PassportError('hongguoCodeInvalid')
      const ways = ctx.verifyWays.map(way => way.way)
      if (ways.length && !ways.includes('mobile_up_sms_verify')) throw new PassportError('hongguoMfaUnsupported')

      const poll = formParams({ mobile: normalizeMobile(digits), withDevice: true })
      if (ctx.smsCodeKey) poll.sms_code_key = ctx.smsCodeKey
      if (ctx.encryptUid) poll.encrypt_uid = ctx.encryptUid
      if (ctx.verifyScene) poll.verify_scene = ctx.verifyScene
      if (ctx.verifyReason) poll.verify_reason = ctx.verifyReason
      const pollResult = await call('/passport/upsms/verify/', encode(poll), { cookieExtra: ctx.cookie })
      const polled = pollResult.body?.data && typeof pollResult.body.data === 'object' ? pollResult.body.data : {}
      if (!polled.ticket && !polled.verify_ticket) {
        const reason = passportResult(pollResult.body)
        return { pending: true, error: reason.error || 'hongguoMfaPending' }
      }

      const merged = formParams({ mobile: normalizeMobile(digits), code: smsCode, withDevice: true })
      for (const [key, value] of Object.entries(ctx.bizParams ?? {})) {
        merged[key] = key === 'sms_code_key' ? xorHex(value) : String(value)
      }
      const replay = await call('/passport/mobile/sms_login/', encode(merged), { cookieExtra: ctx.cookie })
      const outcome = passportResult(replay.body)
      if (!outcome.ok) {
        if (mfaCodes.has(Number(outcome.code))) {
          const next = mfaContext(replay)
          if (hasMfaContext(next)) pendingMfa = { ...next, mobile: digits, code: smsCode }
        }
        return { pending: mfaCodes.has(Number(outcome.code)), error: loginCode(outcome.code), detail: outcome.error }
      }
      pendingMfa = null
      return { pending: false, session: sessionFrom(replay, session() ?? {}) }
    },

    /** True when an account exists and can be reused for MFA replay cookies. */
    hasPendingMfa() {
      return Boolean(pendingMfa)
    },
  }
}

function loginCode(code) {
  const value = Number(code)
  if (value === 1203 || value === 1204 || value === 1202 || value === 1205) return 'hongguoCodeInvalid'
  if (value === 7 || value === 1200 || value === 1201) return 'hongguoLoginDevice'
  if (mfaCodes.has(value)) return 'hongguoMfaRequired'
  return 'hongguoLoginFailed'
}
