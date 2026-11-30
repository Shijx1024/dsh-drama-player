import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { defaultDataDir } from './account.js'

const packageRoot = fileURLToPath(new URL('../../', import.meta.url))
const bundledSign = join(packageRoot, 'runtime', 'hongguo-sign')
const bundledSignDir = join(bundledSign, 'sign')
const bundledJava = join(packageRoot, 'runtime', 'windows-x64', 'jre', 'bin', 'java.exe')

export class SignerUnavailable extends Error {
  constructor() {
    super('hongguoSignerMissing')
  }
}

function queuedSigner(endpointForRequest, fetchImpl, timeoutMs) {
  let queue = Promise.resolve()
  return {
    sign(url, headers, bytes) {
      const run = queue.then(async () => {
        const endpoint = await endpointForRequest()
        if (!endpoint) throw new SignerUnavailable()
        try {
          const response = await fetchImpl(endpoint + '/sign', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ url, headers, body_base64: bytes?.toString('base64') }),
            signal: AbortSignal.timeout(timeoutMs),
          })
          if (!response.ok) throw new SignerUnavailable()
          const signature = await response.json()
          if (signature?.error) throw new SignerUnavailable()
          const injected = {}
          for (const [name, value] of Object.entries(signature ?? {})) {
            if (typeof value === 'string' && /^x-[\w-]{1,40}$/i.test(name)) injected[name] = value
          }
          if (!injected['X-Argus'] && !injected['x-argus']) throw new SignerUnavailable()
          return injected
        } catch {
          throw new SignerUnavailable()
        }
      })
      queue = run.catch(() => {})
      return run
    },
  }
}

/** HTTP adapter used by focused API tests. Production uses createBundledSigner. */
export function createSigner({ endpoint, fetchImpl = fetch, timeoutMs = 40000 }) {
  return queuedSigner(() => endpoint, fetchImpl, timeoutMs)
}

function readyPort(child, timeoutMs) {
  return new Promise((resolve, reject) => {
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
    const finish = port => {
      clearTimeout(timeout)
      child.off('error', failed)
      child.off('exit', failed)
      lines.close()
      child.stdout.resume()
      if (port) resolve(port)
      else reject(new SignerUnavailable())
    }
    const failed = () => finish()
    const timeout = setTimeout(failed, timeoutMs)
    child.once('error', failed)
    child.once('exit', failed)
    lines.on('line', line => {
      const match = /^SIGNER_READY 127\.0\.0\.1:([1-9]\d{0,4})$/.exec(line)
      if (match && Number(match[1]) <= 65535) finish(match[1])
    })
  })
}

async function launchBundledSigner(dataDir) {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new SignerUnavailable()
  const data = join(dataDir, 'signer')
  const temporary = join(data, 'temp')
  await mkdir(temporary, { recursive: true })
  const child = spawn(bundledJava, [
    '-Djava.net.preferIPv4Stack=true',
    '--add-opens', 'java.base/java.lang=ALL-UNNAMED',
    '-Xms32m', '-Xmx512m',
    '-Djava.io.tmpdir=' + temporary, '-Djna.tmpdir=' + temporary,
    '-cp', ['domestic-sign.jar', 'unidbg-sign.jar'].join(delimiter),
    'com.hongguo.sign.DomesticSigner', join(bundledSign, 'capture', 'domestic'), data,
  ], {
    cwd: bundledSignDir,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  try {
    const port = await readyPort(child, 45000)
    return { child, endpoint: 'http://127.0.0.1:' + port }
  } catch (error) {
    child.kill()
    throw error
  }
}

/**
 * Owns the plugin-private Java signer. It starts lazily, serializes signing,
 * restarts after an unexpected exit, and exposes no process or port to callers.
 */
export function createBundledSigner({
  dataDir = defaultDataDir(),
  launch = () => launchBundledSigner(dataDir),
  fetchImpl = fetch,
  timeoutMs = 40000,
} = {}) {
  let runtime
  let starting
  let disposed = false

  async function endpoint() {
    if (disposed) throw new SignerUnavailable()
    if (runtime) return runtime.endpoint
    if (!starting) {
      starting = launch().then(next => {
        if (disposed) {
          next.child.kill()
          throw new SignerUnavailable()
        }
        runtime = next
        next.child.once('exit', () => {
          if (runtime?.child === next.child) runtime = undefined
        })
        return next
      }).finally(() => { starting = undefined })
    }
    return (await starting).endpoint
  }

  const signer = queuedSigner(endpoint, fetchImpl, timeoutMs)
  return {
    sign: signer.sign,
    dispose() {
      disposed = true
      runtime?.child.kill()
      runtime = undefined
    },
  }
}
