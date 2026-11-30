import { httpAddress } from './sources.js'

const storageKey = 'djplayer.settings.v1'
export const speeds = [0.5, 0.75, 1, 1.25, 1.5, 2]
const defaults = {
  huangguoEnabled: true, jsonEnabled: false, jsonCatalog: null,
  autoNext: true, volume: 0.8, muted: false, speed: 1,
}

function readSettings() {
  const raw = localStorage.getItem(storageKey)
  if (raw === null) return defaults
  let saved
  try {
    saved = JSON.parse(raw)
  } catch {
    return defaults
  }
  if (!saved || typeof saved !== 'object') return defaults
  const stored = saved.jsonCatalog
  const address = httpAddress(stored?.url)
  const jsonCatalog = address && typeof stored.id === 'string' && stored.id.startsWith('json:')
    ? { id: stored.id, url: address.href } : null
  return {
    huangguoEnabled: saved.huangguoEnabled !== false,
    jsonCatalog,
    jsonEnabled: Boolean(jsonCatalog && saved.jsonEnabled === true),
    autoNext: saved.autoNext !== false,
    volume: Number.isFinite(saved.volume) && saved.volume >= 0 && saved.volume <= 1 ? saved.volume : defaults.volume,
    muted: saved.muted === true,
    speed: speeds.includes(saved.speed) ? saved.speed : defaults.speed,
  }
}

export function createSettings() {
  let current = readSettings()
  const listeners = new Set()

  function publish(next) {
    current = next
    for (const listener of listeners) listener()
  }

  return {
    snapshot: () => current,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    change(fields) {
      const next = { ...readSettings(), ...fields }
      localStorage.setItem(storageKey, JSON.stringify(next))
      publish(next)
    },
    connect() {
      const receive = event => {
        if (event.storageArea === localStorage && (event.key === storageKey || event.key === null)) publish(readSettings())
      }
      window.addEventListener('storage', receive)
      return () => window.removeEventListener('storage', receive)
    },
  }
}
