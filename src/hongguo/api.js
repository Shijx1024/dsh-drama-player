// Ported from hongguo-desktop-mac/backend/hongguo.py (revision 21fd193):
// build_url, _api_once, api, search/_parse_search_cell, latest, get_episodes,
// video_model_tracks and get_video_tracks.
import { createHash, randomUUID } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { guestHeaders, guestHost, guestQuery } from './config.js'

const maxCoverBytes = 4 * 1024 * 1024
const listSize = 12
export const genres = ['short_play', 'comic_series', 'ai_series']
export const catalogSorts = ['online_time', 'hot_score', 'hot_collect']
export const filterDimensions = { theme: 'category_dim_theme', setting: 'category_dim_role', background: 'category_dim_epoch' }
const categoryPath = '/reading/distribution/category/landpage/v'
// Hosts the upstream catalog serves covers from; anything else is refused so a
// compromised response cannot turn this proxy into an internal fetcher.
const coverHosts = ['fqnovelpic.com', 'byteimg.com', 'qznovelvod.com', 'douyinpic.com', 'pstatp.com']

export class HongguoError extends Error {
  constructor(code, detail) {
    super(code)
    this.code = code
    this.detail = detail
  }
}

function stub(body) {
  return createHash('md5').update(body).digest('hex').toUpperCase()
}

/** main_url may be an absolute URL or base64 of one. */
function mediaAddress(value) {
  if (typeof value !== 'string' || !value) return null
  let candidate = value
  if (!value.startsWith('http://') && !value.startsWith('https://')) {
    try {
      candidate = Buffer.from(value, 'base64').toString('utf8')
    } catch {
      return null
    }
  }
  if (!URL.canParse(candidate)) return null
  const url = new URL(candidate)
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null
  return url.href
}

function normalizeTrack(track) {
  const meta = track?.video_meta && typeof track.video_meta === 'object' ? track.video_meta : {}
  const encrypt = track?.encrypt_info && typeof track.encrypt_info === 'object' ? track.encrypt_info : {}
  const url = mediaAddress(track?.main_url)
  if (!url) return null
  const width = Number(meta.vwidth ?? track?.vwidth ?? 0) || 0
  const height = Number(meta.vheight ?? track?.vheight ?? 0) || 0
  return {
    url,
    backup: mediaAddress(track?.backup_url),
    definition: typeof meta.definition === 'string' ? meta.definition.trim().toLowerCase() : '',
    codec: String(meta.codec_type ?? track?.codec_type ?? '').toLowerCase(),
    width,
    height,
    size: Number(meta.size ?? track?.size ?? 0) || 0,
    encrypted: Boolean(encrypt.encrypt ?? track?.encrypt),
    spade: typeof encrypt.spade_a === 'string' ? encrypt.spade_a
      : typeof track?.spade_a === 'string' ? track.spade_a : '',
  }
}

export function normalizeTracks(model) {
  const parsed = typeof model === 'string' ? JSON.parse(model) : model
  const entries = Array.isArray(parsed) ? parsed : parsed?.video_list
  if (!entries || typeof entries !== 'object') throw new HongguoError('hongguoChanged')
  return Object.values(entries).map(normalizeTrack).filter(Boolean)
}

export function resolution(track) {
  if (track.width && track.height) return Math.min(track.width, track.height)
  const match = /^([0-9]{3,4})p?$/.exec(track.definition)
  return match ? Number(match[1]) : 0
}

const h264 = track => /264|avc/.test(track.codec)

export function trackCodec(track) {
  if (h264(track)) return 'avc'
  if (/265|hevc|hvc1|hev1|bytevc1/.test(track.codec)) return 'hevc'
  if (/av1|av01/.test(track.codec)) return 'av1'
  if (/266|vvc|bytevc2/.test(track.codec)) return 'vvc'
  return ''
}

/**
 * Pick a playable track: browsers decode H.264 without extra codecs, so an
 * H.264 rendition wins over a larger HEVC one. Resolution beats byte size.
 */
