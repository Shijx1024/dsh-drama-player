import assert from 'node:assert/strict'
import test from 'node:test'
import { hongguoSource, huangguoSource, jsonSource } from '../src/sources.js'

const address = 'https://media.example.test/library/catalog.json'
const signal = new AbortController().signal
const options = { page: 1, query: '' }
const fixture = { version: 1, items: [
  { id: 'film', title: 'Travel Notes', url: 'video.mp4', cover: './posters/film.jpg' },
  { id: 'lesson', title: 'Garden Lessons', episodes: [
    { id: 'part2', number: 2, title: 'Pruning', type: 'hls', url: '/watch/2' },
    { id: 'part1', number: 1, url: 'https://cdn.example.test/lessons/1.m3u8' },
  ] },
] }

test('the JSON source lists, searches, paginates, and resolves single videos and series', async () => {
  let loads = 0
  const items = [...fixture.items, ...Array.from({ length: 12 }, (_, i) =>
    ({ id: 'sample-' + i, title: 'Sample ' + i, url: 'video.mp4' }))]
  const source = jsonSource({ id: 'json:sample', url: address }, async (url, init) => {
    assert.equal(url, address)
    assert.equal(init.credentials, 'omit')
    loads++
    return Response.json({ version: 1, items })
  })
  const first = await source.list(options, signal)
  assert.equal(first.items.length, 12)
  assert.equal(first.hasMore, true)
  assert.equal(first.items[0].cover, 'https://media.example.test/library/posters/film.jpg')
  assert.equal(first.items[1].cover, undefined)
  assert.equal((await source.list({ page: 2, query: '' }, signal)).items.length, 2)
  assert.deepEqual((await source.list({ page: 1, query: 'GARDEN' }, signal)).items.map(item => item.id), ['lesson'])
  const single = await source.episodes('film', signal)
  assert.deepEqual(single, [{ id: 'video', number: null, title: '' }])
  assert.deepEqual(await source.resolve({ itemId: 'film', episodeId: 'video' }, signal), {
    kind: 'video', url: 'https://media.example.test/library/video.mp4',
  })
  assert.deepEqual((await source.episodes('lesson', signal)).map(episode => episode.id), ['part1', 'part2'])
  assert.deepEqual(await source.resolve({ itemId: 'lesson', episodeId: 'part2' }, signal), {
    kind: 'hls', url: 'https://media.example.test/watch/2',
  })
  assert.equal(loads, 1)
  await source.list({ ...options, refresh: true }, signal)
  assert.equal(loads, 2)
})

test('a cancelled JSON response does not populate the cache', async () => {
  const pending = Promise.withResolvers()
  let loads = 0
  const source = jsonSource({ id: 'json:sample', url: address }, async () => {
    if (++loads === 1) return pending.promise
    return Response.json({ version: 1, items: [] })
  })
  const controller = new AbortController()
  const abandoned = source.list(options, controller.signal)
  controller.abort()
  pending.resolve(Response.json(fixture))
  await assert.rejects(abandoned, { name: 'AbortError' })
  assert.deepEqual(await source.list(options, signal), { items: [], hasMore: false })
})

test('a malformed cover does not prevent a JSON catalog item from being playable', async () => {
  const source = jsonSource({ id: 'json:sample', url: address }, async () => Response.json({
    version: 1, items: [{ ...fixture.items[0], cover: 'file:///private/poster.png' }],
  }))
  const [item] = (await source.list(options, signal)).items
  assert.equal(item.cover, null)
  assert.equal((await source.episodes(item.id, signal)).length, 1)
})

test('the JSON source rejects ambiguous keys or unsafe media URLs', async () => {
  for (const items of [
    [fixture.items[0], fixture.items[0]],
    [{ id: 'film', title: 'Invalid', url: 'file:///private/video.mp4' }],
    [{ id: 'film', title: 'Invalid', url: 'https://user:pass@example.test/video.mp4' }],
    [{ id: 'series', title: 'Invalid', episodes: [fixture.items[1].episodes[0], fixture.items[1].episodes[0]] }],
  ]) {
    const source = jsonSource({ id: 'json:sample', url: address }, async () => Response.json({ version: 1, items }))
    await assert.rejects(source.list(options, signal), { message: 'jsonFormat' })
  }
})

test('catalog validation locates the invalid field without returning the media URL', async () => {
  const bad = { id: 'unit', title: 'Unit', episodes: [{ id: 'part1', number: 1, url: 'file:///private/lesson' }] }
  const source = jsonSource({ id: 'json:sample', url: address },
    async () => Response.json({ version: 1, items: [fixture.items[0], bad] }))
  await assert.rejects(source.list(options, signal), { message: 'jsonFormat', field: 'items[1].episodes[0].url' })
})

test('the Huangguo adapter normalizes episodes and forwards search and playback', async () => {
  const calls = []
  const adapter = huangguoSource(async payload => {
    calls.push(payload)
    if (payload.operation === 'catalog') return { items: [{ id: 3, title: 'Series', episodeCount: 1 }], hasMore: false }
    if (payload.operation === 'episodes') return [{ number: 4, title: 'Chapter' }]
    return { kind: 'video', url: 'https://example.test/chapter.mp4' }
  })
  assert.equal((await adapter.list({ page: 2, query: 'Series' }, signal)).items[0].episodic, true)
  assert.deepEqual(await adapter.episodes(3, signal), [{ id: 4, number: 4, title: 'Chapter' }])
  assert.equal((await adapter.resolve({ itemId: 3, episodeId: 4 }, signal)).kind, 'video')
  assert.deepEqual(calls, [
    { operation: 'catalog', page: 2, query: 'Series' },
    { operation: 'episodes', id: 3 },
    { operation: 'play', id: 3, episode: 4 },
  ])
})

test('only Huangguo requires age confirmation among the built-in catalogs', () => {
  assert.equal(Boolean(huangguoSource(assert.fail).requiresConsent), true)
  assert.equal(Boolean(hongguoSource(assert.fail).requiresConsent), false)
})

test('built-in catalogs reject episode numbers that would collide in the player', async () => {
  for (const [adapter, code] of [[huangguoSource, 'sourceChanged'], [hongguoSource, 'hongguoChanged']]) {
    for (const episodes of [[{ number: 1 }, { number: 1 }], [{ number: '1' }], null]) {
      const source = adapter(async () => episodes)
      await assert.rejects(source.episodes(3, signal), { message: code })
    }
  }
})

test('a malformed optional episode title leaves the episode available by number', async () => {
  const source = huangguoSource(async () => [{ number: 1, title: {} }])
  assert.deepEqual(await source.episodes(3, signal), [{ id: 1, number: 1, title: '' }])
})

test('built-in catalogs reject ambiguous or malformed catalog rows before rendering them', async () => {
  const row = { id: 3, title: 'Series' }
  for (const value of [{}, { items: [], hasMore: 'false' },
    { items: [row, row], hasMore: false }, { items: [{ ...row, title: {} }], hasMore: false }]) {
    const source = huangguoSource(async () => value)
    await assert.rejects(source.list(options, signal), { message: 'sourceChanged' })
  }
})
