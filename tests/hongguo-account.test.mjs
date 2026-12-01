import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createAccount } from '../src/hongguo/account.js'

test('local logout reports deletion failure and removes both session files on retry', t => {
  const dir = mkdtempSync(join(tmpdir(), 'djp-account-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const account = createAccount({ dataDir: dir })
  account.save({ token: 'fixture-only' })
  const temp = account.path + '.tmp'
  mkdirSync(temp)
  assert.throws(() => account.clear(), { code: 'hongguoLogoutFailed' })
  assert.equal(account.status().loggedIn, true)
  assert.equal(createAccount({ dataDir: dir }).status().loggedIn, true)
  rmSync(temp, { recursive: true })
  writeFileSync(temp, 'fixture-only')
  account.clear()
  assert.equal(account.status().loggedIn, false)
  assert.equal(createAccount({ dataDir: dir }).status().loggedIn, false)
  assert.equal(existsSync(account.path), false)
  assert.equal(existsSync(temp), false)
})

test('saved sessions keep their identity and credentials private after upgrading', () => {
  const session = { userName: '阿果', uid: '196719671', cookie: 'sid_guard=fixture' }
  const dir = mkdtempSync(join(tmpdir(), 'djp-account-'))
  try {
    const account = createAccount({ dataDir: dir })
    account.save({ ...session, mobile: '13800138000' })
    const status = createAccount({ dataDir: dir }).status()
    assert.equal(status.loggedIn, true)
    assert.equal(status.userName, '阿果')
    assert.equal(status.mobile, '138****8000')
    assert.match(status.uid, /^u[0-9a-f]{16}$/)
    assert.equal(JSON.stringify(status).includes('sid_guard'), false)
    assert.match(readFileSync(join(dir, 'hongguo-account.json'), 'utf8'), /sid_guard/)
    account.clear()
    assert.equal(account.status().loggedIn, false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