export function pickTrack(tracks, quality = 'best') {
  const candidates = tracks.filter(track => track?.url)
  if (!candidates.length) throw new HongguoError('hongguoNoStream')
  const rank = (left, right) => resolution(right) - resolution(left) || right.size - left.size
  const playable = candidates.filter(h264)
  const pool = playable.length ? playable : candidates
  if (/^[0-9]{3,4}p?$/.test(quality)) {
    const wanted = Number(quality.replace(/\D/g, ''))
    const prefer = (left, right) => resolution(right) - resolution(left) || Number(h264(right)) - Number(h264(left)) || rank(left, right)
    const known = candidates.filter(track => resolution(track) > 0)
    const lower = known.filter(track => resolution(track) <= wanted).sort(prefer)
    if (known.length) return lower[0] ?? known.sort((left, right) => resolution(left) - resolution(right) || prefer(left, right))[0]
  }
  return pool.sort(rank)[0]
}

function episodeCells(data) {
  const cells = []
  for (const tab of data?.search_tabs ?? []) {
    if (!Array.isArray(tab?.data)) continue
    for (const cell of tab.data) {
      const detail = cell?.video_detail ?? {}
      const inner = Array.isArray(cell?.video_data) ? cell.video_data[0]?.video_detail ?? {} : cell?.video_data?.video_detail ?? {}
      const id = cell?.book_id ?? cell?.search_result_id
      if (!id) continue
      const count = detail.episode_cnt ?? inner.episode_cnt ?? 0
      if (!count) continue
      const rawTitle = cell?.search_high_light?.title?.text ?? detail.series_title ?? inner.series_title ?? ''
      cells.push({
        id: String(id),
        title: String(rawTitle).replace(/<[^>]+>/g, '').trim().slice(0, 160),
        episodeCount: Number(count) || 0,
        cover: cell?.video_data?.cover ?? inner.series_cover ?? '',
      })
    }
    break
  }
  return cells
}

function browseCells(rows, includeTags = false) {
  if (!Array.isArray(rows)) return []
  const seen = new Set()
  return rows.flatMap(row => {
    const id = row?.series_id ?? row?.book_id
    const title = String(row?.title ?? row?.book_name ?? '').trim().slice(0, 160)
    if (!id || !title || seen.has(String(id))) return []
    seen.add(String(id))
    const tags = includeTags ? [...new Set([
      ...(Array.isArray(row.tags) ? row.tags : []),
      ...[...String(row.category_schema ?? '').matchAll(/"name"\s*:\s*"([^"\\]{1,80})"/g)].map(match => match[1]),
    ].filter(tag => typeof tag === 'string' && tag.trim() && tag.length <= 80))].slice(0, 8) : []
    return [{
      id: String(id),
      title,
      episodeCount: Number(row?.episode_cnt) || 0,
      cover: typeof row?.cover === 'string' ? row.cover : '',
      vid: row?.vid ? String(row.vid) : '',
      ...(includeTags && { tags }),
    }]
  })
}

const browseBody = (offset, limit, genre, sort, { filters = {}, seen = [], selector = false } = {}) => ({
  filter_ids: seen.join(','),
  req_scene: genre === 'short_play' ? 'default' : genre,
  offset,
  need_selector_panel: selector,
  limit,
  select_items: {
    online_time: [], gender: [],
    genre: [genre], sort: selector ? [] : [sort],
    ...Object.fromEntries(Object.entries(filterDimensions).map(([key, dimension]) => [dimension, filters[key] ? [filters[key]] : []])),
  },
  session_id: '',
  req_type: selector ? 'default' : 'only_content',
  client_req_type: 3,
})

const detailBody = seriesId => ({
  biz_param: {
    detail_page_version: 0, disable_digg_stat: false, disable_video_relate_book: false,
    image_shrink_datas_str: '', need_all_video_definition: false, need_mp4_align: false,
    screen_width_px: '900', source: 7, use_os_player: false, use_server_dns: false,
  },
  series_id: seriesId,
})

const videoModelPath = '/novel/player/multi_video_model/player/v1'
const modelBody = vid => ({
  biz_param: {
    detail_page_version: 0, device_level: 3, disable_digg_stat: false, disable_video_relate_book: false,
    need_all_video_definition: true, need_mp4_align: false, use_os_player: false,
    use_server_dns: false, video_platform: 1024,
  },
  dr_scene: 'player',
  mixed_video_id_map: { 1004: [vid] },
})

