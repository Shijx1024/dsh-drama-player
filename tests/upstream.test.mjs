import assert from 'node:assert/strict'
import test from 'node:test'
import { apply } from '../index.js'
import { queryUpstream, upstreamFailure } from '../src/upstream.js'
import { requestSource } from '../src/source-connection.js'

async function sourceRoute() {
  let registered
  await apply({
    sessionProjections: { async register() {} },
    connection: { fetch: { register(route) { registered = route } } },
  })
  return registered
}

test('catalog queries are fixed and only expose playlist metadata', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({
    status: 1,
    data: { items: [{ id: 42, title: ' Sample ', episode_count: 3, cover: 'unused' }, { id: 'other' }] },
  }))
  const rows = await queryUpstream({ operation: 'catalog', url: 'https://example.test' }, new AbortController().signal)
  assert.deepEqual(rows, [{ id: 42, title: 'Sample', episodeCount: 3 }])
  const [[url, options]] = fetch.mock.calls.map(call => call.arguments)
  assert.equal(url, 'https://huangguoai.com/api/public/request')
  assert.equal(options.redirect, 'error')
  assert.equal(JSON.parse(options.body).path, '/api/videos?page=1&size=12')
})

test('invalid identifiers never open an upstream session', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', assert.fail)
  await assert.rejects(queryUpstream({ operation: 'play', id: 8, episode: '../' },
    new AbortController().signal), error => upstreamFailure(error) === 'sourceChanged')
  assert.equal(fetch.mock.callCount(), 0)
})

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
    result: { ok: false, error: { code: 'sourceChanged', message: 'sourceChanged', details: {} } },
  })
})

test('the DSH route distinguishes upstream DNS failure, timeout, and HTTP rejection by the gateway', async t => {
  const registered = await sourceRoute()
  const scenarios = [
    [() => { throw new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } }) }, 'sourceDns'],
    [() => { throw new DOMException('Timed out', 'TimeoutError') }, 'sourceTimeout'],
    [() => new Response(null, { status: 503 }), 'sourceGateway'],
  ]
  for (const [outbound, expected] of scenarios) {
    const stub = t.mock.method(globalThis, 'fetch', outbound)
    const response = await registered.fetch(new Request('https://example.test/api/djplayer/source', {
      method: 'POST',
      body: JSON.stringify({ type: 'client-request', rpcId: 'request-2', method: 'djplayer/source',
        payload: { operation: 'catalog' } }),
    }))
    stub.mock.restore()
    const body = await response.json()
    assert.equal(body.result.error.code, expected)
  }
})

test('the sidebar distinguishes a missing Host route from an upstream failure', async () => {
  const input = { operation: 'catalog' }
  const signal = new AbortController().signal
  const missing = {
    async call() { throw new Error('transport failure for /api/djplayer/source: HTTP 404') },
  }
  const upstream = {
    async call() { return { ok: false, error: { code: 'sourceDns' } } },
  }
  await assert.rejects(requestSource(missing, input, signal), { message: 'sourceHostMissing' })
  await assert.rejects(requestSource(upstream, input, signal), { message: 'sourceDns' })
})
