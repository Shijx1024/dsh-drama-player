import assert from 'node:assert/strict'
import test from 'node:test'
import { episodePages } from '../src/episode-pages.js'

const episodes = Array.from({ length: 91 }, (_, index) => ({ id: `e${index + 1}`, number: 2 * (index + 1) }))

test('episode ranges preserve actual episode order, sparse numbers and a partial final range', () => {
  const { pages, page } = episodePages(episodes)
  assert.deepEqual(pages.map(group => [group[0].number, group.at(-1).number]), [[2, 60], [62, 120], [122, 180], [182, 182]])
  assert.deepEqual(pages.flat(), episodes)
  assert.equal(page, 0)
  assert.equal(episodePages(episodes.slice(0, 30)).pages.length, 1)
  assert.equal(episodePages([]).pages.length, 0)
})

test('episode ranges open at the current episode, then the latest surviving history entry', () => {
  const progress = new Map([['e61', { updatedAt: 5 }], ['deleted', { updatedAt: 10 }], ['e11', { updatedAt: 2 }]])
  assert.equal(episodePages(episodes, 'e31', progress).page, 1)
  const lastWatched = episodePages(episodes, 'deleted', progress)
  assert.equal(lastWatched.anchor, 'e61')
  assert.equal(lastWatched.page, 2)
})
