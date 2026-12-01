export const hongguoId = 'hongguo'

export function episodeKey({ sourceId, itemId, episodeId }) {
  return JSON.stringify([sourceId, itemId, episodeId])
}

export function catalogName(source, t) {
  return source.name || t(source.label)
}

function hostSeriesSource(id, label, invalidResponse, request) {
  return {
    id,
    label,
    async list({ page, query, ...options }, signal) {
      const result = await request({ operation: 'catalog', page, query, ...options }, signal)
      if (!Array.isArray(result?.items) || typeof result.hasMore !== 'boolean') throw new Error(invalidResponse)
      const ids = new Set()
      const items = result.items.map(item => {
        const itemId = item?.id
        const validId = typeof itemId === 'string' ? itemId.trim() : Number.isSafeInteger(itemId) && itemId > 0
        if (!validId || ids.has(String(itemId)) || typeof item.title !== 'string' || !item.title.trim()) {
          throw new Error(invalidResponse)
        }
        ids.add(String(itemId))
        return { ...item, episodic: true }
      })
      return { ...result, items }
    },
    loadCover(id, signal) {
      return request({ operation: 'cover', id }, signal)
    },
    async episodes(itemId, signal) {
      const episodes = await request({ operation: 'episodes', id: itemId }, signal)
      if (!Array.isArray(episodes)) throw new Error(invalidResponse)
      const numbers = new Set()
      return episodes.map(episode => {
        const number = episode?.number
        if (!Number.isSafeInteger(number) || number < 1 || numbers.has(number)) throw new Error(invalidResponse)
        numbers.add(number)
        return { ...episode, title: title(episode.title), id: number }
      })
    },
  }
}

export function hongguoSource(request) {
  const requestHongguo = (payload, signal) => request({ ...payload, source: hongguoId }, signal)
  return {
    ...hostSeriesSource(hongguoId, 'hongguoSource', 'hongguoChanged', requestHongguo),
    account: requestHongguo,
    filters(genre, signal) {
      return requestHongguo({ operation: 'catalog-filters', genre }, signal)
    },
    resolve({ itemId, episodeId, quality, codecs, desktop }, signal, refresh) {
      return requestHongguo({ operation: 'play', id: itemId, episode: episodeId, quality, codecs, refresh, desktop }, signal)
    },
  }
}

function title(value) {
  return typeof value === 'string' ? value.trim().slice(0, 160) : ''
}
