import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { createBundledSigner } from '../src/hongguo/signer.js'

class FakeChild extends EventEmitter {
  killed = false

  kill() {
    this.killed = true
    this.emit('exit', 0)
    return true
  }
}

test('the bundled signer starts lazily, signs serially and stops with the plugin', async () => {
  const child = new FakeChild()
  let launches = 0
  let active = 0
  let maximum = 0
  const signer = createBundledSigner({
    async launch() {
      launches += 1
      return { child, endpoint: 'http://127.0.0.1:41000' }
    },
    async fetchImpl(url, options) {
      assert.equal(url, 'http://127.0.0.1:41000/sign')
      assert.equal(options.method, 'POST')
      const { url: requestedUrl, body_base64: bytes } = JSON.parse(options.body)
      if (requestedUrl.endsWith('/1')) assert.deepEqual(Buffer.from(bytes, 'base64'), Buffer.from([0, 255]))
      else assert.equal(bytes, undefined)
      active += 1
      maximum = Math.max(maximum, active)
      await new Promise(resolve => setTimeout(resolve, 5))
      active -= 1
      return Response.json({ 'X-Argus': 'signed' })
    },
  })

  assert.equal(launches, 0)
  const [first, second] = await Promise.all([
    signer.sign('https://example.test/1', {}, Buffer.from([0, 255])),
    signer.sign('https://example.test/2', {}),
  ])
  assert.equal(first['X-Argus'], 'signed')
  assert.equal(second['X-Argus'], 'signed')
  assert.equal(launches, 1)
  assert.equal(maximum, 1)

  signer.dispose()
  assert.equal(child.killed, true)
  await assert.rejects(signer.sign('https://example.test/3', {}), { message: 'hongguoSignerMissing' })
})

test('an unexpected Java exit is replaced on the next signature', async () => {
  const children = []
  const signer = createBundledSigner({
    async launch() {
      const child = new FakeChild()
      children.push(child)
      return { child, endpoint: 'http://127.0.0.1:' + (42000 + children.length) }
    },
    fetchImpl: async () => Response.json({ 'X-Argus': 'signed' }),
  })

  await signer.sign('https://example.test/1', {})
  children[0].emit('exit', 1)
  await signer.sign('https://example.test/2', {})
  assert.equal(children.length, 2)
  signer.dispose()
})
