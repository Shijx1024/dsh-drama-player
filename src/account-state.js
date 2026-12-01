// All sidebar tabs use the same Host account. Ignore a status read overtaken by login or logout.
export function createAccountState(read) {
  let current = { status: null, error: '' }
  let version = 0
  const listeners = new Set()

  function publish(status, error = '') {
    current = { status, error }
    for (const listener of listeners) listener()
  }

  return {
    snapshot: () => current,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    change(status) {
      version++
      publish(status)
    },
    async refresh() {
      const request = ++version
      try {
        const status = await read()
        if (typeof status?.loggedIn !== 'boolean') throw new Error('sourceTransport')
        if (request === version) publish(status)
      } catch (error) {
        if (request === version) publish(null, error.message)
      }
    },
  }
}
