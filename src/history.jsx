import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { SourceAccess } from './catalog.jsx'
import { IBack, IChevronRight } from './hghub-icons.jsx'
import { IconButton } from './player-controls.jsx'
import { clearWatchHistory, readWatchHistory, watchPercentage } from './watch-history.js'

export function WatchHistory({
  active, sourceAllowed, saveFailed, onAccept, onBack, onCleared, onPlay, requestSource, t,
}) {
  const heading = useRef(null)
  const confirmBox = useRef(null)
  const content = useRef(null)
  const pending = useRef(null)
  const [entries, setEntries] = useState(null)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [consentEntry, setConsentEntry] = useState(null)
  const [opening, setOpening] = useState(false)

  useLayoutEffect(() => {
    if (active) heading.current.focus({ preventScroll: true })
  }, [active, consentEntry])
  useLayoutEffect(() => {
    if (confirm) confirmBox.current.focus()
    else if (content.current && (opening || error)) content.current.scrollTop = 0
  }, [confirm, opening, error])
  useEffect(() => {
    if (!active) return
    setOpening(false)
    setError('')
    const controller = new AbortController()
    readWatchHistory().then(
      history => { if (!controller.signal.aborted) setEntries(history.entries) },
      () => { if (!controller.signal.aborted) setError('historyReadFailed') },
    )
    return () => {
      controller.abort()
      pending.current?.abort()
    }
  }, [active])

  async function open(entry) {
    setOpening(true)
    setError('')
    const controller = new AbortController()
    pending.current = controller
    try {
      const episodes = await requestSource({ operation: 'episodes', id: entry.seriesId }, controller.signal)
      if (controller.signal.aborted) return
      const episode = episodes.find(item => item.number === entry.episode)
      if (!episode) {
        setError('historyEpisodeMissing')
        return
      }
      onPlay({ id: entry.seriesId, title: entry.title }, episodes, episode, entry)
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.message)
    } finally {
      if (!controller.signal.aborted) setOpening(false)
    }
  }

  async function clear() {
    setClearing(true)
    try {
      const history = await clearWatchHistory()
      setEntries(history.entries)
      setError('')
      onCleared()
    } catch {
      setError('historyClearFailed')
    } finally {
      setClearing(false)
      setConfirm(false)
      heading.current?.focus({ preventScroll: true })
    }
  }

  return (
    <div className="djp-catalog-view">
      <header ref={heading} className="djp-catalog-head" tabIndex={-1}>
        <IconButton label={t('sourceBack')} onClick={() => {
          pending.current?.abort()
          onBack()
        }}><IBack size={21} /></IconButton>
        <h2>{t('historyTitle')}</h2>
        {!consentEntry && Boolean(entries?.length) && <button type="button" className="djp-text-button"
          disabled={opening || confirm} onClick={() => { setError(''); setConfirm(true) }}>{t('historyClear')}</button>}
      </header>
      {consentEntry
        ? <SourceAccess t={t} continueLabel={t('historySourceEnter')} onCancel={() => setConsentEntry(null)} onAccept={() => {
            onAccept()
            setConsentEntry(null)
            void open(consentEntry)
          }} />
        : <div ref={content} className="djp-catalog-content">
            {confirm && <div ref={confirmBox} className="djp-history-confirm" tabIndex={-1}>
              <p>{t('historyClearPrompt')}</p>
              <div>
                <button type="button" className="djp-text-button" disabled={clearing} onClick={() => {
                  setConfirm(false)
                  heading.current.focus({ preventScroll: true })
                }}>{t('cancel')}</button>
                <button type="button" className="djp-primary" disabled={clearing} onClick={() => void clear()}>
                  {t('historyClearConfirm')}
                </button>
              </div>
            </div>}
            {error && <p className="djp-history-feedback" role="alert">{t(error)}</p>}
            {saveFailed && !error && <p className="djp-history-feedback" role="alert">{t('historySaveFailed')}</p>}
            {opening && <p className="djp-status" role="status">{t('sourceLoadingEpisodes')}</p>}
            {entries === null && !error && <p className="djp-status" role="status">{t('historyLoading')}</p>}
            {entries?.length === 0 && <p className="djp-status" role="status">{t('historyEmpty')}</p>}
            {Boolean(entries?.length) && <ul className="djp-catalog djp-history" aria-label={t('historyTitle')}>
              {entries.map(entry => (
                <li key={entry.seriesId}>
                  <button type="button" disabled={opening || confirm} onClick={() => {
                    if (sourceAllowed) void open(entry)
                    else setConsentEntry(entry)
                  }}>
                    <span className="djp-history-text">
                      <strong>{entry.title}</strong>
                      <small>{t('episodeLabel').replace('{number}', entry.episode)}
                        {entry.preview && ' · ' + t('sourcePreview')}</small>
                    </span>
                    <small className="djp-history-percent">{t('historyPercent').replace('{percent}', watchPercentage(entry))}</small>
                    <IChevronRight size={17} />
                  </button>
                </li>
              ))}
            </ul>}
          </div>}
    </div>
  )
}
