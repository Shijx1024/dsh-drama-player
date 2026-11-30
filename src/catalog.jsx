import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { IBack, IChevronRight, IHistory, IPlayF, IRefresh } from './hghub-icons.jsx'
import { IconButton } from './player-controls.jsx'
import { catalogName, historySourceName } from './sources.js'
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
  sources, active, hidden, returnSource, continuation, sourceNames, resumeBusy, resumeError,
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
                  <strong>{catalogName(source, t)}</strong>
                  <IChevronRight size={19} />
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="djp-status">{t('noEnabledSources')}</p>}
        {continuation && <button type="button" className="djp-continue" disabled={resumeBusy} onClick={() => onContinue(continuation)}>
          <strong>{t('continueWatching')}</strong>
          <span>{historySourceName(continuation, sourceNames, t) + ' · ' + continuation.title}
            {continuation.episodic && ' · ' + t('episodeLabel').replace('{number}', continuation.episodeNumber)}</span>
          <small>{watchPercentage(continuation)}%</small>
        </button>}
        {resumeBusy && <p className="djp-status" role="status">{t('sourceLoadingEpisodes')}</p>}
        {resumeError && <p className="djp-history-feedback" role="alert">{t(resumeError)}</p>}
      </div>
    </div>
  )
}

function GalleryCard({ item, loadCover, entry, onOpen, t }) {
  const root = useRef(null)
  const card = useRef(null)
  const [loadedUrl, setLoadedUrl] = useState(null)
  const [phase, setPhase] = useState(item.cover === undefined ? 'missing' : item.cover === null ? 'failed' : 'loading')
  const [attempt, setAttempt] = useState(0)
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
  }, [item.cover, item.id, loadCover, attempt])

  function retryCover() {
    card.current.focus({ preventScroll: true })
    setLoadedUrl(null)
    setPhase('loading')
    setAttempt(current => current + 1)
  }

  return (
    <li>
      <button type="button" ref={card} className="djp-gallery-card" value={item.id} title={item.title} onClick={() => onOpen(item)}>
        <span ref={root} className="djp-poster" data-cover={phase}>
          {phase !== 'ready' && <span className="djp-poster-fallback">
            <IPlayF size={23} />
            {phase === 'missing' && <span>{t('noCover')}</span>}
            {phase === 'failed' && <span>{t('coverLoadFailed')}</span>}
          </span>}
          {url && phase !== 'failed' && <img key={attempt} src={url} alt="" draggable={false} loading="lazy" decoding="async"
            referrerPolicy="no-referrer" onLoad={() => setPhase('ready')} onError={() => setPhase('failed')} />}
        </span>
        <strong>{item.title}</strong>
        {entry ? <small className="djp-card-progress">
          {entry.episodic && t('catalogLastEpisode').replace('{number}', entry.episodeNumber) + ' · '}
          {t('historyPercent').replace('{percent}', watchPercentage(entry))}
        </small> : Number.isInteger(item.episodeCount) && item.episodeCount > 0 &&
          <small>{t('episodeCount').replace('{count}', item.episodeCount)}</small>}
      </button>
      {phase === 'failed' && item.cover && <button type="button" className="djp-cover-retry"
        aria-label={t('coverRetryFor').replace('{title}', item.title)} onClick={retryCover}>{t('coverRetry')}</button>}
    </li>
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
  const [failure, setFailure] = useState(null)
  const latestByItem = useMemo(() => {
    const result = new Map()
    for (const entry of history) {
      if (entry.sourceId === source.id && !result.has(entry.itemId)) result.set(entry.itemId, entry)
    }
    return result
  }, [history, source.id])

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

  async function load(request, onSuccess, resetScroll = true) {
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    setEntered(true)
    setFailure(null)
    setLoading(true)
    try {
      const result = await request(controller.signal)
      if (!controller.signal.aborted) {
        if (resetScroll) content.current.scrollTop = 0
        onSuccess(result)
      }
    } catch (error) {
      if (!controller.signal.aborted) setFailure(error)
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  function loadPage(next, keyword, refresh = false) {
    const keepPosition = refresh && next === page && keyword === query
    returnCard.current = null
    setPage(next)
    setQuery(keyword)
    setSeries(null)
    if (!keepPosition) {
      setItems([])
      setHasMore(false)
    }
    void load(signal => source.list({ page: next, query: keyword, refresh }, signal), result => {
      setItems(result.items)
      setHasMore(result.hasMore)
    }, !keepPosition)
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
    setFailure(null)
    setLoading(false)
  }

  const progress = series && new Map(history.filter(entry => entry.sourceId === source.id && entry.itemId === series.id)
    .map(entry => [entry.episodeId, entry]))

  return (
    <div className="djp-catalog-view" hidden={hidden}>
      <header ref={head} className="djp-catalog-head" tabIndex={-1}>
        <IconButton label={t(series ? 'sourceBack' : 'sourcesBack')} onClick={series ? back : onBack}><IBack size={21} /></IconButton>
        <h2>{series?.title ?? catalogName(source, t)}</h2>
        {entered && !series && <IconButton label={t('sourceRefresh')} disabled={loading} onClick={() => loadPage(page, query, true)}>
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
        <div ref={content} className="djp-catalog-content" aria-busy={loading}>
          {(!entered || (loading && (series || items.length === 0))) &&
            <p className="djp-status" role="status">{t(series ? 'sourceLoadingEpisodes' : 'sourceLoading')}</p>}
          {failure && <div className="djp-feedback" role="alert">
            <span>{t(failure.message)}
              {failure.field && <small className="djp-catalog-field">{t('jsonFormatField').replace('{field}', failure.field)}</small>}
            </span>
            <button type="button" className="djp-primary" onClick={() => series ? openItem(series) : loadPage(page, query, true)}>{t('retry')}</button>
          </div>}
          {series && !loading && !failure && <EpisodeList episodes={episodes} progress={progress}
                current={current?.sourceId === source.id && current.itemId === series.id ? current.episodeId : undefined}
                onSelect={(episode, resume) => onPlay(source, series, episodes, episode,
                  resume?.seconds < resume?.duration ? resume : undefined)} t={t} />}
          {items.length > 0 && <ul className="djp-gallery" aria-label={t('sourceTitle')} hidden={Boolean(series)}>
            {items.map(item => <GalleryCard key={JSON.stringify([item.id, item.cover])} item={item} loadCover={source.loadCover}
              entry={latestByItem.get(item.id)} onOpen={openItem} t={t} />)}
          </ul>}
          {entered && !loading && !failure && (series ? episodes : items).length === 0 &&
            <p className="djp-status" role="status">{t(!series && query ? 'sourceNoResults' : 'sourceEmpty')}</p>}
          {!series && entered && !failure && (hasMore || page > 1) && <nav className="djp-catalog-pages" aria-label={t('sourcePages')}>
            <button type="button" className="djp-text-button" disabled={loading || page === 1} onClick={() => turnPage(page - 1)}>{t('previousPage')}</button>
            <span>{t('pageNumber').replace('{page}', page)}</span>
            <button type="button" className="djp-text-button" disabled={loading || !hasMore} onClick={() => turnPage(page + 1)}>{t('nextPage')}</button>
          </nav>}
        </div>
      )}
    </div>
  )
}
