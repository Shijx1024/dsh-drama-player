import assert from 'node:assert/strict'
import test from 'node:test'
import { createAccountState } from '../src/account-state.js'
import { createSettings } from '../src/settings.js'
import { groupWatchHistory, historyTargetEpisode, recentUnfinishedShows, seriesPlaybackTarget } from '../src/watch-history.js'

test('an in-flight account lookup cannot undo a later login or logout', async () => {
  for (const loggedIn of [true, false]) {
    const { promise, resolve } = Promise.withResolvers()
    const session = createAccountState(() => promise)
    const pending = session.refresh()
    session.change({ loggedIn })
    resolve({ loggedIn: !loggedIn })
    await pending
    assert.deepEqual(session.snapshot(), { status: { loggedIn }, error: '' })
  }
})

test('an invalid account response closes the catalog and can be retried', async () => {
  const responses = [null, { loggedIn: false }]
  const session = createAccountState(async () => responses.shift())
  session.change({ loggedIn: true })
  await session.refresh()
  assert.deepEqual(session.snapshot(), { status: null, error: 'sourceTransport' })
  await session.refresh()
  assert.deepEqual(session.snapshot(), { status: { loggedIn: false }, error: '' })
})

test('legacy source preferences are discarded while playback preferences survive an update', t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  let stored = JSON.stringify({
    hongguoEnabled: false, jsonEnabled: false, jsonCatalog: { id: 'json:legacy', url: 'https://library.example.test/original.json' }, speed: 1.5,
  })
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: () => stored, setItem: (_key, value) => { stored = value } },
  })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete globalThis.localStorage
  })

  const store = createSettings()
  assert.deepEqual(store.snapshot(), { volume: 0.8, muted: false, autoNext: true, speed: 1.5, hongguoQuality: 'best' })
  store.change({ muted: true })
  assert.deepEqual(JSON.parse(stored), { ...store.snapshot(), speed: 1.5, muted: true })
})

test('watch history groups by source and item while retaining episode recency', () => {
  const recent = { sourceId: 'json:A', itemId: 'shared', episodeId: '3', updatedAt: 30 }
  const other = { sourceId: 'json:B', itemId: 'shared', episodeId: '3', updatedAt: 20 }
  const earlier = { sourceId: 'json:A', itemId: 'shared', episodeId: '1', updatedAt: 10 }
  assert.deepEqual(groupWatchHistory([recent, other, earlier]).map(group => group.entries), [[recent, earlier], [other]])
})

test('history search shows matching episodes in recency order within the selected source', () => {
  const first = { sourceId: 'json:A', itemId: 'series', title: '远行', episodic: true, episodeNumber: 1, episodeTitle: 'Crossing' }
  const recent = { ...first, episodeNumber: 3, episodeTitle: 'Returning' }
  const second = { ...first, episodeNumber: 2, episodeTitle: undefined }
  const otherSource = { ...first, sourceId: 'json:B' }
  const history = [recent, otherSource, second, first]
  const options = { sourceId: 'json:A', episodeLabel: '第 {number} 集' }
  const search = query => groupWatchHistory(history, { ...options, query }).map(group => group.entries)

  assert.deepEqual(search(' 远行 '), [[recent, second, first]])
  assert.deepEqual(search('  CROSSing  '), [[first]])
  assert.deepEqual(search('第２集'), [[second]])
  assert.deepEqual(search('nothing'), [])
  assert.deepEqual(search('   '), [[recent, second, first]])
  assert.deepEqual(groupWatchHistory(history, { query: 'crossing' }).map(group => group.entries), [[otherSource], [first]])
})

