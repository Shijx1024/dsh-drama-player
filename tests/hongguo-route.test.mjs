import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createHongguo, hongguoMediaPath } from '../src/hongguo/source.js'
import { createDesktopMedia } from '../src/hongguo/desktop-media.js'
import { createAccount } from '../src/hongguo/account.js'
import { buildCencMp4, rangeFetch } from './support/cenc-fixture.mjs'

// Content key + spade pair captured at runtime; the fixture encrypts with the
// same key so the route must return the plaintext frames.
const spade = Buffer.from('93bc1df253ba1bf7618b19c448b806f64d810afc45b715fe5eb925f26cbf12f541ba098282', 'hex')
const vid = '7713096588528208921'
// Keep the account store out of the developer's real profile so a signed-in
// machine does not change these assertions.
const dataDir = mkdtempSync(join(tmpdir(), 'djp-route-'))
const signer = { async sign() { return { 'X-Argus': 'argus-value' } } }

function upstreamFor(fixture, calls = []) {
  const cdn = rangeFetch(fixture.file, calls)
  const model = { video_list: [{
    main_url: 'https://cdn.example.test/720.mp4',
    video_meta: { definition: '720p', size: fixture.file.length, vwidth: 720, vheight: 1280, codec_type: 'h264' },
    encrypt_info: { encrypt: true, spade_a: spade.toString('base64') },
  }] }
  return async (url, options = {}) => {
    const address = String(url)
    if (address.startsWith('http://sign.test')) return Response.json({ 'X-Argus': 'argus-value' })
    if (address.startsWith('https://cdn.example.test')) return cdn(address, options)
    if (address.includes('/multi_video_model/')) {
      return Response.json({ code: 0, data: { [vid]: { video_model: JSON.stringify(model) } } })
    }
    if (address.includes('/multi_video_detail/')) {
      return Response.json({ code: 0, data: { 42: { video_data: {
        series_title: '示例剧',
        video_list: [{ vid_index: 1, vid, title: '第一集' }],
      } } } })
    }
    return Response.json({ code: 0, data: { video_data: [], has_more: false } })
  }
}

const request = (headers = {}) => new Request('http://127.0.0.1' + hongguoMediaPath + '?vid=' + vid + '&q=best', { headers })

test('the media route answers a range request with decrypted media', async () => {
  const fixture = buildCencMp4({ count: 4 })
  const hongguo = createHongguo({ dataDir, signer, fetchImpl: upstreamFor(fixture) })
  const response = await hongguo.media(request({ range: 'bytes=0-' }))
  assert.equal(response.status, 206)
  assert.equal(response.headers.get('accept-ranges'), 'bytes')
  assert.match(response.headers.get('content-range'), /^bytes 0-.*\/[0-9]+$/)
  const body = Buffer.from(await response.arrayBuffer())
  assert.equal(body.length, fixture.file.length)
  assert.deepEqual(body.subarray(fixture.mdatStart + 8), Buffer.concat(fixture.samples))
  assert.equal(body.includes('encv'), false)
})

test('one open-ended MP4 request serves decrypted data through the last frame', async () => {
  const fixture = buildCencMp4({ count: 32, extraPayloadBytes: 128 * 1024 })
  const calls = []
  const hongguo = createHongguo({ dataDir, signer, fetchImpl: upstreamFor(fixture, calls) })
  const end = fixture.file.length
  const samples = Buffer.concat(fixture.samples)
  const expected = Buffer.concat([fixture.file.subarray(0, fixture.mdatStart + 8), samples])
  const sampleStart = fixture.mdatStart + 8
  for (const [header, start, stop] of [
    ['bytes=0-', 0, end],
    [`bytes=${sampleStart + 7}-${end - 12}`, sampleStart + 7, end - 11],
    [`bytes=-${end - sampleStart - 8}`, sampleStart + 8, end],
    [null, 0, end],
  ]) {
    const response = await hongguo.media(request(header ? { range: header } : {}))
    assert.equal(response.status, header ? 206 : 200)
    const body = Buffer.from(await response.arrayBuffer())
    assert.equal(body.length, stop - start)
    assert.equal(response.headers.get('content-range'), header ? `bytes ${start}-${stop - 1}/${end}` : null)
    assert.equal(Number(response.headers.get('content-length')), body.length)
    assert.deepEqual(body.subarray(Math.max(0, sampleStart - start)), expected.subarray(Math.max(start, sampleStart), stop))
  }
  for (const { range } of calls.filter(call => call.range)) {
    const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(range)
    assert.ok(Number(end) - Number(start) + 1 <= 3 * 1024 * 1024)
  }
})

