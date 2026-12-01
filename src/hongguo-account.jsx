import React, { useState } from 'react'
import { HongguoQrLogin } from './hongguo-qr-login.jsx'

export function HongguoAccount({ account, status, onChange, active, t }) {
  const [loggingOut, setLoggingOut] = useState(false)
  const [error, setError] = useState('')

  async function logout() {
    setLoggingOut(true)
    setError('')
    try {
      onChange(await account({ operation: 'account-logout' }))
    } catch (failure) {
      setError(failure.message)
    } finally {
      setLoggingOut(false)
    }
  }

  return (
    <section className="djp-account" aria-label={t('hongguoAccount')}>
      <div className="djp-account-head">
        <strong>{t('hongguoAccount')}</strong>
        <span aria-live="polite">
          {status.loggedIn
            ? [status.userName, status.mobile].filter(Boolean).join(' · ') || t('hongguoAccount')
            : t('hongguoAccountGuest')}
        </span>
      </div>
      {status.loggedIn ? <button type="button" className="djp-text-button" disabled={loggingOut} onClick={logout}>
        {t(loggingOut ? 'hongguoLoggingOut' : 'hongguoLogout')}
      </button> : active && <HongguoQrLogin account={account} onLogin={onChange} t={t} />}
      {error && <p className="djp-history-feedback" role="alert">{t(error)}</p>}
    </section>
  )
}
