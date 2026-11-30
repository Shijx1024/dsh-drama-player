export const huangguoId = 'huangguo'

export function episodeKey({ sourceId, itemId, episodeId }) {
  return JSON.stringify([sourceId, itemId, episodeId])
}

export function catalogName(source, t) {
  return source.name || t(source.label)
}

export function historySourceName(entry, sourceNames, t) {
  return sourceNames.get(entry.sourceId) || entry.sourceName || t(entry.sourceId === huangguoId ? 'huangguoSource' : 'jsonSource')
}

export function huangguoSource(request) {
  return {
    id: huangguoId,
    label: 'huangguoSource',
    requiresConsent: true,
    async list({ page, query }, signal) {
      const result = await request({ operation: 'catalog', page, query }, signal)
      return { ...result, items: result.items.map(item => ({ ...item, episodic: true })) }
    },
    loadCover(id, signal) {
      return request({ operation: 'cover', id }, signal)
    },
    async episodes(itemId, signal) {
      const episodes = await request({ operation: 'episodes', id: itemId }, signal)
      return episodes.map(episode => ({ ...episode, id: episode.number }))
    },
    resolve({ itemId, episodeId }, signal) {
      return request({ operation: 'play', id: itemId, episode: episodeId }, signal)
    },
  }
}

export function httpAddress(value, base) {
  if (typeof value !== 'string' || !value.trim() || !URL.canParse(value, base)) return null
  const url = new URL(value, base)
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null
  return url
}

function identifier(value) {
  return typeof value === 'string' && value.length <= 100 && /^[\w.-]+$/.test(value)
}

function title(value) {
  return typeof value === 'string' ? value.trim().slice(0, 160) : ''
}

function formatError(field) {
  return Object.assign(new Error('jsonFormat'), { field })
}

function catalogMedia(entry, base, field) {
  const url = httpAddress(entry?.url, base)
  const { type } = entry ?? {}
  if (!url) throw formatError(field + '.url')
  if (type !== undefined && type !== 'hls' && type !== 'video') throw formatError(field + '.type')
  return { url: url.href, kind: type ?? (/\.m3u8$/i.test(url.pathname) ? 'hls' : 'video') }
}

function parseCatalog(data, base) {
  if (data?.version !== 1) throw formatError('version')
  if (!Array.isArray(data.items)) throw formatError('items')
  const entries = new Map()
  for (const [index, item] of data.items.entries()) {
    const field = 'items[' + index + ']'
    const name = title(item?.title)
    if (!identifier(item?.id) || entries.has(item.id)) throw formatError(field + '.id')
    if (!name) throw formatError(field + '.title')
    const episodic = item.episodes !== undefined
    const episodes = new Map()
    if (episodic) {
      if (!Array.isArray(item.episodes) || !item.episodes.length) throw formatError(field + '.episodes')
      if (item.url !== undefined) throw formatError(field + '.url')
      const numbers = new Set()
      for (const [episodeIndex, episode] of item.episodes.entries()) {
        const episodeField = field + '.episodes[' + episodeIndex + ']'
        if (!identifier(episode?.id) || episodes.has(episode.id)) throw formatError(episodeField + '.id')
        if (!Number.isSafeInteger(episode.number) || episode.number < 1 || numbers.has(episode.number)) {
          throw formatError(episodeField + '.number')
        }
        numbers.add(episode.number)
        episodes.set(episode.id, {
          id: episode.id, number: episode.number, title: title(episode.title), media: catalogMedia(episode, base, episodeField),
        })
      }
    } else {
      episodes.set('video', { id: 'video', number: null, title: '', media: catalogMedia(item, base, field) })
    }
    const hasCover = item.cover != null && (typeof item.cover !== 'string' || item.cover.trim() !== '')
    entries.set(item.id, {
      summary: {
        id: item.id, title: name, episodic, episodeCount: episodic ? episodes.size : undefined,
        ...(hasCover && { cover: httpAddress(item.cover, base)?.href ?? null }),
      },
      episodes,
    })
  }
  return entries
}

export function jsonSource({ id, url, name }, fetchCatalog = fetch) {
  let catalog

  async function load(signal, refresh) {
    signal.throwIfAborted()
    if (catalog && !refresh) return catalog
    const budget = AbortSignal.any([signal, AbortSignal.timeout(12000)])
    let response
    try {
      response = await fetchCatalog(url, { signal: budget, credentials: 'omit', cache: 'no-store' })
    } catch (error) {
      signal.throwIfAborted()
      throw new Error(error.name === 'TimeoutError' ? 'jsonTimeout' : 'jsonUnavailable')
    }
    if (!response.ok) throw new Error('jsonUnavailable')
    let data
    try {
      data = await response.json()
    } catch (error) {
      signal.throwIfAborted()
      throw new Error(error.name === 'TimeoutError' ? 'jsonTimeout' : 'jsonFormat')
    }
    signal.throwIfAborted()
    catalog = parseCatalog(data, response.url || url)
    return catalog
  }

  return {
    id,
    url,
    name,
    label: 'jsonSource',
    async list({ page, query, refresh }, signal) {
      const keyword = query.toLocaleLowerCase()
      const items = Array.from((await load(signal, refresh)).values(), entry => entry.summary)
        .filter(item => item.title.toLocaleLowerCase().includes(keyword))
      const size = 12
      return { items: items.slice((page - 1) * size, page * size), hasMore: items.length > page * size }
    },
    async episodes(itemId, signal) {
      const item = (await load(signal)).get(itemId)
      if (!item) throw new Error('sourceItemMissing')
      return Array.from(item.episodes.values(), ({ media, ...episode }) => episode)
        .sort((a, b) => a.number - b.number)
    },
    async resolve({ itemId, episodeId }, signal, refresh) {
      const entry = (await load(signal, refresh)).get(itemId)?.episodes.get(episodeId)
      if (!entry) throw new Error('historyEpisodeMissing')
      return entry.media
    },
  }
}