function findVideoModel(data, vid) {
  if (!data || typeof data !== 'object') return undefined
  const model = data[vid]?.video_model
  if (model) return model
  for (const branch of Object.values(data)) {
    const model = findVideoModel(branch, vid)
    if (model) return model
  }
}

const guestAccount = {}

export function createHongguoApi({
  signer, fetchImpl = fetch, host = guestHost, baseQuery = guestQuery,
  headers = guestHeaders, session = () => guestAccount, now = Date.now, trackTtlMs = 30 * 60 * 1000,
} = {}) {
  const tracks = new Map()
  const episodesCache = new Map()
  const selectorCache = new Map()
  const covers = new Map()
  let trackAccount
  const { cookie: defaultCookie, 'x-tt-token': defaultToken, ...requestHeaders } = headers

  function url(path, extra) {
    const query = new URLSearchParams({ ...baseQuery, ...extra })
    if (path.startsWith('/novel/player/') && !query.get('manifest_version_code')) {
      query.set('manifest_version_code', query.get('version_code'))
    }
    query.set('_rticket', String(now()))
    return 'https://' + host + path + '?' + query
  }

  async function once(method, path, { body, query, credentials, signal } = {}) {
    signal?.throwIfAborted()
    const address = url(path, query)
    const account = credentials ?? session() ?? {}
    const cookie = account.cookie || (credentials === undefined ? defaultCookie : '')
    const token = account.token || (credentials === undefined ? defaultToken : '')
    const outgoing = { ...requestHeaders, 'content-type': 'application/json; charset=utf-8' }
    if (cookie) outgoing.cookie = cookie
    if (token) outgoing['x-tt-token'] = token
    const deny = () => new HongguoError(cookie || token ? 'hongguoSessionExpired' : 'hongguoLoginRequired')
    let payload
    if (body !== undefined) {
      payload = Buffer.from(JSON.stringify(body), 'utf8')
      if (path.startsWith('/novel/player/')) {
        payload = gzipSync(payload)
        outgoing['content-encoding'] = 'gzip'
      }
      outgoing['x-ss-stub'] = stub(payload)
    }
    let signature
    try {
      signature = await signer.sign(address, outgoing, payload)
    } catch {
      throw new HongguoError('hongguoSignerMissing')
    }
    signal?.throwIfAborted()
    Object.assign(outgoing, signature)
    let response
    try {
      response = await fetchImpl(address, { method, headers: outgoing, body: payload, redirect: 'error', signal })
    } catch (error) {
      signal?.throwIfAborted()
      const code = error?.cause?.code ?? error?.code
      if (error?.name === 'TimeoutError' || code === 'ETIMEDOUT') throw new HongguoError('hongguoTimeout')
      if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') throw new HongguoError('hongguoDns')
      throw new HongguoError('hongguoUnavailable')
    }
    if (response.status === 401 || response.status === 403) throw deny()
    if (!response.ok) throw new HongguoError('hongguoGateway')
    const text = await response.text()
    if (!text) {
      // A signed-in account can read its profile while this endpoint returns
      // an empty 200, so the playback response cannot prove session expiry.
      if (path === videoModelPath && (cookie || token)) throw new HongguoError('hongguoPlaybackUnavailable')
      throw deny()
    }
    let parsed
    try {
      parsed = JSON.parse(text)
    } catch {
      throw new HongguoError('hongguoGateway')
    }
    const code = parsed?.code
    if (code === 401 || code === 403 || code === 8 || code === 1001) throw deny()
    if (code !== 0 && code !== '0' && code !== undefined && code !== null) throw new HongguoError('hongguoGateway')
    return parsed
  }

  async function attempt(method, path, options) {
    try {
      return await once(method, path, options)
    } catch (error) {
      if (error.code !== 'hongguoUnavailable') throw error
      await new Promise(resolve => setTimeout(resolve, 700))
      return once(method, path, options)
    }
  }

  async function browse({ page = 1, genre = 'short_play', sort = 'online_time', filters, offset = (page - 1) * listSize,
    seen = [], includeTags = false } = {}, signal) {
    const data = (await attempt('POST', categoryPath, { body: browseBody(offset, listSize, genre, sort, { filters, seen }), signal }))?.data
    if (!Array.isArray(data?.video_data)) throw new HongguoError('hongguoChanged')
    const excluded = new Set(seen)
    const items = browseCells(data.video_data, includeTags).filter(item => !excluded.has(item.id))
    return { items, hasMore: data.has_more !== false && items.length > 0, offset: offset + data.video_data.length,
      seen: [...seen, ...items.map(item => item.id)].slice(-300) }
  }

  return {
    /** Account profile; doubles as the session validity check after login. */
    async profile(credentials, signal) {
      const data = (await attempt('GET', '/reading/user/info/v', { credentials, signal }))?.data
      if (!data || typeof data !== 'object') throw new HongguoError('hongguoSessionExpired')
      const uid = String(data.user_id_str || data.user_id || data.uid || '')
      if (data.is_login === false || uid === '0' || uid === '-1' || !/^[A-Za-z0-9#_+./=-]{1,512}$/.test(uid)) {
        throw new HongguoError('hongguoSessionExpired')
      }
      return {
        userName: String(data.user_name ?? data.name ?? '').slice(0, 200),
        uid,
      }
    },

    async catalog({ page = 1, query = '', ...options } = {}, signal) {
      const keyword = query.trim()
      if (keyword) {
        const params = {
          query: keyword, tab_name: 'feed', search_source: '1',
          offset: String((page - 1) * listSize), count: '0', use_correct: 'true',
        }
        const data = await attempt('GET', '/reading/bookapi/search/tab/v', { query: params, signal })
        const items = episodeCells(data)
        return { items, hasMore: items.length >= listSize }
      }
      const result = await browse({ page, ...options }, signal)
      return { items: result.items, hasMore: result.hasMore }
    },

    browse,

    async filters(genre, signal) {
      const cached = selectorCache.get(genre)
      if (cached && cached.expires > now()) return cached.groups
      const { data } = await attempt('POST', categoryPath, { body: browseBody(0, 1, genre, 'online_time', { selector: true }), signal })
      if (!Array.isArray(data?.selector_rows)) throw new HongguoError('hongguoChanged')
      const groups = Object.entries(filterDimensions).flatMap(([key, dimension]) => {
        const row = data.selector_rows.find(row => row?.type === dimension)
        const options = new Map()
        for (const item of Array.isArray(row?.items) ? row.items.slice(0, 160) : []) {
          const id = item?.selector_item_id
          const name = typeof item?.show_name === 'string' ? item.show_name.trim() : ''
          if (typeof id === 'string' && /^[\w-]{1,80}$/.test(id) && name && name.length <= 80 && name !== '全部' && name !== '不限') options.set(id, { id, name })
        }
        return options.size ? [{ key, options: [...options.values()] }] : []
      })
      selectorCache.set(genre, { groups, expires: now() + 10 * 60 * 1000 })
      return groups
    },

    async rank(genre, board, { offset = 0, rankSession = randomUUID(), seen = [] } = {}, signal) {
      if (genre !== 'comic_series') return browse({ genre, sort: board === 'new' ? 'online_time' : 'hot_score', offset, seen }, signal)
      const query = { cell_id: '7470092475068071998', tab_type: '26', client_req_type: '2', client_template: '2',
        screen_width_px: '1350', selected_items: 'comic_series_rank',
        sub_selected_items: board === 'new' ? 'comic_series_new_rank' : 'comic_series_hot_play', session_uuid: rankSession,
        ...(offset && { offset: String(offset) }) }
      const page = (await attempt('GET', '/reading/bookapi/bookmall/cell/change/v', { query, signal }))?.data?.cell_view
      if (!Array.isArray(page?.cell_data)) throw new HongguoError('hongguoChanged')
      const excluded = new Set(seen)
      const items = browseCells(page.cell_data.flatMap(cell => cell?.video_data ?? [])).filter(item => !excluded.has(item.id))
      const next = Number(page.next_offset ?? offset + page.cell_data.length)
      return { items, offset: next, rankSession, seen: [...seen, ...items.map(item => item.id)].slice(-300),
        hasMore: items.length > 0 && Boolean(page.has_more) && Number.isSafeInteger(next) && next > offset }
    },

    async feed({ offset = 0, feedSession = '', seen = [] } = {}, signal) {
      const query = { tab_type: '26', tab_index: '0', offset: String(offset), stream_count: '20', client_req_type: '2',
        client_template: '2', screen_width_px: '1350', ...(feedSession && { session_id: feedSession }) }
      const tab = (await attempt('GET', '/reading/bookapi/bookmall/tab/v', { query, signal }))?.data?.tab_item?.[0]
      if (!Array.isArray(tab?.cell_data)) throw new HongguoError('hongguoChanged')
      const excluded = new Set(seen)
      const items = browseCells(tab.cell_data.flatMap(cell => Array.isArray(cell?.cell_data)
        ? cell.cell_data.flatMap(inner => inner?.video_data ?? []) : cell?.video_data ?? [])).filter(item => !excluded.has(item.id))
      const next = Number(tab.next_offset ?? offset + 1)
      return { items, offset: next, feedSession: String(tab.session_id || feedSession).slice(0, 512),
        seen: [...seen, ...items.map(item => item.id)].slice(-300),
        hasMore: items.length > 0 && Number.isSafeInteger(next) && next > offset && next <= 10000 }
    },

    async episodes(seriesId, { signal, refresh } = {}) {
      const account = session()
      const id = String(seriesId)
      const cached = episodesCache.get(id)
      if (!refresh && cached?.account === account && cached.expires > now()) return cached.result
      const data = (await attempt('POST', '/novel/player/multi_video_detail/v1/', {
        body: detailBody(id), signal,
      }))?.data?.[id]?.video_data
      if (!data || !Array.isArray(data.video_list)) throw new HongguoError('hongguoChanged')
      const episodes = data.video_list.flatMap(item => {
        const number = Number(item?.vid_index)
        const vid = item?.vid
        if (!Number.isSafeInteger(number) || number < 1 || typeof vid !== 'string') return []
        return [{ number, title: String(item?.title ?? '').slice(0, 60), vid }]
      })
      if (!episodes.length) throw new HongguoError('hongguoNoStream')
      const result = { title: String(data.series_title ?? seriesId), episodes: episodes.sort((a, b) => a.number - b.number) }
      if (session() === account) {
        episodesCache.delete(id)
        if (episodesCache.size >= 40) episodesCache.delete(episodesCache.keys().next().value)
        episodesCache.set(id, { account, expires: now() + 2 * 60 * 1000, result })
      }
      return result
    },

    /** Drop a cached video_model so the next call re-signs an expired CDN url. */
    invalidate(vid) {
      tracks.delete(String(vid))
    },

    async tracks(vid, signal) {
      const id = String(vid)
      const account = session()
      if (trackAccount !== account) {
        tracks.clear()
        trackAccount = account
      }
      const cached = tracks.get(id)
      if (cached && cached.expires > now()) return cached.tracks
      const data = (await attempt('POST', videoModelPath, { body: modelBody(id), signal }))?.data
      const model = findVideoModel(data, id)
      if (!model) throw new HongguoError('hongguoNoStream')
      const list = normalizeTracks(model)
      if (!list.length) throw new HongguoError('hongguoNoStream')
      if (session() === account) tracks.set(id, { tracks: list, expires: now() + trackTtlMs })
      return list
    },

    async cover(address) {
      const parsed = URL.canParse(address) ? new URL(address) : null
      const host = (parsed?.hostname ?? '').toLowerCase()
      if (parsed?.protocol !== 'https:' || parsed.username || parsed.password
          || !coverHosts.some(name => host === name || host.endsWith('.' + name))) {
        throw new HongguoError('hongguoNoCover')
      }
      const cached = covers.get(parsed.href)
      if (cached) return cached
      let response
      try {
        response = await fetchImpl(parsed, { redirect: 'follow', signal: AbortSignal.timeout(12000) })
      } catch {
        throw new HongguoError('hongguoNoCover')
      }
      if (!response.ok) throw new HongguoError('hongguoNoCover')
      const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
      if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(type)) throw new HongguoError('hongguoNoCover')
      const bytes = Buffer.from(await response.arrayBuffer())
      if (bytes.length > maxCoverBytes) throw new HongguoError('hongguoNoCover')
      const data = 'data:' + type + ';base64,' + bytes.toString('base64')
      if (covers.size >= 240) covers.delete(covers.keys().next().value)
      covers.set(parsed.href, data)
      return data
    },
  }
}
