export async function requestSource(rpc, payload, signal) {
  let result
  try {
    result = await rpc.call('/api', 'djplayer/source', payload, signal)
  } catch (error) {
    const status = /\bHTTP (401|403|404)$/.exec(error?.message ?? '')?.[1]
    if (status === '404') throw new Error('sourceHostMissing')
    if (status === '401' || status === '403') throw new Error('sourceHostDenied')
    throw new Error('sourceTransport')
  }
  if (!result.ok) {
    const { code } = result.error
    throw new Error(code.startsWith('source') ? code : 'sourceTransport')
  }
  return result.value
}
