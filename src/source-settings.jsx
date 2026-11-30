import React, { useId, useLayoutEffect, useRef, useState } from 'react'
import { HongguoAccount } from './hongguo-account.jsx'
import { IBack } from './hghub-icons.jsx'
import { IconButton } from './player-controls.jsx'
import { httpAddress } from './sources.js'

export function SourceSettings({ settings, onSave, onBack, active, t, hongguoAccount }) {
  const heading = useRef(null)
  const nameField = useRef(null)
  const addressField = useRef(null)
  const removeTrigger = useRef(null)
  const cancelRemoval = useRef(null)
  const nameId = useId()
  const urlId = useId()
  const [editing, setEditing] = useState(null)
  const [removing, setRemoving] = useState(null)
  const [error, setError] = useState('')
  useLayoutEffect(() => {
    (editing ? nameField.current : heading.current).focus({ preventScroll: true })
  }, [Boolean(editing)])
  useLayoutEffect(() => {
    if (removing) cancelRemoval.current?.focus({ preventScroll: true })
    else {
      removeTrigger.current?.focus({ preventScroll: true })
      removeTrigger.current = null
    }
  }, [removing])

  function persist(update) {
    try {
      onSave(update)
      setError('')
      return true
    } catch (failure) {
      setError(failure.message === 'sourceDuplicate' ? failure.message : 'settingsSaveFailed')
      return false
    }
  }

  function edit(source) {
    removeTrigger.current = null
    setRemoving(null)
    setError('')
    setEditing(source ? { ...source, name: source.name || t('jsonSource') } : { name: '', url: '' })
  }

  function closeEditor() {
    setError('')
    setEditing(null)
  }

  function submit(event) {
    event.preventDefault()
    const name = editing.name.trim()
    const address = httpAddress(editing.url.trim())
    if (!name) {
      setError('sourceNameRequired')
      nameField.current.focus()
      return
    }
    if (!address) {
      setError('jsonAddressInvalid')
      addressField.current.focus()
      return
    }
    address.hash = ''
    const saved = persist(({ customSources }) => {
      if (customSources.some(item => item.id !== editing.id && item.url === address.href)) throw new Error('sourceDuplicate')
      if (!editing.id) {
        return { customSources: [...customSources, { id: 'json:' + crypto.randomUUID(), name, url: address.href, enabled: true }] }
      }
      if (!customSources.some(item => item.id === editing.id)) throw new Error('sourceRemoved')
      return { customSources: customSources.map(item => item.id === editing.id ? { ...item, name, url: address.href } : item) }
    })
    if (saved) closeEditor()
  }

  return (
    <div className="djp-catalog-view">
      <header ref={heading} className="djp-catalog-head" tabIndex={-1}>
        <IconButton label={t(editing ? 'sourceSettingsBack' : 'sourcesBack')} onClick={editing ? closeEditor : onBack}><IBack size={21} /></IconButton>
        <h2>{t(editing ? editing.id ? 'sourceEdit' : 'sourceAdd' : 'sourceSettings')}</h2>
      </header>
      {editing ? <form className="djp-catalog-content djp-settings-form" onSubmit={submit}>
        <div className="djp-setting-url">
          <label htmlFor={nameId}>{t('sourceName')}</label>
          <input ref={nameField} id={nameId} type="text" value={editing.name} maxLength={60}
            aria-invalid={error === 'sourceNameRequired' || undefined}
            onChange={event => {
              setEditing({ ...editing, name: event.currentTarget.value })
              setError('')
            }} />
        </div>
        <div className="djp-setting-url">
          <label htmlFor={urlId}>{t('jsonAddress')}</label>
          <input ref={addressField} id={urlId} type="text" inputMode="url" autoComplete="off" spellCheck={false}
            value={editing.url} placeholder="https://example.org/catalog.json"
            aria-invalid={error === 'jsonAddressInvalid' || error === 'sourceDuplicate' || undefined}
            onChange={event => {
              setEditing({ ...editing, url: event.currentTarget.value })
              setError('')
            }} />
        </div>
        {error && <p className="djp-history-feedback" role="alert">{t(error)}</p>}
        <button type="submit" className="djp-primary">{t('saveSettings')}</button>
      </form> : <div className="djp-catalog-content djp-settings-form">
        <label className="djp-setting-switch">
          <span>{t('huangguoSource')}</span>
          <input type="checkbox" checked={settings.huangguoEnabled} onChange={event => persist({ huangguoEnabled: event.currentTarget.checked })} />
        </label>
        <label className="djp-setting-switch">
          <span>{t('hongguoSource')}</span>
          <input type="checkbox" checked={settings.hongguoEnabled} onChange={event => persist({ hongguoEnabled: event.currentTarget.checked })} />
        </label>
        {settings.hongguoEnabled && hongguoAccount && <HongguoAccount account={hongguoAccount} active={active} t={t} />}
        <ul className="djp-managed-sources">
          {settings.customSources.map(source => {
            const name = source.name || t('jsonSource')
            return <li key={source.id}>
              <label className="djp-setting-switch">
                <strong>{name}</strong>
                <input type="checkbox" checked={source.enabled} onChange={event => {
                  const enabled = event.currentTarget.checked
                  persist(({ customSources }) => ({
                    customSources: customSources.map(item => item.id === source.id ? { ...item, enabled } : item),
                  }))
                }} />
              </label>
              <p className="djp-managed-address" title={source.url}>{source.url}</p>
              {removing === source.id && <>
                <p className="djp-status">{t('sourceRemovePrompt')}</p>
                <div className="djp-managed-actions">
                  <button type="button" ref={cancelRemoval} className="djp-text-button" onClick={() => setRemoving(null)}>{t('cancel')}</button>
                  <button type="button" className="djp-text-button" onClick={() => {
                    if (persist(({ customSources }) => ({ customSources: customSources.filter(item => item.id !== source.id) }))) {
                      removeTrigger.current = null
                      setRemoving(null)
                      heading.current.focus({ preventScroll: true })
                    }
                  }}>{t('sourceRemoveConfirm')}</button>
                </div>
              </>}
              <div className="djp-managed-actions" hidden={removing === source.id}>
                <button type="button" className="djp-text-button" onClick={() => edit(source)}>
                  {t('sourceEdit')}
                </button>
                <button type="button" className="djp-text-button" onClick={event => {
                  removeTrigger.current = event.currentTarget
                  setRemoving(source.id)
                }}>
                  {t('sourceRemove')}
                </button>
              </div>
            </li>
          })}
        </ul>
        {error && <p className="djp-history-feedback" role="alert">{t(error)}</p>}
        <button type="button" className="djp-primary" onClick={() => edit(null)}>{t('sourceAdd')}</button>
      </div>}
    </div>
  )
}
