import assert from 'node:assert/strict'
import test from 'node:test'
import { hongguoSource } from '../src/sources.js'

const signal = new AbortController().signal
const options = { page: 1, query: '' }
test('the catalog rejects duplicate or invalid episode numbers', async () => {
  for (const episodes of [[{ number: 1 }, { number: 1 }], [{ number: '1' }], null]) {
    const source = hongguoSource(async () => episodes)
    await assert.rejects(source.episodes(3, signal), { message: 'hongguoChanged' })
  }
})

test('a malformed optional episode title leaves the episode available by number', async () => {
  const source = hongguoSource(async () => [{ number: 1, title: {} }])
  assert.deepEqual(await source.episodes(3, signal), [{ id: 1, number: 1, title: '' }])
})

test('the catalog rejects ambiguous or malformed catalog rows before rendering them', async () => {
  const row = { id: 3, title: 'Series' }
  for (const value of [{}, { items: [], hasMore: 'false' },
    { items: [row, row], hasMore: false }, { items: [{ ...row, title: {} }], hasMore: false }]) {
    const source = hongguoSource(async () => value)
    await assert.rejects(source.list(options, signal), { message: 'hongguoChanged' })
  }
})
