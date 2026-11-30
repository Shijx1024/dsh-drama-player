// Source adapter and media route for the 红果 (hongguo) catalog, mirroring the
// entry points of hongguo-desktop-mac/backend/server.py (revision 21fd193):
// /episodes -> get_episodes, /stream -> _ensure_decrypted + FileResponse.
import { randomUUID } from 'node:crypto'
import { createAccount, defaultDataDir } from './account.js'
import { catalogSorts, createHongguoApi, filterDimensions, genres, HongguoError, pickTrack, resolution, trackCodec } from './api.js'
import { guestHeaders, sessionOverrides } from './config.js'
import { createMediaReader, parseRange } from './media.js'
import { createPassport } from './passport.js'
import { createQrLogin } from './qr-login.js'
import { createBundledSigner } from './signer.js'

export const hongguoId = 'hongguo'
export const hongguoMediaPath = '/api/djplayer/media'
const streamChunkBytes = 1024 * 1024
const playbackTicketLimit = 64
const codecIds = ['avc', 'hevc', 'av1', 'vvc']
const catalogModes = ['browse', 'discover', 'rank', 'recommend']
const ignoredTopics = new Set(['短剧', '红果短剧', '真人短剧', '漫剧', 'AI 剧'])

function discoverSections(hot, latest) {
  const used = new Set()
  const take = (rows, limit) => {
    const selected = []
    for (const row of rows) {
      if (used.has(row.id)) continue
      used.add(row.id)
      selected.push(row)
      if (selected.length === limit) break
    }
    return selected
  }
  const sections = [{ key: 'hot', items: take(hot, 4) }, { key: 'new', items: take(latest, 4) }]
  const pool = new Map()
  for (const row of [...hot, ...latest]) {
    if (used.has(row.id)) continue
    for (const tag of row.tags ?? []) {
      if (ignoredTopics.has(tag)) continue
      if (!pool.has(tag)) pool.set(tag, new Map())
      pool.get(tag).set(row.id, row)
    }
  }
  for (const [title, rows] of [...pool].sort((a, b) => b[1].size - a[1].size)) {
    const fresh = [...rows.values()].filter(row => !used.has(row.id))
    if (fresh.length < 2) continue
    sections.push({ key: 'topic', title, items: take(fresh, 4) })
    if (sections.length === 4) break
  }
  return sections
}

/** Only display data leaves the host; cookies and biz_params stay server-side. */
function publicMfa(mfa) {
  return {
    ways: mfa.verifyWays.map(way => ({
      way: way.way, mobile: way.mobile, channelMobile: way.channelMobile,
      smsContent: way.smsContent, name: way.name,
    })),
    desc: mfa.desc,
    // An empty way list is not a rejection: the client SDK replays login anyway.
    upSms: mfa.verifyWays.length === 0 || mfa.verifyWays.some(way => way.way === 'mobile_up_sms_verify'),
  }
}

