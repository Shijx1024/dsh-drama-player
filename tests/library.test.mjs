import assert from 'node:assert/strict'
import test from 'node:test'
import { createSettings } from '../src/settings.js'
import { groupWatchHistory } from '../src/watch-history.js'

test('the old directory keeps its identity across migration and preference updates', t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  let stored = JSON.stringify({
    jsonEnabled: false, jsonCatalog: { id: 'json:legacy', url: 'https://library.example.test/original.json' }, speed: 1.5,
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
  const migrated = store.snapshot().customSources
  assert.deepEqual(migrated, [{
    id: 'json:legacy', name: '', url: 'https://library.example.test/original.json', enabled: false,
  }])
  store.change({ muted: true })
  assert.equal(store.snapshot().customSources, migrated)
  const other = createSettings()
  other.change(({ customSources }) => ({
    customSources: [...customSources, { id: 'json:new', name: 'New', url: 'https://second.example.test/index.json', enabled: true }],
  }))
  store.change(({ customSources }) => ({
    customSources: customSources.map(source => source.id === 'json:legacy'
      ? { ...source, name: 'Edited', url: 'https://library.example.test/moved.json' } : source),
  }))
  assert.deepEqual(createSettings().snapshot().customSources.map(source => [source.id, source.name]),
    [['json:legacy', 'Edited'], ['json:new', 'New']])
  assert.equal(createSettings().snapshot().speed, 1.5)
})

test('watch history groups by source and item while retaining episode recency', () => {
  const recent = { sourceId: 'json:A', itemId: 'shared', episodeId: '3', updatedAt: 30 }
  const other = { sourceId: 'json:B', itemId: 'shared', episodeId: '3', updatedAt: 20 }
  const earlier = { sourceId: 'json:A', itemId: 'shared', episodeId: '1', updatedAt: 10 }
  assert.deepEqual(groupWatchHistory([recent, other, earlier]).map(group => group.entries), [[recent, earlier], [other]])
})
