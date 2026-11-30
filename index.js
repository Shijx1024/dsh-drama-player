import { createHongguo, hongguoFailure, hongguoMediaPath } from './src/hongguo/source.js'
import { createDesktopMedia } from './src/hongguo/desktop-media.js'
import { createUpstreamSource, upstreamFailure } from './src/upstream.js'
import { turnCompletionProjection } from './src/turn-completion.js'

export const inject = ['connection', 'sessionProjections']

export async function apply(ctx) {
  await ctx.sessionProjections.register(turnCompletionProjection)
  const queryUpstream = createUpstreamSource()
  const hongguo = createHongguo()
  const desktopMedia = createDesktopMedia(hongguo.media)
  ctx.effect(() => () => {
    desktopMedia.dispose()
    hongguo.dispose()
  })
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
      const { payload } = envelope
      const source = payload?.source
      let result
      try {
        if (source !== undefined && source !== 'huangguo' && source !== 'hongguo') {
          result = { ok: false, error: { code: 'sourceUnknown', message: 'sourceUnknown', details: {} } }
        } else {
          const value = source === 'hongguo' ? await hongguo.query(payload, request.signal) : await queryUpstream(payload, request.signal)
          if (source === 'hongguo' && payload.operation === 'play' && payload.desktop === true) {
            const desktopUrl = await desktopMedia.url(value.url)
            if (desktopUrl) value.desktopUrl = desktopUrl
          }
          result = { ok: true, value }
        }
      } catch (error) {
        const code = source === 'hongguo' ? hongguoFailure(error) : upstreamFailure(error)
        result = { ok: false, error: { code, message: code, details: {} } }
      }
      return Response.json({ type: 'server-response', rpcId: envelope.rpcId, result }, {
        headers: { 'cache-control': 'no-store' },
      })
    },
  })
  // Decrypted 红果 media. The sidebar <video> requests byte ranges directly, so
  // this route must stay reachable without an RPC envelope.
  ctx.connection.fetch.register({
    path: hongguoMediaPath,
    methods: ['GET', 'HEAD'],
    requestBody: 'buffered',
    fetch: request => hongguo.media(request),
  })
}