test('a shortened CDN chunk errors the media stream instead of ending it successfully', async () => {
  const fixture = buildCencMp4({ count: 12, extraPayloadBytes: 128 * 1024 })
  const upstream = upstreamFor(fixture)
  let shortened = false
  const hongguo = createHongguo({ dataDir, signer, async fetchImpl(url, options) {
    const response = await upstream(url, options)
    if (!options.headers?.range?.startsWith('bytes=1048576-')) return response
    const bytes = Buffer.from(await response.arrayBuffer())
    shortened = true
    return new Response(bytes.subarray(0, bytes.length - 1), { status: 206, headers: response.headers })
  } })
  const response = await hongguo.media(request({ range: 'bytes=0-' }))
  assert.equal(response.status, 206)
  await assert.rejects(response.arrayBuffer(), { code: 'hongguoGateway' })
  assert.equal(shortened, true)
})

test('HEAD reports the source length without a body', async () => {
  const fixture = buildCencMp4({ count: 2 })
  const hongguo = createHongguo({ dataDir, signer, fetchImpl: upstreamFor(fixture) })
  const response = await hongguo.media(new Request('http://127.0.0.1' + hongguoMediaPath + '?vid=' + vid, { method: 'HEAD' }))
  assert.equal(response.status, 200)
  assert.equal(Number(response.headers.get('content-length')), fixture.file.length)
  assert.equal(await response.text(), '')
})

test('a refused upstream surfaces as a readable media error', async () => {
  const fixture = buildCencMp4({ count: 2 })
  const hongguo = createHongguo({
    dataDir,
    signer,
    fetchImpl: async (url, options) => {
      if (String(url).startsWith('http://sign.test')) return Response.json({ 'X-Argus': 'argus-value' })
      return new Response('', { status: 200 })
    },
  })
  const response = await hongguo.media(request({ range: 'bytes=0-' }))
  assert.equal(response.status, 502)
  assert.equal(await response.text(), 'hongguoLoginRequired')
})

test('an empty playback model for a signed-in account does not ask the user to sign in again', async t => {
  const accountDir = mkdtempSync(join(tmpdir(), 'djp-playback-account-'))
  t.after(() => rmSync(accountDir, { recursive: true, force: true }))
  createAccount({ dataDir: accountDir }).save({ cookie: 'sessionid=qr-fixture', uid: '42' })
  const upstream = upstreamFor(buildCencMp4({ count: 2 }))
  let status = 200
  const hongguo = createHongguo({
    dataDir: accountDir,
    signer,
    async fetchImpl(url, options) {
      if (String(url).includes('/multi_video_model/')) {
        assert.equal(options.headers.cookie, 'sessionid=qr-fixture')
        return new Response(null, { status })
      }
      return upstream(url, options)
    },
  })
  const play = () => hongguo.query({ operation: 'play', id: '42', episode: 1 })
  await assert.rejects(play(), { code: 'hongguoPlaybackUnavailable' })
  assert.equal(await (await hongguo.media(request())).text(), 'hongguoPlaybackUnavailable')
  assert.equal((await hongguo.query({ operation: 'account' })).loggedIn, true)

  status = 401
  await assert.rejects(play(), { code: 'hongguoSessionExpired' })
})

test('the source operations expose catalog, episodes and a playable address', async () => {
  const fixture = buildCencMp4({ count: 2 })
  const hongguo = createHongguo({ dataDir, signer, fetchImpl: upstreamFor(fixture) })
  assert.deepEqual(await hongguo.query({ operation: 'catalog', page: 1 }), { items: [], hasMore: false })
  const episodes = await hongguo.query({ operation: 'episodes', id: '42' })
  assert.deepEqual(episodes, [{ number: 1, title: '第一集' }])
  const play = await hongguo.query({ operation: 'play', id: '42', episode: 1 })
  assert.equal(play.kind, 'video')
  assert.equal(play.quality, '720p')
  assert.deepEqual(play.qualities, ['720p'])
  assert.match(play.url, /^\/api\/djplayer\/media\?ticket=[a-f0-9-]{36}$/)
  assert.equal((await hongguo.media(new Request('http://127.0.0.1' + play.url, { headers: { range: 'bytes=0-31' } }))).status, 206)
  await assert.rejects(hongguo.query({ operation: 'play', id: '42', episode: 1, codecs: ['av1'] }), { code: 'hongguoCodecUnsupported' })
  await assert.rejects(hongguo.query({ operation: 'play', id: '42', episode: 9 }), { message: 'hongguoEpisodeMissing' })
})

