import assert from 'node:assert/strict'
import { createCipheriv } from 'node:crypto'
import test from 'node:test'
import { apply } from '../index.js'
import { createUpstreamSource, upstreamFailure } from '../src/upstream.js'
import { requestSource } from '../src/source-connection.js'

async function sourceRoute() {
  let registered
  await apply({
    sessionProjections: { async register() {} },
    connection: { fetch: { register(route) { registered = route } } },
  })
  return registered
}

test('catalog queries support pagination and only expose catalog metadata', async t => {
  const queryUpstream = createUpstreamSource()
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({
    status: 1,
    data: { items: [{ id: 42, title: ' Sample ', episode_count: 3, cover: 'https://images.example.test/sample.jpg' }, { id: 'other' }],
      pagination: { pages: 3 } },
  }))
  const rows = await queryUpstream({ operation: 'catalog', page: 2, url: 'https://example.test' }, new AbortController().signal)
  assert.deepEqual(rows, { items: [{ id: 42, title: 'Sample', episodeCount: 3, cover: true }], hasMore: true })
  const [[url, options]] = fetch.mock.calls.map(call => call.arguments)
  assert.equal(url, 'https://huangguoai.com/api/public/request')
  assert.equal(options.redirect, 'error')
  assert.equal(JSON.parse(options.body).path, '/api/videos?page=2&size=12')
})

test('cover requests only fetch known catalog IDs and return browser-readable images', async t => {
  const queryUpstream = createUpstreamSource()
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+tmTcAAAAASUVORK5CYII=', 'base64')
  const encoder = createCipheriv('aes-128-cbc', 'f5d965df75336270', '97b60394abc2fbe1')
  const encoded = Buffer.concat([encoder.update(image), encoder.final()])
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(url)
    if (url.includes('/api/public/')) return Response.json({ status: 1, data: { items: [
      { id: 1, title: 'Plain', cover: 'https://images.example.test/plain' },
      { id: 2, title: 'Encoded', cover: 'https://images.example.test/encoded' },
      { id: 3, title: 'Missing' },
      { id: 4, title: 'Invalid', cover: 'file:///private/path' },
    ] } })
    assert.equal(options.redirect, 'error')
    return new Response(url.endsWith('/encoded') ? encoded : image)
  })
  const signal = new AbortController().signal
  const { items } = await queryUpstream({ operation: 'catalog' }, signal)
  assert.deepEqual(items.map(item => item.cover), [true, true, undefined, null])
  for (const id of [1, 2]) assert.equal(await queryUpstream({ operation: 'cover', id }, signal),
    'data:image/png;base64,' + image.toString('base64'))
  for (const id of [3, 4, 5]) await assert.rejects(queryUpstream({ operation: 'cover', id, url: 'https://example.test/' }, signal),
    { message: 'sourceNoCover' })
  assert.deepEqual(calls.slice(1), ['https://images.example.test/plain', 'https://images.example.test/encoded'])
})

test('cover downloads accept 4 MiB and reject anything larger', async t => {
  const queryUpstream = createUpstreamSource()
  const limit = 4 * 1024 * 1024
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('/api/public/')) return Response.json({ status: 1, data: { items: [
      { id: 1, title: 'At limit', cover: 'https://images.example.test/within' },
      { id: 2, title: 'Over limit', cover: 'https://images.example.test/over' },
    ] } })
    const bytes = Buffer.alloc(url.endsWith('/over') ? limit + 1 : limit)
    bytes.writeUInt16BE(0xffd8)
    return new Response(bytes)
  })
  const signal = new AbortController().signal
  await queryUpstream({ operation: 'catalog' }, signal)
  const image = await queryUpstream({ operation: 'cover', id: 1 }, signal)
  assert.equal(Buffer.from(image.split(',')[1], 'base64').byteLength, limit)
  await assert.rejects(queryUpstream({ operation: 'cover', id: 2 }, signal), { message: 'sourceCoverFailed' })
})

test('invalid identifiers never open an upstream session', async t => {
  const queryUpstream = createUpstreamSource()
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
