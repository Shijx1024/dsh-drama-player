import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import { createHongguoApi, HongguoError, normalizeTracks, pickTrack } from '../src/hongguo/api.js'
import { createSigner } from '../src/hongguo/signer.js'

const signerFor = fetchImpl => createSigner({ endpoint: 'http://sign.test', fetchImpl })

function upstream({ body, status = 200, inspect } = {}) {
  return async (url, options = {}) => {
    if (String(url).startsWith('http://sign.test')) {
      return Response.json({ 'X-Argus': 'argus-value', 'X-Gorgon': 'gorgon-value', 'X-Khronos': '1' })
    }
    inspect?.(String(url), options)
    if (body === undefined) return new Response('', { status })
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
  }
}

const catalogRow = {
  series_id: '7713094775829711897', title: '原配的清算', episode_cnt: 32,
  cover: 'https://p3.example.test/a.image', vid: '7713096588528208921',
}

test('the catalog uses the guest landpage endpoint with pagination and a signature', async t => {
  let seen
  const mock = upstream({
    body: { code: 0, data: { video_data: [catalogRow], has_more: true } },
    inspect: (url, options) => { seen = { url, options } },
  })
  const api = createHongguoApi({ signer: signerFor(mock), fetchImpl: mock })
  const page = await api.catalog({ page: 3 })
  assert.deepEqual(page.items, [{
    id: '7713094775829711897', title: '原配的清算', episodeCount: 32,
    cover: 'https://p3.example.test/a.image', vid: '7713096588528208921',
  }])
  assert.equal(page.hasMore, true)
  const url = new URL(seen.url)
  assert.equal(url.host, 'api5-normal-sinfonlineb.fqnovel.com')
  assert.equal(url.pathname, '/reading/distribution/category/landpage/v')
  assert.match(url.searchParams.get('_rticket'), /^[0-9]+$/)
  assert.equal(seen.options.method, 'POST')
  const headers = seen.options.headers
  assert.equal(headers['X-Argus'], 'argus-value')
  assert.equal(headers['x-tt-store-region'], 'cn')
  assert.match(headers['x-ss-stub'], /^[0-9A-F]{32}$/)
  const body = JSON.parse(seen.options.body)
  assert.deepEqual(body.select_items.genre, ['short_play'])
  assert.equal(body.limit, 12)
  assert.equal(body.offset, 24)
})

test('search switches to the tab endpoint and maps drama cells', async t => {
  let seen
  const mock = upstream({
    body: { code: 0, search_tabs: [{ data: [{
      book_id: '7638207474180312089',
      search_high_light: { title: { text: '<em>极品</em>皇太子' } },
      video_detail: { episode_cnt: 81, series_title: 'fallback' },
    }] }] },
    inspect: url => { seen = String(url) },
  })
  const api = createHongguoApi({ signer: signerFor(mock), fetchImpl: mock })
  const page = await api.catalog({ page: 1, query: '极品' })
  assert.deepEqual(page.items, [{ id: '7638207474180312089', title: '极品皇太子', episodeCount: 81, cover: '' }])
  const url = new URL(seen)
  assert.equal(url.pathname, '/reading/bookapi/search/tab/v')
  assert.equal(url.searchParams.get('query'), '极品')
})

test('an empty upstream body is reported as a refusal, not as empty data', async () => {
  const mock = upstream({ body: undefined })
  const api = createHongguoApi({ signer: signerFor(mock), fetchImpl: mock })
  await assert.rejects(api.catalog({ page: 1 }), error => error instanceof HongguoError && error.code === 'hongguoLoginRequired')
})

test('upstream error codes surface as gateway or refusal errors', async () => {
  const gatewayMock = upstream({ body: { code: 110001, message: 'x' } })
  const gateway = createHongguoApi({ signer: signerFor(gatewayMock), fetchImpl: gatewayMock })
  await assert.rejects(gateway.catalog({ page: 1 }), { message: 'hongguoGateway' })
  const deniedMock = upstream({ body: { code: 401 } })
  const denied = createHongguoApi({ signer: signerFor(deniedMock), fetchImpl: deniedMock })
  await assert.rejects(denied.catalog({ page: 1 }), { message: 'hongguoLoginRequired' })
})

test('a signed-in session turns an empty body into an expiry, not a login prompt', async () => {
  const mock = upstream({ body: undefined })
  const api = createHongguoApi({
    signer: signerFor(mock), fetchImpl: mock,
    session: () => ({ cookie: 'sid_guard=1' }),
  })
  await assert.rejects(api.catalog({ page: 1 }), error => error instanceof HongguoError && error.code === 'hongguoSessionExpired')
})

test('a missing signer is reported before any upstream call', async () => {
  const api = createHongguoApi({
    signer: createSigner({ endpoint: '' , fetchImpl: async () => assert.fail('no upstream call') }),
    fetchImpl: async () => assert.fail('no upstream call'),
  })
  await assert.rejects(api.catalog({ page: 1 }), { message: 'hongguoSignerMissing' })
})