test('desktop media serves ticketed ranges over loopback with a content length', async t => {
  const fixture = buildCencMp4({ count: 4 })
  const hongguo = createHongguo({ dataDir, signer, fetchImpl: upstreamFor(fixture) })
  const desktop = createDesktopMedia(hongguo.media)
  t.after(() => desktop.dispose())
  const play = await hongguo.query({ operation: 'play', id: '42', episode: 1 })
  const [address, same] = await Promise.all([desktop.url(play.url), desktop.url(play.url)])
  assert.equal(address, same)
  assert.equal(new URL(address).hostname, '127.0.0.1')
  const origin = 'dsh-app://app'
  const offset = fixture.mdatStart + 13
  const response = await fetch(address, { headers: { origin, range: `bytes=${offset}-` } })
  assert.equal(response.status, 206)
  assert.equal(response.headers.get('access-control-allow-origin'), origin)
  assert.equal(response.headers.get('content-range'), `bytes ${offset}-${fixture.file.length - 1}/${fixture.file.length}`)
  assert.equal(Number(response.headers.get('content-length')), fixture.file.length - offset)
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.concat(fixture.samples).subarray(5))

  assert.equal((await fetch(address, { headers: { origin: 'https://example.test' } })).status, 403)
  const unticketed = new URL(hongguoMediaPath + '?vid=' + vid, address)
  assert.equal((await fetch(unticketed, { headers: { origin } })).status, 404)
  const unknown = new URL(hongguoMediaPath + '?ticket=00000000-0000-0000-0000-000000000000', address)
  assert.equal((await fetch(unknown, { headers: { origin } })).status, 410)
  desktop.dispose()
  assert.equal(await desktop.url(play.url), undefined)
})

test('playback tickets stay pinned when a different rendition is selected', async () => {
  const hd = buildCencMp4({ count: 5 })
  const sd = buildCencMp4({ count: 2 })
  const upstream = upstreamFor(hd)
  const model = { video_list: [
    { main_url: 'https://cdn.example.test/1080.mp4', video_meta: { definition: '1080p', codec_type: 'h264' }, encrypt_info: { spade_a: spade.toString('base64') } },
    { main_url: 'https://cdn.example.test/540.mp4', video_meta: { definition: '540p', codec_type: 'bytevc1' }, encrypt_info: { spade_a: spade.toString('base64') } },
  ] }
  const source = createHongguo({ dataDir, signer, async fetchImpl(url, options) {
    if (String(url).includes('/multi_video_model/')) return Response.json({ code: 0, data: { [vid]: { video_model: model } } })
    if (String(url).endsWith('/540.mp4')) return rangeFetch(sd.file)(url, options)
    return upstream(url, options)
  } })
  const choose = quality => source.query({ operation: 'play', id: '42', episode: 1, quality, codecs: ['avc', 'hevc'] })
  const first = await choose('best')
  const second = await choose('540p')
  assert.deepEqual(second.qualities, ['1080p', '540p'])
  assert.equal(second.quality, '540p')
  for (const [selection, fixture] of [[second, sd], [first, hd]]) {
    const response = await source.media(new Request('http://127.0.0.1' + selection.url, { method: 'HEAD' }))
    assert.equal(Number(response.headers.get('content-length')), fixture.file.length)
  }
})

test('discovery deduplicates hot and new releases without substituting hot rows for missing new titles', async () => {
  const row = series_id => ({ series_id, title: `剧 ${series_id}`, tags: ['重生'] })
  const source = createHongguo({ dataDir, signer, async fetchImpl(url, options) {
    const { select_items } = JSON.parse(options.body)
    const hot = select_items.sort[0] === 'hot_score'
    const rows = hot ? ['1', '2', '3', '4', '5', '6'] : ['1', '7']
    return Response.json({ code: 0, data: { video_data: rows.map(row), has_more: false } })
  } })
  const { sections, items } = await source.query({ operation: 'catalog', mode: 'discover' })
  assert.deepEqual(sections.map(({ key, ids }) => [key, ids]), [['hot', ['1', '2', '3', '4']], ['new', ['7']], ['topic', ['5', '6']]])
  assert.equal(new Set(items.map(item => item.id)).size, items.length)
})

test('explore takes filters from the selected genre and continues from the actual number of upstream rows', async () => {
  const source = createHongguo({ dataDir, signer, async fetchImpl(url, options) {
    assert.equal(new URL(url).pathname, '/reading/distribution/category/landpage/v')
    const body = JSON.parse(options.body)
    assert.equal(body.req_scene, 'ai_series')
    if (body.need_selector_panel) return Response.json({ code: 0, data: { selector_rows: [{ type: 'category_dim_theme',
      items: [{ selector_item_id: 'cate_1', show_name: '都市' }] }] } })
    assert.deepEqual(body.select_items.category_dim_theme, ['cate_1'])
    assert.deepEqual(body.select_items.genre, ['ai_series'])
    if (body.offset) assert.deepEqual([body.offset, body.filter_ids], [2, '1,2'])
    const ids = body.offset ? ['3'] : ['1', '2']
    return Response.json({ code: 0, data: { video_data: ids.map(series_id => ({ series_id, title: `剧 ${series_id}` })), has_more: !body.offset } })
  } })
  const params = { operation: 'catalog', mode: 'browse', genre: 'ai_series', filters: { theme: 'cate_1' } }
  const first = await source.query(params)
  assert.equal(first.items.length, 2)
  const second = await source.query({ ...params, page: 2, cursor: first.cursor })
  assert.deepEqual(second.items.map(item => item.id), ['3'])
  assert.equal(second.hasMore, false)
  await assert.rejects(source.query({ ...params, genre: 'short_play', cursor: first.cursor }), { code: 'hongguoCatalogExpired' })
  await assert.rejects(source.query({ ...params, filters: { theme: 'cate_missing' } }), { code: 'hongguoFiltersChanged' })
})

