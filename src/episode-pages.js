const pageSize = 30

export function episodePages(episodes, currentId, progress) {
  const pages = []
  for (let start = 0; start < episodes.length; start += pageSize) {
    pages.push(episodes.slice(start, start + pageSize))
  }

  let anchorIndex = episodes.findIndex(episode => episode.id === currentId)
  if (anchorIndex === -1) {
    anchorIndex = 0
    let mostRecent = -Infinity
    if (progress) {
      for (const [index, episode] of episodes.entries()) {
        const updatedAt = progress.get(episode.id)?.updatedAt
        if (updatedAt > mostRecent) {
          mostRecent = updatedAt
          anchorIndex = index
        }
      }
    }
  }
  return { pages, anchor: episodes[anchorIndex]?.id, page: Math.floor(anchorIndex / pageSize) }
}