test('home continuation uses the known successor ID without inventing watch progress', () => {
  const finished = { sourceId: 'a', itemId: 'one', episodic: true, episodeId: 'pilot', episodeNumber: 2,
    seconds: 90, duration: 90, nextEpisode: { id: 'special', number: 8 } }
  const otherSource = { ...finished, sourceId: 'b', episodeId: 'special', seconds: 8 }
  const sources = [{ id: 'a' }, { id: 'b' }]
  const target = recentUnfinishedShows([finished, otherSource], sources)[0]
  assert.equal(target.entry, finished)
  assert.equal(target.episodeId, 'special')
  assert.equal(target.episodeNumber, 8)
  assert.equal(target.resume, undefined)

  const partialNext = { ...otherSource, sourceId: 'a', episodeNumber: 8, seconds: 15 }
  assert.equal(recentUnfinishedShows([finished, partialNext], sources)[0].resume, partialNext)
  assert.equal(recentUnfinishedShows([partialNext, finished], sources)[0].resume, partialNext)
  assert.deepEqual(recentUnfinishedShows([finished], [{ id: 'b' }]), [])
  for (const record of [{ ...finished, nextEpisode: undefined }, { ...finished, nextEpisode: { number: 8 } },
    { ...finished, preview: true }, { ...finished, episodic: false }]) {
    assert.deepEqual(recentUnfinishedShows([record], sources), [])
  }
})

test('home continuation skips finished successors, a completed finale, and stale cycles', () => {
  const first = { sourceId: 's', itemId: 'one', episodic: true, episodeId: 10, episodeNumber: 10,
    seconds: 30, duration: 30, nextEpisode: { id: 20, number: 20 } }
  const next = { ...first, episodeId: 20, episodeNumber: 20, nextEpisode: { id: 50, number: 50 } }
  const sources = [{ id: 's' }]
  assert.equal(recentUnfinishedShows([first, next], sources)[0].episodeId, 50)
  assert.deepEqual(recentUnfinishedShows([first, { ...next, nextEpisode: undefined }], sources), [])
  assert.deepEqual(recentUnfinishedShows([first, { ...next, nextEpisode: { id: 10, number: 10 } }], sources), [])
  const latest = ['a', 'b', 'c', 'd'].map(itemId => ({ ...first, itemId, seconds: 12 }))
  assert.deepEqual(recentUnfinishedShows(latest, sources).map(item => item.entry.itemId), ['a', 'b', 'c'])
})

test('opening a continuation rechecks the saved ID even when a different episode has the same number', () => {
  const entry = { episodeId: 'pilot', episodeNumber: 2 }
  const episodes = [{ id: 'pilot', number: 2 }, { id: 'replacement', number: 8 }]
  assert.equal(historyTargetEpisode(episodes, { entry, episodeId: 'pilot' }), episodes[0])
  assert.throws(() => historyTargetEpisode([], { entry, episodeId: 'pilot' }), { message: 'historyEpisodeMissing' })
  assert.throws(() => historyTargetEpisode(episodes, { entry, episodeId: 'special' }), { message: 'historyNextEpisodeMissing' })
})

test('the series action uses catalog order, saved progress, previews and missing IDs', () => {
  const first = { id: 'a', number: 2 }, next = { id: 'b', number: 8 }, finale = { id: 'c', number: 9 }
  const episodes = [first, next, finale]
  const saved = { seconds: 30, duration: 30, updatedAt: 2 }
  assert.equal(seriesPlaybackTarget([], new Map()), null)
  assert.deepEqual(seriesPlaybackTarget(episodes, new Map([['gone', saved]])), { episode: first, label: 'startEpisode' })
  assert.deepEqual(seriesPlaybackTarget(episodes, new Map([[first.id, saved]])), { episode: next, label: 'startEpisode' })
  const partial = { ...saved, seconds: 12, updatedAt: 1 }
  assert.deepEqual(seriesPlaybackTarget(episodes, new Map([[first.id, saved], [next.id, partial]])),
    { episode: next, label: 'resumeEpisode', resume: partial })
  const preview = { ...saved, preview: true }
  assert.deepEqual(seriesPlaybackTarget(episodes, new Map([[first.id, preview]])),
    { episode: first, label: 'replayEpisode', resume: preview })
  assert.deepEqual(seriesPlaybackTarget(episodes, new Map([[finale.id, saved]])),
    { episode: finale, label: 'replayEpisode', resume: saved })
})
