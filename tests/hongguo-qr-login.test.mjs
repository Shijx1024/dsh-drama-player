import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createHongguo } from '../src/hongguo/source.js'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+tmTcAAAAASUVORK5CYII='
const token = 'synthetic-poll-token'
const qrData = data => Response.json({ data })
const newQr = () => qrData({ token, qrcode: png, expire_time: Date.now() / 1000 + 60 })

function setup(t, fetchImpl, env = {}) {
  t.mock.timers.enable({ apis: ['Date'] })
  const dataDir = mkdtempSync(join(tmpdir(), 'djp-qr-'))
  const opts = { dataDir, env, fetchImpl, signer: { sign: async () => ({ 'X-Argus': 'mock-signed' }) } }
  const source = createHongguo(opts)
  t.after(() => {
    source.dispose()
    rmSync(dataDir, { recursive: true, force: true })
  })
  return {
    request: (operation, id) => source.query({ operation, id }),
    reopen: () => createHongguo(opts).query({ operation: 'account' }),
    nextPoll: () => t.mock.timers.tick(1500),
  }
}

test('QR confirmation verifies and persists a mobile session with only public details returned', async t => {
  let polls = 0
  const { request, nextPoll, reopen } = setup(t, async (address, options) => {
    const url = new URL(address)
    if (url.pathname === '/passport/web/get_qrcode/') {
      assert.equal(url.origin, 'https://hongguoduanju.com')
      assert.equal(url.searchParams.get('aid'), '513755')
      assert.equal(options.redirect, 'manual')
      const response = newQr()
      response.headers.append('set-cookie', 'poll_context=one; Path=/passport/web/')
      return response
    }
    if (url.pathname === '/passport/web/check_qrconnect/') {
      assert.equal(url.searchParams.get('token'), token)
      assert.equal(options.headers.cookie, 'poll_context=one')
      return ++polls === 1 ? qrData({ status: '2' }) : qrData({ status: 'confirmed', redirect_url: '/passport/web/auth/' })
    }
    if (url.pathname === '/passport/web/auth/') {
      const headers = new Headers({ location: 'https://www.hongguoduanju.com/' })
      headers.append('set-cookie', 'sessionid=qr-session; Domain=hongguoduanju.com; Path=/')
      headers.append('set-cookie', 'sid_tt=ignored; Domain=snssdk.com; Path=/')
      return new Response(null, { status: 302, headers })
    }
    if (url.origin === 'https://www.hongguoduanju.com') {
      assert.equal(options.headers.cookie, 'sessionid=qr-session')
      return new Response(null)
    }
    assert.equal(url.pathname, '/reading/user/info/v')
    assert.equal(options.headers.cookie, 'sessionid=qr-session')
    assert.equal(options.headers['x-tt-token'], undefined)
    assert.equal(options.headers['X-Argus'], 'mock-signed')
    return Response.json({ code: '0', data: { user_id_str: '12345678901234567890', user_name: '扫码用户', is_login: true } })
  }, { HONGGUO_XTT_TOKEN: 'unrelated-environment-token' })

  const start = await request('account-qr-start')
  assert.equal(start.status, 'waiting')
  assert.equal(start.imageDataUrl, 'data:image/png;base64,' + png)
  assert.equal(JSON.stringify(start).includes(token), false)
  assert.equal((await request('account-qr-status', start.id)).status, 'waiting')
  assert.equal(polls, 0)
  nextPoll()
  assert.equal((await request('account-qr-status', start.id)).status, 'scanned')
  assert.equal((await request('account')).loggedIn, false)
  nextPoll()
  const result = await request('account-qr-status', start.id)
  assert.equal(result.status, 'confirmed')
  assert.equal(result.account.userName, '扫码用户')
  assert.equal(result.account.loggedIn, true)
  assert.match(result.account.uid, /^u[a-f0-9]{16}$/)
  assert.equal(JSON.stringify(result).includes('qr-session'), false)
  assert.deepEqual(await reopen(), result.account)
})

test('refresh invalidates the old QR, rotation updates the private token, and expiry stops polling', async t => {
  let requests = 0
  const { request, nextPoll } = setup(t, async address => {
    requests++
    const url = new URL(address)
    if (url.pathname.endsWith('/get_qrcode/')) return newQr()
    if (requests === 3) return qrData({ status: '4', token: 'rotated-token', qrcode: png })
    assert.equal(url.searchParams.get('token'), 'rotated-token')
    return qrData({ error_code: 2035 })
  })
  const first = await request('account-qr-start')
  const second = await request('account-qr-start')
  assert.notEqual(first.id, second.id)
  assert.equal((await request('account-qr-status', first.id)).status, 'cancelled')
  await request('account-qr-cancel', first.id)
  nextPoll()
  const rotated = await request('account-qr-status', second.id)
  assert.equal(rotated.status, 'waiting')
  assert.equal(rotated.imageDataUrl, 'data:image/png;base64,' + png)
  assert.equal(JSON.stringify(rotated).includes('rotated-token'), false)
  nextPoll()
  assert.equal((await request('account-qr-status', second.id)).status, 'expired')
  nextPoll()
  assert.equal((await request('account-qr-status', second.id)).status, 'expired')
  assert.equal(requests, 4)
})

test('QR confirmation blocks an untrusted redirect and rejects a guest profile', async t => {
  for (const untrusted of [true, false]) {
    await t.test(untrusted ? 'foreign redirect' : 'guest profile', async sub => {
      const { request, nextPoll, reopen } = setup(sub, async address => {
        const url = new URL(address)
        assert.notEqual(url.hostname, 'untrusted.example')
        if (url.pathname.endsWith('/get_qrcode/')) return newQr()
        if (url.pathname.endsWith('/check_qrconnect/')) {
          return qrData({ status: 'confirmed', redirect_url: untrusted ? 'https://untrusted.example/passport/' : '/passport/auth/' })
        }
        if (url.pathname === '/passport/auth/') return new Response(null, { headers: { 'set-cookie': 'sessionid=qr-session; Path=/' } })
        assert.equal(url.pathname, '/reading/user/info/v')
        return Response.json({ code: 0, data: { user_id: '0', is_login: false } })
      })
      const start = await request('account-qr-start')
      nextPoll()
      await assert.rejects(request('account-qr-status', start.id), { message: untrusted ? 'hongguoQrInvalid' : 'hongguoQrAccount' })
      assert.equal((await reopen()).loggedIn, false)
    })
  }
})

test('cancelling during verification prevents an in-flight QR from signing in', async t => {
  const started = Promise.withResolvers()
  const reply = Promise.withResolvers()
  const { request, nextPoll, reopen } = setup(t, async (address, options) => {
    const url = new URL(address)
    if (url.pathname.endsWith('/get_qrcode/')) return newQr()
    if (url.pathname.endsWith('/check_qrconnect/')) {
      const response = qrData({ status: '3' })
      response.headers.append('set-cookie', 'sessionid=qr-session; Path=/')
      return response
    }
    assert.equal(url.pathname, '/reading/user/info/v')
    started.resolve(options.signal)
    return reply.promise
  })
  const start = await request('account-qr-start')
  nextPoll()
  const poll = request('account-qr-status', start.id)
  const signal = await started.promise
  assert.equal((await request('account-qr-cancel', start.id)).status, 'cancelled')
  assert.equal(signal.aborted, true)
  reply.resolve(Response.json({ code: 0, data: { user_id: '42', is_login: true } }))
  assert.equal((await poll).status, 'cancelled')
  assert.equal((await reopen()).loggedIn, false)
})
