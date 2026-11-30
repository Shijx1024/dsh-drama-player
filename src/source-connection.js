import { en } from './strings.js'

export async function requestSource(rpc, payload, signal) {
  signal?.throwIfAborted()
  let result
  try {
    result = await rpc.call('/api', 'djplayer/source', payload, signal)
  } catch (error) {
    signal?.throwIfAborted()
    const status = /\bHTTP (401|403|404)$/.exec(error?.message ?? '')?.[1]
    if (status === '404') throw new Error('sourceHostMissing')
    if (status === '401' || status === '403') throw new Error('sourceHostDenied')
    throw new Error('sourceTransport')
  }
  signal?.throwIfAborted()
  if (result?.ok === true && Object.hasOwn(result, 'value')) return result.value
  const code = result?.ok === false ? result.error?.code : undefined
  if (typeof code === 'string' && /^(source|hongguo)/.test(code) && Object.hasOwn(en, code)) throw new Error(code)
  throw new Error('sourceTransport')
}
