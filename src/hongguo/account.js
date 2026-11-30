// Account session store for 红果, ported from desktop_account.py
// load_session/save_session/clear_session/public_session (revision 21fd193).
//
// The file holds a cookie bundle and (when upstream returns one) an x-tt-token.
// It lives outside the plugin directory because DSH installs packages into a
// read-only profile, and it is written atomically with POSIX mode 0600.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const fileName = 'hongguo-account.json'

export function defaultDataDir(env = process.env) {
  if (env.DJPLAYER_DATA_DIR) return env.DJPLAYER_DATA_DIR
  if (process.platform === 'win32') {
    return join(env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'dsh-djplayer')
  }
  return join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'dsh-djplayer')
}

function maskMobile(value) {
  const digits = String(value ?? '').replace(/\D/g, '')
  return digits.length < 7 ? '' : digits.slice(0, 3) + '****' + digits.slice(-4)
}

function maskUid(value) {
  // Upstream uids embed the numeric user id, so only a stable masked form leaves
  // the host. The raw value stays in the session file to keep accounts distinct.
  const text = String(value ?? '')
  return text ? 'u' + createHash('sha256').update(text).digest('hex').slice(0, 16) : ''
}

export function createAccount({ dataDir = defaultDataDir(), now = Date.now } = {}) {
  const path = join(dataDir, fileName)
  const temp = path + '.tmp'
  let session = read()

  function read() {
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8'))
      return parsed && typeof parsed === 'object' ? parsed : {}
    } catch {
      return {}
    }
  }

  function write(next) {
    session = next && typeof next === 'object' ? next : {}
    try {
      mkdirSync(dataDir, { recursive: true })
      writeFileSync(temp, JSON.stringify(session, null, 2), { encoding: 'utf8', mode: 0o600 })
      renameSync(temp, path)
    } catch {
      // A read-only profile must not break playback; the in-memory session still works.
    }
    return session
  }

  return {
    get() {
      return session
    },

    headers() {
      const headers = {}
      if (session.cookie) headers.cookie = session.cookie
      if (session.token) headers['x-tt-token'] = session.token
      return headers
    },

    loggedIn() {
      return Boolean(session.cookie || session.token)
    },

    save(next) {
      return write({
        cookie: next.cookie || '',
        token: next.token || '',
        userName: next.userName || '',
        uid: next.uid || '',
        mobile: next.mobile || '',
        savedAt: Math.floor(now() / 1000),
      })
    },

    merge(fields) {
      return write({ ...session, ...fields })
    },

    clear() {
      try {
        rmSync(temp, { force: true })
        rmSync(path, { force: true })
      } catch (error) {
        throw Object.assign(new Error('Could not delete the local account session', { cause: error }), {
          code: 'hongguoLogoutFailed',
        })
      }
      session = {}
      return session
    },

    /** Public shape; never includes the cookie or token. */
    status() {
      return {
        loggedIn: Boolean(session.cookie || session.token),
        userName: String(session.userName || ''),
        uid: maskUid(session.uid),
        mobile: maskMobile(session.mobile),
        savedAt: Number(session.savedAt) || 0,
      }
    },

    path,
  }
}
