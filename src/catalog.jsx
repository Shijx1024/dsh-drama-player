import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { IBack, IChevronRight, IHistory, IPlayF, IRefresh } from './hghub-icons.jsx'
import { IconButton } from './player-controls.jsx'
import { huangguoId } from './sources.js'
import { watchPercentage } from './watch-history.js'

export function EpisodeList({ episodes, current, progress, onSelect, t }) {
  return (
    <ol className="djp-episodes" aria-label={t('sourceEpisodes')}>
      {episodes.map(episode => {
        const label = t('episodeLabel').replace('{number}', episode.number)
        const entry = progress?.get(episode.id)
        const percent = entry && t('historyPercent').replace('{percent}', watchPercentage(entry))
        const details = [label, episode.title, percent].filter(Boolean).join(' · ')
        return (
          <li key={episode.id}>
            <button type="button" title={details} aria-label={details}
              aria-current={current === episode.id ? 'true' : undefined} onClick={() => onSelect(episode, entry)}>
              {episode.number}
              {percent && <small>{percent}</small>}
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
      <button type="button" className="djp-primary" autoFocus={Boolean(onCancel)} onClick={onAccept}>{continueLabel ?? t('sourceEnter')}</button>
      {onCancel && <button type="button" className="djp-text-button" onClick={onCancel}>{t('cancel')}</button>}
    </div>
  )
}

export function SourceHome({
  sources, active, hidden, returnSource, continuation, resumeBusy, resumeError,
  onOpen, onContinue, onHistory, onSettings, t,
}) {
  const head = useRef(null)
  const returnTile = useRef(null)
  useLayoutEffect(() => {
    if (active) (returnTile.current ?? head.current).focus({ preventScroll: true })
  }, [active])

  return (
    <div className="djp-catalog-view djp-source-home" hidden={hidden}>
      <header ref={head} className="djp-catalog-head" tabIndex={-1}>
        <h2>{t('sourceSelect')}</h2>
        <button type="button" className="djp-history-link" aria-label={t('historyTitle')} title={t('historyTitle')} onClick={onHistory}>
          <IHistory size={18} />{t('historyNav')}
        </button>
        <button type="button" className="djp-text-button" onClick={onSettings}>{t('sourceSettings')}</button>
      </header>
      <div className="djp-source-home-body">
        {sources.length > 0 ? (
          <ul className="djp-source-list" aria-label={t('sourceSelect')}>
            {sources.map(source => (
              <li key={source.id}>
                <button type="button" ref={source.id === returnSource ? returnTile : undefined}
                  className="djp-source-tile" onClick={() => onOpen(source.id)}>
                  <span className="djp-source-tile-icon"><IPlayF size={23} /></span>
                  <strong>{t(source.label)}</strong>
                  <IChevronRight size={19} />
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="djp-status">{t('noEnabledSources')}</p>}
        {continuation && <button type="button" className="djp-continue" disabled={resumeBusy} onClick={() => onContinue(continuation)}>
          <strong>{t('continueWatching')}</strong>
          <span>{t(continuation.sourceId === huangguoId ? 'huangguoSource' : 'jsonSource') + ' · ' + continuation.title}
            {continuation.episodic && ' · ' + t('episodeLabel').replace('{number}', continuation.episodeNumber)}</span>
          <small>{watchPercentage(continuation)}%</small>
        </button>}
        {resumeBusy && <p className="djp-status" role="status">{t('sourceLoadingEpisodes')}</p>}
        {resumeError && <p className="djp-history-feedback" role="alert">{t(resumeError)}</p>}
      </div>
    </div>
  )
}

function Poster({ item, loadCover, t }) {
  const root = useRef(null)
  const [loadedUrl, setLoadedUrl] = useState(null)
  const [phase, setPhase] = useState(item.cover === undefined ? 'missing' : item.cover === null ? 'failed' : 'loading')
  const url = typeof item.cover === 'string' ? item.cover : loadedUrl

  useEffect(() => {
    if (item.cover !== true) return
    const request = new AbortController()
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      observer.disconnect()
      loadCover(item.id, request.signal).then(
        data => { if (!request.signal.aborted) setLoadedUrl(data) },
        () => { if (!request.signal.aborted) setPhase('failed') },
      )
    }, { rootMargin: '120px' })
    observer.observe(root.current)
    return () => { observer.disconnect(); request.abort() }
  }, [item.cover, item.id, loadCover])

  return (
    <span ref={root} className="djp-poster" data-cover={phase}>
      {phase !== 'ready' && <span className="djp-poster-fallback">
        <IPlayF size={23} />
        {phase === 'missing' && <span>{t('noCover')}</span>}
        {phase === 'failed' && <span>{t('coverLoadFailed')}</span>}
      </span>}
      {url && phase !== 'failed' && <img src={url} alt="" draggable={false} loading="lazy" decoding="async"
        referrerPolicy="no-referrer" onLoad={() => setPhase('ready')} onError={() => setPhase('failed')} />}
    </span>
  )
}

export function Catalog({
  source, active, hidden, current, allowed, history, onBack, onAccept, onHistory, onPlay, t,
}) {
  const pending = useRef(null)
  const head = useRef(null)
  const content = useRef(null)
  const focusPage = useRef(false)
  const returnCard = useRef(null)
  const [entered, setEntered] = useState(false)
  const [items, setItems] = useState([])
  const [series, setSeries] = useState(null)
  const [episodes, setEpisodes] = useState([])
  const [input, setInput] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [failure, setFailure] = useState('')

  useLayoutEffect(() => () => pending.current?.abort(), [])
  useEffect(() => {
    if (active && allowed && !entered) void loadPage(1, '')
  }, [active, allowed, source, entered])
  useLayoutEffect(() => {
    if (!active) return
    if (!series && returnCard.current) {
      const { id, scrollTop } = returnCard.current
      returnCard.current = null
      const card = Array.from(content.current.querySelectorAll('.djp-gallery-card')).find(button => button.value === id)
      if (card) {
        content.current.scrollTop = scrollTop
        card.focus({ preventScroll: true })
        return
      }
    }
    head.current.focus({ preventScroll: true })
  }, [active, series])
  useLayoutEffect(() => {
    if (!active || loading || !focusPage.current) return
    focusPage.current = false
    const target = content.current.querySelector('.djp-gallery button') ?? head.current
    target.focus({ preventScroll: true })
  }, [active, loading, page, failure])

  async function load(request, onSuccess) {
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    setEntered(true)
    setFailure('')
    setLoading(true)
    try {
      const result = await request(controller.signal)
      if (!controller.signal.aborted) {
        content.current.scrollTop = 0
        onSuccess(result)
      }
    } catch (error) {
      if (!controller.signal.aborted) setFailure(error.message)
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  function loadPage(next, keyword, refresh = false) {
    returnCard.current = null
    setPage(next)
    setQuery(keyword)
    setSeries(null)
    setItems([])
    setHasMore(false)
    void load(signal => source.list({ page: next, query: keyword, refresh }, signal), result => {
      setItems(result.items)
      setHasMore(result.hasMore)
    })
  }

  function turnPage(next) {
    focusPage.current = true
    loadPage(next, query)
  }

  function openItem(item) {
    if (!series) returnCard.current = { id: String(item.id), scrollTop: content.current.scrollTop }
    setSeries(item)
    setEpisodes([])
    void load(signal => source.episodes(item.id, signal), result => {
      if (item.episodic) setEpisodes(result)
      else {
        setSeries(null)
        const [entry] = result
        const resume = history.find(value => value.sourceId === source.id && value.itemId === item.id
          && value.episodeId === entry.id && value.seconds < value.duration)
        onPlay(source, item, result, entry, resume)
      }
    })
  }

  function back() {
    pending.current?.abort()
    setSeries(null)
    setFailure('')
    setLoading(false)
  }

  const progress = series && new Map(history.filter(entry => entry.sourceId === source.id && entry.itemId === series.id)
    .map(entry => [entry.episodeId, entry]))

  return (
    <div className="djp-catalog-view" hidden={hidden}>
      <header ref={head} className="djp-catalog-head" tabIndex={-1}>
        <IconButton label={t(series ? 'sourceBack' : 'sourcesBack')} onClick={series ? back : onBack}><IBack size={21} /></IconButton>
        <h2>{series?.title ?? t(source.label)}</h2>
        {entered && !series && <IconButton label={t('sourceRefresh')} disabled={loading} onClick={() => loadPage(1, query, true)}>
          <IRefresh />
        </IconButton>}
        <button type="button" className="djp-history-link" aria-label={t('historyTitle')} title={t('historyTitle')} onClick={onHistory}>
          <IHistory size={18} />{t('historyNav')}
        </button>
      </header>
      {!series && allowed && <div className="djp-source-tools">
        <form onSubmit={event => {
          event.preventDefault()
          loadPage(1, input.trim())
        }}>
          <input type="search" aria-label={t('sourceSearch')} placeholder={t('sourceSearch')} value={input}
            maxLength={100} onChange={event => setInput(event.currentTarget.value)} />
          <button type="submit" className="djp-text-button">{t('search')}</button>
        </form>
      </div>}
      {!allowed ? <SourceAccess onAccept={onAccept} t={t} /> : (
        <div ref={content} className="djp-catalog-content">
          {(loading || !entered) && <p className="djp-status" role="status">{t(series ? 'sourceLoadingEpisodes' : 'sourceLoading')}</p>}
          {failure && <div className="djp-feedback" role="alert">
            <span>{t(failure)}</span>
            <button type="button" className="djp-primary" onClick={() => series ? openItem(series) : loadPage(page, query, true)}>{t('retry')}</button>
          </div>}
          {series && !loading && !failure && <EpisodeList episodes={episodes} progress={progress}
                current={current?.sourceId === source.id && current.itemId === series.id ? current.episodeId : undefined}
                onSelect={(episode, resume) => onPlay(source, series, episodes, episode,
                  resume?.seconds < resume?.duration ? resume : undefined)} t={t} />}
          {items.length > 0 && <ul className="djp-gallery" aria-label={t('sourceTitle')} hidden={Boolean(series)}>
            {items.map(item => (
              <li key={item.id}>
                <button type="button" className="djp-gallery-card" value={item.id} title={item.title} onClick={() => openItem(item)}>
                  <Poster item={item} loadCover={source.loadCover} t={t} />
                  <strong>{item.title}</strong>
                  {Number.isInteger(item.episodeCount) && item.episodeCount > 0 &&
                    <small>{t('episodeCount').replace('{count}', item.episodeCount)}</small>}
                </button>
              </li>
            ))}
          </ul>}
          {entered && !loading && !failure && (series ? episodes : items).length === 0 &&
            <p className="djp-status" role="status">{t(!series && query ? 'sourceNoResults' : 'sourceEmpty')}</p>}
          {!series && entered && !loading && !failure && (hasMore || page > 1) && <nav className="djp-catalog-pages" aria-label={t('sourcePages')}>
            <button type="button" className="djp-text-button" disabled={page === 1} onClick={() => turnPage(page - 1)}>{t('previousPage')}</button>
            <span>{t('pageNumber').replace('{page}', page)}</span>
            <button type="button" className="djp-text-button" disabled={!hasMore} onClick={() => turnPage(page + 1)}>{t('nextPage')}</button>
          </nav>}
        </div>
      )}
    </div>
  )
}
