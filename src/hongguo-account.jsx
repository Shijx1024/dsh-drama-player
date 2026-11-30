import React, { useCallback, useEffect, useId, useRef, useState } from 'react'
import { HongguoQrLogin } from './hongguo-qr-login.jsx'

export function HongguoAccount({ account, active, t }) {
  const mobileId = useId()
  const codeId = useId()
  const [status, setStatus] = useState(null)
  const [statusError, setStatusError] = useState('')
  const [statusAttempt, setStatusAttempt] = useState(0)
  const [mobile, setMobile] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [cooldown, setCooldown] = useState(0)
  const [mfa, setMfa] = useState(null)
  const [mode, setMode] = useState('sms')
  const alive = useRef(true)
  const heading = useRef(null)

  const qrLoggedIn = useCallback(value => {
    setStatus(value)
    setCode('')
    setMfa(null)
  }, [])

  useEffect(() => {
    alive.current = true
    const controller = new AbortController()
    account({ operation: 'account' }, controller.signal).then(
      value => {
        if (controller.signal.aborted) return
        if (typeof value?.loggedIn === 'boolean') setStatus(value)
        else setStatusError('sourceTransport')
      },
      failure => {
        if (!controller.signal.aborted) setStatusError(failure.message)
      },
    )
    return () => { alive.current = false; controller.abort() }
  }, [account, statusAttempt])

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = setTimeout(() => setCooldown(value => value - 1), 1000)
    return () => clearTimeout(timer)
  }, [cooldown])

  async function run(kind, work) {
    setBusy(kind)
    setError('')
    setNotice('')
    try {
      return await work()
    } catch (failure) {
      if (alive.current) setError(failure.message)
      return null
    } finally {
      if (alive.current) setBusy('')
    }
  }

  async function sendCode(event) {
    event.preventDefault()
    const digits = mobile.replace(/\D/g, '')
    if (!/^1\d{10}$/.test(digits)) {
      setError('hongguoMobileInvalid')
      return
    }
    const result = await run('send', () => account({ operation: 'account-send-code', mobile: digits }))
    if (!result) return
    setCooldown(Math.max(30, Number(result.retryTime) || 60))
    setNotice('hongguoCodeSentNotice')
  }

  async function login(event) {
    event.preventDefault()
    const digits = mobile.replace(/\D/g, '')
    const sms = code.replace(/\D/g, '')
    if (!/^1\d{10}$/.test(digits)) {
      setError('hongguoMobileInvalid')
      return
    }
    if (!/^\d{4,8}$/.test(sms)) {
      setError('hongguoCodeInvalid')
      return
    }
    const result = await run('login', () => account({ operation: 'account-login', mobile: digits, code: sms }))
    if (!result) return
    if (result.mfaRequired) {
      setMfa(result.mfa)
      setNotice('hongguoMfaRequired')
      return
    }
    setMfa(null)
    setStatus(result.account)
    setCode('')
  }

  async function verify() {
    if (!mfa) return
    const sms = code.replace(/\D/g, '')
    if (!/^\d{4,8}$/.test(sms)) {
      setError('hongguoCodeInvalid')
      return
    }
    const result = await run('verify', () => account({
      operation: 'account-verify-mfa', mobile: mobile.replace(/\D/g, ''), code: sms,
    }))
    if (!result) return
    if (result.pending) {
      setError('hongguoMfaPending')
      return
    }
    setMfa(null)
    setStatus(result.account)
    setCode('')
  }

  async function logout() {
    const result = await run('logout', () => account({ operation: 'account-logout' }))
    if (result) {
      setStatus(result)
      setCode('')
      setMfa(null)
      setNotice('')
      setMode('sms')
    }
  }

  const loggedIn = Boolean(status?.loggedIn)
  const way = mfa?.ways?.find(item => item.way === 'mobile_up_sms_verify') ?? mfa?.ways?.[0]

  function selectMode(next) {
    setMode(next)
    setError('')
    setNotice('')
  }

  return (
    <section className="djp-account" aria-label={t('hongguoAccount')}>
      <div className="djp-account-head">
        <strong ref={heading} tabIndex={-1}>{t('hongguoAccount')}</strong>
        {status && <span aria-live="polite">
          {loggedIn
            ? [status.userName, status.mobile].filter(Boolean).join(' · ') || t('hongguoAccount')
            : t('hongguoAccountGuest')}
        </span>}
      </div>
      {!status && (statusError ? <div className="djp-feedback">
        <span role="alert">{t(statusError)}</span>
        <button type="button" className="djp-text-button" onClick={() => {
          heading.current.focus({ preventScroll: true })
          setStatusError('')
          setStatusAttempt(current => current + 1)
        }}>{t('retry')}</button>
      </div> : <p className="djp-account-notice djp-status" role="status">{t('hongguoAccountLoading')}</p>)}
      {status && (loggedIn ? <button type="button" className="djp-text-button" disabled={Boolean(busy)} onClick={logout}>
        {busy === 'logout' ? t('hongguoLoggingOut') : t('hongguoLogout')}
      </button> : <>
        <p className="djp-status">{t('hongguoAccountHint')}</p>
        <div className="djp-account-actions djp-account-modes" role="group" aria-label={t('hongguoLoginMode')}>
          <button type="button" className="djp-text-button" aria-pressed={mode === 'sms'} disabled={Boolean(busy)}
            onClick={() => selectMode('sms')}>{t('hongguoSmsMode')}</button>
          <button type="button" className="djp-text-button" aria-pressed={mode === 'qr'} disabled={Boolean(busy)}
            onClick={() => selectMode('qr')}>{t('hongguoQrMode')}</button>
        </div>
        {mode === 'qr' ? (active && <HongguoQrLogin account={account} onLogin={qrLoggedIn} t={t} />) : <>
          <div className="djp-setting-url">
            <label htmlFor={mobileId}>{t('hongguoMobile')}</label>
            <input id={mobileId} type="tel" inputMode="numeric" autoComplete="tel" maxLength={11}
              value={mobile} placeholder={t('hongguoMobile')}
              onChange={event => { setMobile(event.currentTarget.value); setError('') }} />
          </div>
          <div className="djp-setting-url">
            <label htmlFor={codeId}>{t('hongguoCode')}</label>
            <input id={codeId} type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={8}
              value={code} onChange={event => { setCode(event.currentTarget.value); setError('') }} />
          </div>
          {mfa && !mfa.upSms && <p className="djp-history-feedback" role="alert">{t('hongguoMfaUnsupported')}</p>}
          {mfa && mfa.upSms && way && <p className="djp-status">
            {t('hongguoMfaIntro').replace('{number}', way.channelMobile).replace('{content}', way.smsContent)}
          </p>}
          <div className="djp-account-actions">
            <button type="button" className="djp-text-button" disabled={Boolean(busy) || cooldown > 0}
              onClick={sendCode}>
              {busy === 'send' ? t('hongguoSending')
                : cooldown > 0 ? t('hongguoCodeSent').replace('{seconds}', cooldown) : t('hongguoSendCode')}
            </button>
            {mfa && mfa.upSms
              ? <button type="button" className="djp-primary" disabled={Boolean(busy)} onClick={verify}>
                {busy === 'verify' ? t('hongguoLoggingIn') : t('hongguoMfaContinue')}
              </button>
              : <button type="button" className="djp-primary" disabled={Boolean(busy)} onClick={login}>
                {busy === 'login' ? t('hongguoLoggingIn') : t('hongguoLogin')}
              </button>}
          </div>
        </>}
      </>)}
      {notice && <p className="djp-account-notice djp-status" aria-live="polite">
        {t(notice).replace('{seconds}', cooldown)}
      </p>}
      {error && <p className="djp-history-feedback" role="alert">{t(error)}</p>}
    </section>
  )
}
