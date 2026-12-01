import assert from 'node:assert/strict'
import test from 'node:test'
import { apply } from '../index.js'
import { requestSource } from '../src/source-connection.js'

async function routes() {
  const registered = []
  await apply({
    sessionProjections: { async register() {} },
    connection: { fetch: { register(route) { registered.push(route) } } },
    effect(callback) { callback() },
  })
  return registered
}

async function sourceRoute() {
  return (await routes()).find(route => route.path === '/api/djplayer/source')
}

test('the DSH route correlates errors and disallows storing its response', async () => {
  const registered = await sourceRoute()
  assert.equal(registered.path, '/api/djplayer/source')
  const response = await registered.fetch(new Request('https://example.test/api/djplayer/source', {
    method: 'POST',
    body: JSON.stringify({ type: 'client-request', rpcId: 'request-1', method: 'djplayer/source',
      payload: { operation: 'play', id: -1, episode: 1 } }),
  }))
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await response.json(), {
    type: 'server-response', rpcId: 'request-1',
    result: { ok: false, error: { code: 'sourceUnknown', message: 'sourceUnknown', details: {} } },
  })
})

test('the sidebar distinguishes a missing Host route from an upstream failure', async () => {
  const input = { operation: 'catalog' }
  const signal = new AbortController().signal
  const missing = {
    async call() { throw new Error('transport failure for /api/djplayer/source: HTTP 404') },
  }
  const upstream = {
    async call() { return { ok: false, error: { code: 'hongguoDns' } } },
  }
  await assert.rejects(requestSource(missing, input, signal), { message: 'sourceHostMissing' })
  await assert.rejects(requestSource(upstream, input, signal), { message: 'hongguoDns' })
})

test('malformed source RPC replies become a localized transport error', async () => {
  for (const reply of [null, { ok: false }, { ok: false, error: { code: 17 } },
    { ok: false, error: { code: 'sourceUnknownKey' } }, { ok: true }]) {
    const rpc = { async call() { return reply } }
    await assert.rejects(requestSource(rpc, { operation: 'catalog' }), { message: 'sourceTransport' })
  }
})

test('known cover failures keep their code for card-level retry', async () => {
  const code = 'hongguoNoCover'
  const rpc = { async call() { return { ok: false, error: { code } } } }
  await assert.rejects(requestSource(rpc, { operation: 'cover' }), { message: code })
})

test('a cancelled source request never returns a stale RPC result or a transport error', async () => {
  for (const rejects of [false, true]) {
    const controller = new AbortController()
    const rpc = {
      async call() {
        controller.abort()
        if (rejects) throw new Error('Transport disconnected')
        return { ok: true, value: { items: [] } }
      },
    }
    await assert.rejects(requestSource(rpc, { operation: 'catalog' }, controller.signal), { name: 'AbortError' })
  }
})

test('an unknown source is rejected before it can query another catalog', async t => {
  const registered = await sourceRoute()
  const outbound = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected request') })
  const response = await registered.fetch(new Request('https://example.test/api/djplayer/source', {
    method: 'POST',
    body: JSON.stringify({ type: 'client-request', rpcId: 'request-3', method: 'djplayer/source',
      payload: { source: 'retired-source', operation: 'catalog' } }),
  }))
  assert.equal(outbound.mock.callCount(), 0)
  assert.equal((await response.json()).result.error.code, 'sourceUnknown')
})

test('the host exposes the decrypted media route and rejects bad media ids', async () => {
  const registered = await routes()
  const media = registered.find(route => route.path === '/api/djplayer/media')
  assert.deepEqual(media.methods, ['GET', 'HEAD'])
  assert.equal((await media.fetch(new Request('http://127.0.0.1/api/djplayer/media?vid=../etc'))).status, 400)
  assert.equal((await media.fetch(new Request('http://127.0.0.1/api/djplayer/media?vid=12&q=best;rm'))).status, 400)
})
