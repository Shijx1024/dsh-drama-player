import { httpAddress } from './sources.js'

const storageKey = 'djplayer.settings.v1'
export const speeds = [0.5, 0.75, 1, 1.25, 1.5, 2]
const defaults = {
  huangguoEnabled: true, hongguoEnabled: false, customSources: [],
  autoNext: true, volume: 0.8, muted: false, speed: 1, hongguoQuality: 'best',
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
  const catalogs = Array.isArray(saved.customSources) ? saved.customSources
    : saved.jsonCatalog ? [{ ...saved.jsonCatalog, enabled: saved.jsonEnabled === true }] : []
  const ids = new Set()
  const customSources = catalogs.flatMap(catalog => {
    const address = httpAddress(catalog?.url)
    if (!address || typeof catalog.id !== 'string' || !catalog.id.startsWith('json:') || ids.has(catalog.id)) return []
    ids.add(catalog.id)
    return [{
      id: catalog.id, url: address.href, enabled: catalog.enabled === true,
      name: typeof catalog.name === 'string' ? catalog.name.trim().slice(0, 60) : '',
    }]
  })
  return {
    huangguoEnabled: saved.huangguoEnabled !== false,
    hongguoEnabled: saved.hongguoEnabled === true,
    customSources,
    autoNext: saved.autoNext !== false,
    volume: Number.isFinite(saved.volume) && saved.volume >= 0 && saved.volume <= 1 ? saved.volume : defaults.volume,
    muted: saved.muted === true,
    speed: speeds.includes(saved.speed) ? saved.speed : defaults.speed,
    hongguoQuality: typeof saved.hongguoQuality === 'string' && /^(best|[0-9]{3,4}p)$/.test(saved.hongguoQuality)
      ? saved.hongguoQuality : defaults.hongguoQuality,
  }
}

export function createSettings() {
  let current = readSettings()
  const listeners = new Set()

  function publish(next) {
    current = JSON.stringify(next.customSources) === JSON.stringify(current.customSources)
      ? { ...next, customSources: current.customSources } : next
    for (const listener of listeners) listener()
  }

  return {
    snapshot: () => current,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    change(fields) {
      const latest = readSettings()
      const next = { ...latest, ...(typeof fields === 'function' ? fields(latest) : fields) }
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
