import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { IBack, IChevronRight, IHistory, IRefresh } from './hghub-icons.jsx'
import { IconButton } from './player-controls.jsx'

export function EpisodeList({ episodes, current, onSelect, t }) {
  return (
    <ol className="djp-episodes" aria-label={t('sourceEpisodes')}>
      {episodes.map(episode => {
        const label = t('episodeLabel').replace('{number}', episode.number)
        return (
          <li key={episode.number}>
            <button type="button" title={episode.title || label} aria-label={episode.title ? label + ' · ' + episode.title : label}
              aria-current={current === episode.number ? 'true' : undefined} onClick={() => onSelect(episode)}>
              {episode.number}
            </button>
          </li>
        )
      })}
    </ol>
  )
}

export function SourceAccess({ onAccept, onCancel, continueLabel, t }) {
  return (
    <div className="djp-source-entry">
      <p>{t('sourceAge')}</p>
      <button type="button" className="djp-primary" onClick={onAccept}>{continueLabel ?? t('sourceEnter')}</button>
      {onCancel && <button type="button" className="djp-text-button" onClick={onCancel}>{t('cancel')}</button>}
    </div>
  )
}

export function Catalog({ requestSource, active, hidden, current, sourceAllowed, onAccept, onHistory, onPlay, t }) {
  const pending = useRef(null)
  const head = useRef(null)
  const [entered, setEntered] = useState(false)
  const [items, setItems] = useState([])
  const [series, setSeries] = useState(null)
  const [episodes, setEpisodes] = useState([])
  const [loading, setLoading] = useState(false)
  const [failure, setFailure] = useState('')

  useEffect(() => () => pending.current?.abort(), [])
  useEffect(() => {
    if (active && sourceAllowed && !entered) void load(null)
  }, [active, sourceAllowed, entered])
  useLayoutEffect(() => {
    if (active) head.current.focus({ preventScroll: true })
  }, [active, entered, series])

  async function load(item) {
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    setEntered(true)
    setSeries(item)
    setEpisodes([])
    setFailure('')
    setLoading(true)
    try {
      const result = await requestSource(item
        ? { operation: 'episodes', id: item.id }
        : { operation: 'catalog' }, controller.signal)
      if (!controller.signal.aborted) (item ? setEpisodes : setItems)(result)
    } catch (error) {
      if (!controller.signal.aborted) setFailure(error.message)
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  function back() {
    pending.current?.abort()
    setSeries(null)
    setFailure('')
    setLoading(false)
  }

  return (
    <div className="djp-catalog-view" hidden={hidden}>
      <header ref={head} className="djp-catalog-head" tabIndex={-1}>
        {series && <IconButton label={t('sourceBack')} onClick={back}><IBack size={21} /></IconButton>}
        <h2>{series?.title ?? t('sourceTitle')}</h2>
        {entered && !series && <IconButton label={t('sourceRefresh')} disabled={loading} onClick={() => void load(null)}>
          <IRefresh />
        </IconButton>}
        <button type="button" className="djp-history-link" aria-label={t('historyTitle')} onClick={onHistory}>
          <IHistory size={18} />{t('historyNav')}
        </button>
      </header>
      {!sourceAllowed ? <SourceAccess onAccept={onAccept} t={t} /> : (
        <div className="djp-catalog-content">
          {(loading || !entered) && <p className="djp-status" role="status">{t(series ? 'sourceLoadingEpisodes' : 'sourceLoading')}</p>}
          {failure && <div className="djp-feedback" role="alert">
            <span>{t(failure)}</span>
            <button type="button" className="djp-primary" onClick={() => void load(series)}>{t('retry')}</button>
          </div>}
          {entered && !loading && !failure && (series
            ? <EpisodeList episodes={episodes} current={current?.seriesId === series.id ? current.episode : undefined}
                onSelect={episode => onPlay(series, episodes, episode)} t={t} />
            : <ul className="djp-catalog" aria-label={t('sourceTitle')}>
                {items.map(item => (
                  <li key={item.id}>
                    <button type="button" onClick={() => void load(item)}>
                      <span>{item.title}</span>
                      {Number.isInteger(item.episodeCount) && item.episodeCount > 0 &&
                        <small>{t('episodeCount').replace('{count}', item.episodeCount)}</small>}
                      <IChevronRight size={17} />
                    </button>
                  </li>
                ))}
              </ul>)}
          {entered && !loading && !failure && (series ? episodes : items).length === 0 &&
            <p className="djp-status" role="status">{t('sourceEmpty')}</p>}
        </div>
      )}
    </div>
  )
}
