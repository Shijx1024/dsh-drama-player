import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { hongguoMediaPath } from './source.js'

const desktopOrigin = 'dsh-app://app'
const loopback = '127.0.0.1'
const playbackTicket = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/

export function createDesktopMedia(fetchMedia) {
  const lifetime = new AbortController()
  let starting
  let origin

  // The Desktop protocol removes Content-Length. Serve the same ticketed
  // bytes over loopback so Chromium can seek with native HTTP Range requests.
  const server = createServer(async (incoming, outgoing) => {
    const { headers, method } = incoming
    const url = URL.parse(incoming.url, origin)
    if (headers.origin !== desktopOrigin) {
      outgoing.writeHead(403).end()
      return
    }
    if (headers.host !== new URL(origin).host || url?.origin !== origin || url.pathname !== hongguoMediaPath
        || !playbackTicket.test(url.searchParams.get('ticket')) || (method !== 'GET' && method !== 'HEAD')) {
      outgoing.writeHead(404).end()
      return
    }

    const transfer = new AbortController()
    outgoing.once('close', () => transfer.abort())
    try {
      const response = await fetchMedia(new Request(url, {
        method, headers: headers.range ? { range: headers.range } : undefined, signal: transfer.signal,
      }))
      if (transfer.signal.aborted) {
        await response.body?.cancel()
        return
      }
      outgoing.writeHead(response.status, {
        ...Object.fromEntries(response.headers), 'access-control-allow-origin': desktopOrigin,
      })
      if (response.body) await pipeline(Readable.fromWeb(response.body), outgoing)
      else outgoing.end()
    } catch {
      if (!outgoing.headersSent && !outgoing.destroyed) outgoing.writeHead(502).end()
      else outgoing.destroy()
    }
  })

  return {
    async url(path) {
      if (lifetime.signal.aborted) return
      starting ??= new Promise(resolve => {
        server.once('error', () => resolve())
        server.once('close', () => resolve())
        server.listen({ host: loopback, port: 0, signal: lifetime.signal }, () => {
          origin = `http://${loopback}:${server.address().port}`
          server.unref()
          resolve(origin)
        })
      })
      const address = await starting
      if (address && !lifetime.signal.aborted) return address + path
    },
    dispose() {
      lifetime.abort()
      server.closeAllConnections()
    },
  }
}