export function createHongguo({
  env = process.env,
  fetchImpl = fetch,
  dataDir = defaultDataDir(env),
  signer = createBundledSigner({ fetchImpl, dataDir }),
} = {}) {
  const account = createAccount({ dataDir })
  const overrides = sessionOverrides(env)
  const api = createHongguoApi({
    signer,
    fetchImpl,
    headers: { ...guestHeaders, ...overrides },
    session: () => account.get(),
  })
  const passport = createPassport({ signer, fetchImpl, session: () => account.get() })
  const qr = createQrLogin({
    fetchImpl,
    async verify(credentials, signal) {
      try {
        return await api.profile(credentials, signal)
      } catch (error) {
        if (error.code === 'hongguoSignerMissing') throw error
        throw new HongguoError('hongguoQrAccount')
      }
    },
    commit(credentials) {
      account.save(credentials)
      return account.status()
    },
  })
  const reader = createMediaReader({ fetchImpl })
  const covers = new Map()
  const playback = new Map()
  const cursors = new Map()

  function displayItems(rows) {
    return rows.map(({ id, title, episodeCount, cover }) => {
      covers.delete(id)
      if (!cover) return { id, title, episodeCount }
      covers.set(id, cover)
      if (covers.size > 240) covers.delete(covers.keys().next().value)
      return { id, title, episodeCount, cover: true }
    })
  }

  function nextCursor(scope, credentials, { offset, seen, rankSession, feedSession }) {
    const token = randomUUID()
    if (cursors.size >= 64) cursors.delete(cursors.keys().next().value)
    cursors.set(token, { scope, credentials, expires: Date.now() + 20 * 60 * 1000, offset, seen, rankSession, feedSession })
    return token
  }

  async function adopt(session, mobile) {
    qr.cancel()
    const saved = account.save({ ...session, mobile })
    try {
      const profile = await api.profile()
      if (account.get() === saved) account.merge({ userName: profile.userName, uid: profile.uid })
    } catch {
      // A successful login response already proves the session. The profile call
      // only fills in the display name, so a failure here must not drop it.
    }
    return account.status()
  }

  async function videoId(itemId, episode, signal) {
    const { episodes } = await api.episodes(itemId, { signal })
    const target = episodes.find(entry => entry.number === episode)
    if (!target) throw new HongguoError('hongguoEpisodeMissing')
    return target.vid
  }

  async function readBody(track, { start, end }, signal) {
    const firstEnd = Math.min(start + streamChunkBytes, end)
    const first = await reader.read(track, { start, end: firstEnd }, signal)
    if (firstEnd === end) return first.bytes
    // DSH's media loader can treat a capped open-ended response as EOF. Deliver
    // the requested span in one response, with bounded reads from the CDN.
    let offset = firstEnd
    return new ReadableStream({
      start(controller) {
        controller.enqueue(first.bytes)
      },
      async pull(controller) {
        const next = Math.min(offset + streamChunkBytes, end)
        const { bytes } = await reader.read(track, { start: offset, end: next }, signal)
        offset = next
        controller.enqueue(bytes)
        if (offset === end) controller.close()
      },
    })
  }

  return {
    dispose() {
      qr.cancel()
      signer.dispose?.()
    },

    /** RPC operation handler shared by the host route. */
    async query(input, signal) {
      const { operation } = input ?? {}
      switch (operation) {
        case 'catalog': {
          const page = input.page ?? 1
          const query = input.query ?? ''
          const genre = input.genre ?? 'short_play'
          const sort = input.sort ?? 'online_time'
          const mode = input.mode ?? 'browse'
          const board = input.board ?? 'hot'
          const filters = input.filters ?? {}
          if (!Number.isSafeInteger(page) || page < 1 || page > 500 || typeof query !== 'string' || query.length > 100
            || !genres.includes(genre) || !catalogSorts.includes(sort) || !catalogModes.includes(mode) || !['hot', 'new'].includes(board)
            || !filters || typeof filters !== 'object' || Array.isArray(filters)
            || Object.entries(filters).some(([key, value]) => !Object.hasOwn(filterDimensions, key) || typeof value !== 'string' || !/^[\w-]{1,80}$/.test(value))) {
            throw new HongguoError('hongguoChanged')
          }
          const credentials = account.get()
          if (query.trim()) {
            const result = await api.catalog({ page, query }, signal)
            return { items: displayItems(result.items), hasMore: result.hasMore }
          }
          if (mode === 'discover') {
            const [hot, latest] = await Promise.allSettled([
              api.browse({ genre: 'short_play', sort: 'hot_score', includeTags: true }, signal),
              api.browse({ genre: 'short_play', sort: 'online_time', includeTags: true }, signal),
            ])
            signal?.throwIfAborted()
            if (hot.status === 'rejected' && latest.status === 'rejected') throw hot.reason
            const sections = discoverSections(hot.value?.items ?? [], latest.value?.items ?? []).map(section => ({
              key: section.key, title: section.title, items: displayItems(section.items),
              ...(section.key === 'hot' && hot.status === 'rejected' || section.key === 'new' && latest.status === 'rejected' ? { failed: true } : {}),
            }))
            return { items: sections.flatMap(section => section.items), sections: sections.map(({ items, ...section }) => ({
              ...section, ids: items.map(item => item.id),
            })), hasMore: false }
          }
          if (mode === 'recommend' && !account.loggedIn() && !overrides.cookie && !overrides['x-tt-token']) throw new HongguoError('hongguoRecommendLogin')
          const scope = JSON.stringify([mode, genre, sort, board, Object.keys(filterDimensions).map(key => filters[key])])
          const state = cursors.get(input.cursor)
          if (input.cursor !== undefined && (!state || state.scope !== scope || state.credentials !== credentials || state.expires <= Date.now())) {
            throw new HongguoError('hongguoCatalogExpired')
          }
          if (mode === 'browse' && Object.keys(filters).length) {
            const groups = await api.filters(genre, signal)
            if (Object.entries(filters).some(([key, value]) => !groups.some(group => group.key === key && group.options.some(item => item.id === value)))) {
              throw new HongguoError('hongguoFiltersChanged')
            }
          }
          const result = await (mode === 'recommend' ? api.feed(state, signal) : mode === 'rank'
            ? api.rank(genre, board, state, signal) : api.browse({ page, genre, sort, filters, ...state }, signal))
          if (account.get() !== credentials) throw new HongguoError('hongguoCatalogExpired')
          const cursor = result.hasMore ? nextCursor(scope, credentials, result) : undefined
          return { items: displayItems(result.items), hasMore: result.hasMore, ...(cursor && { cursor }) }
        }
        case 'catalog-filters': {
          if (!genres.includes(input.genre)) throw new HongguoError('hongguoChanged')
          return api.filters(input.genre, signal)
        }
        case 'cover': {
          const address = covers.get(String(input.id))
          if (!address) throw new HongguoError('hongguoNoCover')
          return api.cover(address)
        }
        case 'episodes': {
          if (!/^[0-9]{1,24}$/.test(String(input.id ?? ''))) throw new HongguoError('hongguoChanged')
          const { episodes } = await api.episodes(String(input.id), { signal })
          return episodes.map(entry => ({ number: entry.number, title: entry.title }))
        }
        case 'play': {
          const itemId = String(input.id ?? '')
          const episode = Number(input.episode)
          const quality = input.quality ?? 'best'
          const codecs = input.codecs
          if (!/^[0-9]{1,24}$/.test(itemId) || !Number.isSafeInteger(episode) || episode < 1
            || typeof quality !== 'string' || !/^(best|[0-9]{3,4}p)$/.test(quality)
            || (codecs !== undefined && (!Array.isArray(codecs) || codecs.length > codecIds.length || codecs.some(codec => !codecIds.includes(codec))))) {
            throw new HongguoError('hongguoChanged')
          }
          const credentials = account.get()
          const vid = await videoId(itemId, episode, signal)
          if (input.refresh === true) api.invalidate(vid)
          const all = await api.tracks(vid, signal)
          if (account.get() !== credentials) throw new HongguoError('hongguoSessionExpired')
          const tracks = codecs ? all.filter(track => codecs.includes(trackCodec(track))) : all
          if (!tracks.length) throw new HongguoError('hongguoCodecUnsupported')
          const track = pickTrack(tracks, quality)
          const qualities = [...new Set(tracks.map(resolution).filter(Boolean))].sort((a, b) => b - a).map(value => value + 'p')
          const ticket = randomUUID()
          if (playback.size >= playbackTicketLimit) playback.delete(playback.keys().next().value)
          playback.set(ticket, { track, credentials })
          return { url: hongguoMediaPath + '?' + new URLSearchParams({ ticket }), kind: 'video',
            quality: resolution(track) ? resolution(track) + 'p' : null, qualities }
        }
        case 'account':
          return account.status()
        case 'account-qr-start':
          return account.loggedIn() ? { status: 'confirmed', account: account.status() } : qr.start()
        case 'account-qr-status':
          return qr.status(input.id)
        case 'account-qr-cancel':
          return typeof input.id === 'string' ? qr.cancel(input.id) : { status: 'cancelled' }
        case 'account-send-code': {
          const mobile = String(input.mobile ?? '').replace(/\D/g, '')
          if (!/^1\d{10}$/.test(mobile)) throw new HongguoError('hongguoMobileInvalid')
          return passport.sendCode(mobile)
        }
        case 'account-login': {
          const mobile = String(input.mobile ?? '').replace(/\D/g, '')
          const code = String(input.code ?? '').replace(/\D/g, '')
          if (!/^1\d{10}$/.test(mobile)) throw new HongguoError('hongguoMobileInvalid')
          if (!/^\d{4,8}$/.test(code)) throw new HongguoError('hongguoCodeInvalid')
          const result = await passport.login(mobile, code)
          if (result.mfa) return { mfaRequired: true, mfa: publicMfa(result.mfa) }
          return { mfaRequired: false, account: await adopt(result.session, mobile) }
        }
        case 'account-verify-mfa': {
          const code = String(input.code ?? '').replace(/\D/g, '')
          if (!/^\d{4,8}$/.test(code)) throw new HongguoError('hongguoCodeInvalid')
          const result = await passport.verifyMfa(String(input.mobile ?? ''), code)
          if (result.pending) return { pending: true, error: 'hongguoMfaPending' }
          if (!result.session) throw new HongguoError('hongguoLoginFailed')
          return { pending: false, account: await adopt(result.session, input.mobile) }
        }
        case 'account-logout':
          qr.cancel()
          account.clear()
          return account.status()
        default:
          throw new HongguoError('hongguoChanged')
      }
    },

    /** GET/HEAD handler for `/api/djplayer/media`. */
    async media(request) {
      const url = new URL(request.url)
      const ticket = url.searchParams.get('ticket')
      const pinned = ticket && playback.get(ticket)
      const vid = url.searchParams.get('vid') ?? ''
      const quality = url.searchParams.get('q') ?? 'best'
      if (ticket && (!pinned || account.get() !== pinned.credentials)) return new Response(null, { status: 410 })
      if (!ticket && (!/^[0-9]{1,24}$/.test(vid) || !/^[0-9a-z]{1,12}$/.test(quality))) {
        return new Response(null, { status: 400 })
      }
      const failure = error => new Response(error instanceof HongguoError ? error.code : 'hongguoUnavailable', {
        status: 502, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
      })
      const open = async () => {
        const track = pinned ? pinned.track : pickTrack(await api.tracks(vid, request.signal), quality)
        return { track, media: await reader.open(track) }
      }
      let opened
      try {
        opened = await open()
      } catch (error) {
        // CDN urls expire; retry once with a freshly signed video_model before
        // reporting the failure to the player.
        const code = error instanceof HongguoError ? error.code : 'hongguoUnavailable'
        if (pinned || !['hongguoGateway', 'hongguoNoStream', 'hongguoUnavailable'].includes(code)) return failure(error)
        api.invalidate(vid)
        try {
          opened = await open()
        } catch (retry) {
          return failure(retry)
        }
      }
      const { track, media } = opened
      const headers = {
        'content-type': 'video/mp4',
        'accept-ranges': 'bytes',
        'cache-control': 'no-store',
      }
      const unsat = { status: 416, headers: { ...headers, 'content-range': 'bytes */' + media.size } }
      const rangeHeader = request.headers.get('range')
      const range = parseRange(rangeHeader, media.size)
      if (!range || range.unsatisfiable) return new Response(null, unsat)
      if (request.method === 'HEAD') {
        return new Response(null, {
          headers: {
            ...headers,
            'content-length': String(media.size),
            'content-range': 'bytes 0-' + (media.size - 1) + '/' + media.size,
          },
        })
      }
      try {
        const body = await readBody(track, range, request.signal)
        headers['content-length'] = String(range.end - range.start)
        if (rangeHeader) headers['content-range'] = 'bytes ' + range.start + '-' + (range.end - 1) + '/' + media.size
        return new Response(body, { status: rangeHeader ? 206 : 200, headers })
      } catch (error) {
        return failure(error)
      }
    },
  }
}

export function hongguoFailure(error) {
  if (error instanceof HongguoError) return error.code
  if (typeof error?.code === 'string' && error.code.startsWith('hongguo')) return error.code
  if (error instanceof SyntaxError) return 'hongguoChanged'
  const code = error?.cause?.code ?? error?.code
  if (error?.name === 'TimeoutError' || code === 'ETIMEDOUT') return 'hongguoTimeout'
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'hongguoDns'
  return 'hongguoUnavailable'
}
