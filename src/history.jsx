import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { IBack, IChevronRight } from './hghub-icons.jsx'
import { IconButton } from './player-controls.jsx'
import { clearWatchHistory, readWatchHistory, watchPercentage } from './watch-history.js'
import { episodeKey, huangguoId } from './sources.js'

export function WatchHistory({
  active, saveFailed, opening, resumeError, backLabel, onBack, onCleared, onResume, t,
}) {
  const heading = useRef(null)
  const confirmBox = useRef(null)
  const content = useRef(null)
  const [entries, setEntries] = useState(null)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [clearing, setClearing] = useState(false)

  useLayoutEffect(() => {
    if (active) heading.current.focus({ preventScroll: true })
  }, [active])
  useLayoutEffect(() => {
    if (confirm) confirmBox.current.focus()
    else if (opening || error || resumeError) content.current.scrollTop = 0
  }, [confirm, opening, error, resumeError])
  useEffect(() => {
    if (!active) return
    setError('')
    const controller = new AbortController()
    readWatchHistory().then(
      history => { if (!controller.signal.aborted) setEntries(history.entries) },
      () => { if (!controller.signal.aborted) setError('historyReadFailed') },
    )
    return () => controller.abort()
  }, [active])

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
        <IconButton label={t(backLabel)} onClick={onBack}><IBack size={21} /></IconButton>
        <h2>{t('historyTitle')}</h2>
        {Boolean(entries?.length) && <button type="button" className="djp-text-button"
          disabled={opening || confirm} onClick={() => { setError(''); setConfirm(true) }}>{t('historyClear')}</button>}
      </header>
      <div ref={content} className="djp-catalog-content">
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
        {(error || resumeError) && <p className="djp-history-feedback" role="alert">{t(error || resumeError)}</p>}
        {saveFailed && !error && !resumeError && <p className="djp-history-feedback" role="alert">{t('historySaveFailed')}</p>}
        {opening && <p className="djp-status" role="status">{t('sourceLoadingEpisodes')}</p>}
        {entries === null && !error && <p className="djp-status" role="status">{t('historyLoading')}</p>}
        {entries?.length === 0 && <p className="djp-status" role="status">{t('historyEmpty')}</p>}
        {Boolean(entries?.length) && <ul className="djp-catalog djp-history" aria-label={t('historyTitle')}>
          {entries.map(entry => (
            <li key={episodeKey(entry)}>
              <button type="button" disabled={opening || confirm} onClick={() => onResume(entry)}>
                <span className="djp-history-text">
                  <strong>{entry.title}</strong>
                  <small>{t(entry.sourceId === huangguoId ? 'huangguoSource' : 'jsonSource')}
                    {entry.episodic && ' · ' + t('episodeLabel').replace('{number}', entry.episodeNumber)}
                    {entry.preview && ' · ' + t('sourcePreview')}</small>
                </span>
                <small className="djp-history-percent">{t('historyPercent').replace('{percent}', watchPercentage(entry))}</small>
                <IChevronRight size={17} />
              </button>
            </li>
          ))}
        </ul>}
      </div>
    </div>
  )
}
