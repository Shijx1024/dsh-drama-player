import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createAccount } from '../src/hongguo/account.js'
import { createPassport, normalizeMobile, xorHex } from '../src/hongguo/passport.js'
import { createSigner } from '../src/hongguo/signer.js'

const signerFor = fetchImpl => createSigner({ endpoint: 'http://sign.test', fetchImpl })

function passportMock(handler) {
  const seen = []
  const fetchImpl = async (url, options = {}) => {
    if (String(url).startsWith('http://sign.test')) {
      return Response.json({ 'X-Argus': 'argus-value', 'X-Gorgon': 'gorgon' })
    }
    seen.push({ url: String(url), options })
    return handler(String(url), options)
  }
  return { seen, fetchImpl }
}

const json = (body, { status = 200, cookies = [] } = {}) => {
  const headers = new Headers({ 'content-type': 'application/json' })
  for (const cookie of cookies) headers.append('set-cookie', cookie)
  return new Response(JSON.stringify(body), { status, headers })
}

test('local logout reports deletion failure and removes both session files on retry', t => {
  const dir = mkdtempSync(join(tmpdir(), 'djp-account-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const account = createAccount({ dataDir: dir })
  account.save({ token: 'fixture-only' })
  const temp = account.path + '.tmp'
  mkdirSync(temp)
  assert.throws(() => account.clear(), { code: 'hongguoLogoutFailed' })
  assert.equal(account.status().loggedIn, true)
  assert.equal(createAccount({ dataDir: dir }).status().loggedIn, true)
  rmSync(temp, { recursive: true })
  writeFileSync(temp, 'fixture-only')
  account.clear()
  assert.equal(account.status().loggedIn, false)
  assert.equal(createAccount({ dataDir: dir }).status().loggedIn, false)
  assert.equal(existsSync(account.path), false)
  assert.equal(existsSync(temp), false)
})

test('passport fields use the XOR(0x05) hex encoding and +86 spacing', () => {
  assert.equal(xorHex('8613800138000'), Buffer.from('8613800138000', 'utf8').map(b => b ^ 5).toString('hex'))
  assert.equal(normalizeMobile('13800138000'), '+86' + '138 0013 8000')
  assert.equal(normalizeMobile('8613800138000'), '+86' + '138 0013 8000')
  assert.equal(normalizeMobile(''), '')
})

test('send_code posts the full device form with the login SMS type', async () => {
  const { seen, fetchImpl } = passportMock(() => json({ message: 'success', data: { retry_time: 60 } }))
  const passport = createPassport({ signer: signerFor(fetchImpl), fetchImpl })
  const result = await passport.sendCode('13800138000')
  assert.equal(result.retryTime, 60)
  const [{ url, options }] = seen
  assert.equal(new URL(url).host, 'security.snssdk.com')
  assert.equal(new URL(url).pathname, '/passport/mobile/send_code/v1/')
  assert.equal(options.method, 'POST')
  assert.equal(options.headers['content-type'], 'application/x-www-form-urlencoded')
  assert.match(options.headers['user-agent'], /^com\.phoenix\.read\/\d+/)
  assert.equal(options.headers['x-ss-stub'], createHash('md5').update(options.body).digest('hex').toUpperCase())
  assert.equal(options.headers['x-neptune'], undefined)
  const form = new URLSearchParams(options.body)
  assert.equal(form.get('mix_mode'), '1')
  assert.equal(form.get('device_id'), '1483706410468393')
  assert.equal(form.get('type'), xorHex('24'))
  assert.equal(form.get('unbind_exist'), xorHex('1'))
  assert.equal(form.get('mobile'), xorHex('+86138 0013 8000'))
})

test('an empty 403 means the device identity was refused', async () => {
  const { fetchImpl } = passportMock(() => new Response('', { status: 403 }))
  const passport = createPassport({ signer: signerFor(fetchImpl), fetchImpl })
  await assert.rejects(passport.sendCode('13800138000'), { code: 'hongguoLoginDevice' })
})

test('a successful login keeps the cookie bundle and never echoes it in status', async () => {
  const { fetchImpl } = passportMock(() => json(
    { message: 'success', data: { user_name: '阿果', user_id: '196719671' } },
    { cookies: ['sid_guard=abc%3D; Path=/; Domain=.snssdk.com', 'passport_csrf_token=csrf1; Path=/'] },
  ))
  const passport = createPassport({ signer: signerFor(fetchImpl), fetchImpl })
  const { session } = await passport.login('13800138000', '123456')
  assert.equal(session.cookie, 'sid_guard=abc%3D; passport_csrf_token=csrf1')
  assert.equal(session.userName, '阿果')
  assert.equal(session.uid, '196719671')

  const dir = mkdtempSync(join(tmpdir(), 'djp-account-'))
  try {
    const account = createAccount({ dataDir: dir })
    account.save({ ...session, mobile: '13800138000' })
    const status = account.status()
    assert.equal(status.loggedIn, true)
    assert.equal(status.userName, '阿果')
    assert.equal(status.mobile, '138****8000')
    assert.match(status.uid, /^u[0-9a-f]{16}$/)
    assert.equal(JSON.stringify(status).includes('sid_guard'), false)
    assert.match(readFileSync(join(dir, 'hongguo-account.json'), 'utf8'), /sid_guard/)
    account.clear()
    assert.equal(account.status().loggedIn, false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a 2046 challenge is surfaced with its up-SMS instructions', async () => {
  const { fetchImpl } = passportMock(() => json({
    message: 'error',
    data: {
      error_code: 2046,
      description: '为保证账号安全，暂不支持此操作',
      sms_code_key: 'key-1',
      encrypt_uid: 'uid-1',
      event_params: { verify_scene: 'sms_login', verify_reason: 'ato' },
      biz_params: { sms_code_key: 'key-1', mix_mode: '1' },
      verify_ways: [{
        verify_way: 'mobile_up_sms_verify', channel_mobile: '10691859839103',
        sms_content: 'YZ', platform_screen_name: '上行短信验证',
      }],
    },
  }))
  const passport = createPassport({ signer: signerFor(fetchImpl), fetchImpl })
  const result = await passport.login('13800138000', '123456')
  assert.equal(result.mfa.verifyWays[0].channelMobile, '10691859839103')
  assert.equal(result.mfa.verifyWays[0].smsContent, 'YZ')
  assert.equal(passport.hasPendingMfa(), true)
})

test('verify_mfa polls up-SMS then replays sms_login with biz_params', async () => {
  let call = 0
  const { seen, fetchImpl } = passportMock(() => {
    call += 1
    if (call === 1) {
      return json({ message: 'error', data: {
        error_code: 2046, sms_code_key: 'key-1', encrypt_uid: 'uid-1',
        event_params: { verify_scene: 'sms_login', verify_reason: 'ato' },
        biz_params: { sms_code_key: 'key-1', mix_mode: '1' },
        verify_ways: [{ verify_way: 'mobile_up_sms_verify', channel_mobile: '106', sms_content: 'YZ' }],
      } })
    }
    if (call === 2) return json({ message: 'success', data: { ticket: 't1' } })
    return json({ message: 'success', data: { user_name: '阿果' } }, { cookies: ['sid_guard=s1; Path=/'] })
  })
  const passport = createPassport({ signer: signerFor(fetchImpl), fetchImpl })
  await passport.login('13800138000', '123456')
  const result = await passport.verifyMfa('13800138000', '123456')
  assert.equal(result.pending, false)
  assert.equal(result.session.cookie, 'sid_guard=s1')
  assert.equal(new URL(seen[1].url).pathname, '/passport/upsms/verify/')
  assert.equal(new URL(seen[2].url).pathname, '/passport/mobile/sms_login/')
  const replay = new URLSearchParams(seen[2].options.body)
  // biz_params win over the original form, and sms_code_key is XOR-encoded again.
  assert.equal(replay.get('sms_code_key'), xorHex('key-1'))
  assert.equal(replay.getAll('mix_mode').length, 1)
  assert.equal(passport.hasPendingMfa(), false)
})

test('an unconfirmed up-SMS stays pending instead of failing', async () => {
  let call = 0
  const { fetchImpl } = passportMock(() => {
    call += 1
    if (call === 1) {
      return json({ message: 'error', data: {
        error_code: 2046, sms_code_key: 'key-1',
        biz_params: { sms_code_key: 'key-1' },
        verify_ways: [{ verify_way: 'mobile_up_sms_verify', channel_mobile: '106', sms_content: 'YZ' }],
      } })
    }
    return json({ message: 'error', data: { error_code: 2139, description: '还没收到你的上行短信' } })
  })
  const passport = createPassport({ signer: signerFor(fetchImpl), fetchImpl })
  await passport.login('13800138000', '123456')
  const result = await passport.verifyMfa('13800138000', '123456')
  assert.equal(result.pending, true)
})