test('recommendations use an advancing offset even when the feeder omits additional batches', async () => {
  const accountDir = mkdtempSync(join(tmpdir(), 'djp-feed-'))
  const source = createHongguo({ dataDir: accountDir, signer, env: { HONGGUO_COOKIE: 'sessionid=fixture' }, async fetchImpl(url) {
    const address = new URL(url)
    assert.equal(address.pathname, '/reading/bookapi/bookmall/tab/v')
    const offset = Number(address.searchParams.get('offset'))
    if (offset) assert.equal(address.searchParams.get('session_id'), 'internal-feed-key')
    return Response.json({ code: 0, data: { tab_item: [{ session_id: 'internal-feed-key', next_offset: offset + 1,
      has_more: false, cell_data: [{ cell_data: [{ video_data: [{ series_id: String(offset + 1), title: '推荐作品' }] }] }] }] } })
  } })
  try {
    const params = { operation: 'catalog', mode: 'recommend' }
    const first = await source.query(params)
    assert.equal(first.hasMore, true)
    assert.ok(!JSON.stringify(first).includes('internal-feed-key'))
    const second = await source.query({ ...params, page: 2, cursor: first.cursor })
    assert.equal(second.items[0].id, '2')
    await source.query({ operation: 'account-logout' })
    await assert.rejects(source.query({ ...params, cursor: first.cursor }), { code: 'hongguoCatalogExpired' })
  } finally {
    rmSync(accountDir, { recursive: true, force: true })
  }
})

test('the account operations log in, persist and sign out', async () => {
  const calls = []
  const fetchImpl = async (url, options = {}) => {
    const address = String(url)
    if (address.startsWith('http://sign.test')) return Response.json({ 'X-Argus': 'argus-value' })
    calls.push(address)
    if (address.includes('/passport/mobile/send_code/')) {
      return Response.json({ message: 'success', data: { retry_time: 60 } })
    }
    if (address.includes('/passport/mobile/sms_login/')) {
      const headers = new Headers({ 'content-type': 'application/json', 'set-cookie': 'sid_guard=s1; Path=/' })
      return new Response(JSON.stringify({ message: 'success', data: { user_name: '阿果', user_id: 'u-1' } }), { headers })
    }
    if (address.includes('/reading/user/info/v')) {
      return Response.json({ code: 0, data: { user_name: '阿果', user_id: 'u-1' } })
    }
    return Response.json({ code: 0, data: {} })
  }
  const hongguo = createHongguo({ dataDir, signer, fetchImpl })
  assert.deepEqual(await hongguo.query({ operation: 'account' }), {
    loggedIn: false, userName: '', uid: '', mobile: '', savedAt: 0,
  })
  assert.equal((await hongguo.query({ operation: 'account-send-code', mobile: '13800138000' })).retryTime, 60)
  const result = await hongguo.query({ operation: 'account-login', mobile: '13800138000', code: '123456' })
  assert.equal(result.mfaRequired, false)
  assert.equal(result.account.loggedIn, true)
  assert.equal(result.account.userName, '阿果')
  assert.equal(result.account.mobile, '138****8000')
  assert.equal(calls.some(address => address.includes('/passport/mobile/sms_login/')), true)
  const signed = await hongguo.query({ operation: 'account' })
  assert.equal(signed.loggedIn, true)
  assert.equal((await hongguo.query({ operation: 'account-logout' })).loggedIn, false)
})

test('invalid phone numbers never reach the passport edge', async () => {
  let called = false
  const hongguo = createHongguo({
    dataDir,
    signer,
    fetchImpl: async url => {
      if (String(url).startsWith('http://sign.test')) return Response.json({ 'X-Argus': 'a' })
      called = true
      return Response.json({})
    },
  })
  await assert.rejects(hongguo.query({ operation: 'account-send-code', mobile: '123' }), { message: 'hongguoMobileInvalid' })
  await assert.rejects(hongguo.query({ operation: 'account-login', mobile: '13800138000', code: '1' }), { message: 'hongguoCodeInvalid' })
  assert.equal(called, false)
})
