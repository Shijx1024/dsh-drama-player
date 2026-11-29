import { queryUpstream, upstreamFailure } from './src/upstream.js'

export const inject = ['connection']

export function apply(ctx) {
  ctx.connection.fetch.register({
    path: '/api/djplayer/source',
    methods: ['POST'],
    requestBody: 'buffered',
    async fetch(request) {
      const envelope = await request.json().catch(() => null)
      if (envelope?.type !== 'client-request' || envelope.method !== 'djplayer/source'
          || typeof envelope.rpcId !== 'string' || envelope.rpcId.length > 80) {
        return new Response(null, { status: 400 })
      }
      let result
      try {
        result = { ok: true, value: await queryUpstream(envelope.payload, request.signal) }
      } catch (error) {
        const code = upstreamFailure(error)
        result = { ok: false, error: { code, message: code, details: {} } }
      }
      return Response.json({ type: 'server-response', rpcId: envelope.rpcId, result }, {
        headers: { 'cache-control': 'no-store' },
      })
    },
  })
}
