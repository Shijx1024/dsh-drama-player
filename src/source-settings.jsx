import React, { useId, useLayoutEffect, useRef, useState } from 'react'
import { IBack } from './hghub-icons.jsx'
import { IconButton } from './player-controls.jsx'
import { httpAddress } from './sources.js'

export function SourceSettings({ settings, onSave, onBack, t }) {
  const heading = useRef(null)
  const addressField = useRef(null)
  const urlId = useId()
  const [huangguoEnabled, setHuangguoEnabled] = useState(settings.huangguoEnabled)
  const [jsonEnabled, setJsonEnabled] = useState(settings.jsonEnabled)
  const [url, setUrl] = useState(settings.jsonCatalog?.url ?? '')
  const [error, setError] = useState('')
  useLayoutEffect(() => { heading.current.focus({ preventScroll: true }) }, [])

  function submit(event) {
    event.preventDefault()
    const address = url.trim() ? httpAddress(url.trim()) : null
    if (!address && (jsonEnabled || url.trim())) {
      setError('jsonAddressInvalid')
      addressField.current.focus()
      return
    }
    if (address) address.hash = ''
    const jsonCatalog = address?.href === settings.jsonCatalog?.url ? settings.jsonCatalog
      : address ? { id: 'json:' + crypto.randomUUID(), url: address.href } : null
    try {
      onSave({ huangguoEnabled, jsonEnabled, jsonCatalog })
    } catch {
      setError('settingsSaveFailed')
    }
  }

  return (
    <div className="djp-catalog-view">
      <header ref={heading} className="djp-catalog-head" tabIndex={-1}>
        <IconButton label={t('sourcesBack')} onClick={onBack}><IBack size={21} /></IconButton>
        <h2>{t('sourceSettings')}</h2>
      </header>
      <form className="djp-catalog-content djp-settings-form" onSubmit={submit}>
        <label className="djp-setting-switch">
          <span>{t('huangguoSource')}</span>
          <input type="checkbox" checked={huangguoEnabled} onChange={event => setHuangguoEnabled(event.currentTarget.checked)} />
        </label>
        <label className="djp-setting-switch">
          <span>{t('jsonSource')}</span>
          <input type="checkbox" checked={jsonEnabled} onChange={event => setJsonEnabled(event.currentTarget.checked)} />
        </label>
        <div className="djp-setting-url">
          <label htmlFor={urlId}>{t('jsonAddress')}</label>
          <input ref={addressField} id={urlId} type="text" inputMode="url" autoComplete="off" spellCheck={false} value={url}
            placeholder="https://example.org/catalog.json" aria-invalid={error === 'jsonAddressInvalid' || undefined}
            onChange={event => { setUrl(event.currentTarget.value); setError('') }} />
        </div>
        {error && <p className="djp-history-feedback" role="alert">{t(error)}</p>}
        <button type="submit" className="djp-primary">{t('saveSettings')}</button>
      </form>
    </div>
  )
}