test('episodes keep the upstream order and require a media id per episode', async t => {
  const mock = upstream({ body: { code: 0, data: { 42: { video_data: {
      series_title: '示例剧',
      video_list: [
        { vid_index: 2, vid: '222', title: '第二集' },
        { vid_index: 1, vid: '111', title: '第一集' },
        { vid_index: 3, title: '缺 vid' },
      ],
    } } } } })
  const api = createHongguoApi({ signer: signerFor(mock), fetchImpl: mock })
  const result = await api.episodes('42')
  assert.equal(result.title, '示例剧')
  assert.deepEqual(result.episodes.map(entry => entry.number), [1, 2])
  assert.equal(result.episodes[0].vid, '111')

  const brokenMock = upstream({ body: { code: 0, data: {} } })
  const broken = createHongguoApi({ signer: signerFor(brokenMock), fetchImpl: brokenMock })
  await assert.rejects(broken.episodes('42'), { message: 'hongguoChanged' })
})

test('tracks decode base64 media urls and cache per video id', async () => {
  let calls = 0
  const model = { video_list: [
    { main_url: Buffer.from('https://cdn.example.test/1080.mp4').toString('base64'),
      video_meta: { definition: '1080p', size: 900, vwidth: 1080, vheight: 1920, codec_type: 'h265' },
      encrypt_info: { encrypt: true, spade_a: 'spade-1080' } },
    { main_url: Buffer.from('https://cdn.example.test/720.mp4').toString('base64'),
      video_meta: { definition: '720p', size: 400, vwidth: 720, vheight: 1280, codec_type: 'h264' },
      encrypt_info: { encrypt: true, spade_a: 'spade-720' } },
  ] }
  const mock = async (url, options) => {
    if (String(url).startsWith('http://sign.test')) return Response.json({ 'X-Argus': 'argus-value' })
    calls += 1
    return Response.json({ code: 0, data: { 777: { video_model: JSON.stringify(model) } } })
  }
  const api = createHongguoApi({ signer: signerFor(mock), fetchImpl: mock })
  const tracks = await api.tracks('777')
  assert.equal(tracks.length, 2)
  assert.equal(tracks[0].url, 'https://cdn.example.test/1080.mp4')
  assert.equal(tracks[0].encrypted, true)
  assert.equal(tracks[0].spade, 'spade-1080')
  assert.equal(pickTrack(tracks).url, 'https://cdn.example.test/720.mp4')
  await api.tracks('777')
  assert.equal(calls, 1)
})

test('track selection prefers h264 at the highest resolution', () => {
  const base = { backup: null, encrypted: false, spade: '', size: 100 }
  const tracks = [
    { ...base, url: 'https://x/1080h265.mp4', codec: 'h264', width: 1080, height: 1920 },
    { ...base, url: 'https://x/720h264.mp4', codec: 'h264', width: 720, height: 1280 },
    { ...base, url: 'https://x/1080hevc.mp4', codec: 'h265', width: 1080, height: 1920 },
  ]
  assert.equal(pickTrack(tracks).url, 'https://x/1080h265.mp4')
  assert.equal(pickTrack(tracks, '720p').url, 'https://x/720h264.mp4')
  assert.equal(pickTrack([tracks[2]]).url, 'https://x/1080hevc.mp4')
  assert.throws(() => pickTrack([]), { message: 'hongguoNoStream' })
})

test('the player signs the compressed model request and accepts only the requested video', async () => {
  const model = { video_list: { rendition: { main_url: 'https://media.example.test/720.mp4' } } }
  let signed
  let actualVid = '42'
  const api = createHongguoApi({
    signer: { async sign(url, headers, body) {
      signed = { url, stub: headers['x-ss-stub'], body }
      return { 'X-Argus': 'signed' }
    } },
    async fetchImpl(url, options) {
      const address = new URL(url)
      assert.equal(address.pathname, '/novel/player/multi_video_model/player/v1')
      assert.equal(address.searchParams.get('manifest_version_code'), address.searchParams.get('version_code'))
      assert.equal(options.headers['content-encoding'], 'gzip')
      assert.equal(signed.url, url)
      assert.equal(signed.body, options.body)
      assert.equal(signed.stub, createHash('md5').update(options.body).digest('hex').toUpperCase())
      const data = JSON.parse(gunzipSync(options.body))
      assert.deepEqual(data.mixed_video_id_map, { 1004: ['42'] })
      assert.equal(data.dr_scene, 'player')
      return Response.json({ code: 0, data: { 1004: { [actualVid]: { video_model: model } } } })
    },
  })
  assert.equal((await api.tracks('42'))[0].url, 'https://media.example.test/720.mp4')
  api.invalidate('42')
  actualVid = '43'
  await assert.rejects(api.tracks('42'), { code: 'hongguoNoStream' })
})

test('normalizeTracks rejects shapes it cannot read', () => {
  assert.throws(() => normalizeTracks({ nothing: true }), { message: 'hongguoChanged' })
  assert.deepEqual(normalizeTracks({ video_list: [{ main_url: 'file:///etc/passwd' }] }), [])
})
