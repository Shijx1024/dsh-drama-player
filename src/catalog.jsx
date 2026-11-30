import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { IBack, IChevronRight, IClose, IHistory, IPlayF, IRefresh } from './hghub-icons.jsx'
import { SearchIcon } from './library-icons.jsx'
import { IconButton } from './player-controls.jsx'
import { episodePages } from './episode-pages.js'
import { catalogName, historySourceName, hongguoId } from './sources.js'
import { seriesPlaybackTarget, watchPercentage } from './watch-history.js'
import portrait from './art/deepseek-girl.webp'
import { SettingsIcon, SourceMark } from './home-icons.jsx'

export function EpisodeList({ episodes, current, progress, onSelect, t }) {
  const { pages, anchor, page } = useMemo(() => episodePages(episodes, current, progress), [episodes, current, progress])
  const [chosen, setChosen] = useState(null)
  const selected = chosen && chosen.anchor === anchor && chosen.page < pages.length ? chosen.page : page
  if (!pages.length) return null
  return (
    <>
      {pages.length > 1 && <select className="djp-episode-range" aria-label={t('episodeRangePicker')}
        value={selected} onChange={event => setChosen({ anchor, page: Number(event.currentTarget.value) })}>
        {pages.map((group, index) => <option key={index} value={index}>
          {group.length === 1 ? t('episodeLabel').replace('{number}', group[0].number)
            : t('episodeRange').replace('{first}', group[0].number).replace('{last}', group.at(-1).number)}
        </option>)}
      </select>}
      <ol className="djp-episodes" aria-label={t('sourceEpisodes')}>
        {pages[selected].map(episode => {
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
    </>
  )
}

export function SourceAccess({ sourceName, onAccept, onCancel, continueLabel, t }) {
  return (
    <div className="djp-source-entry">
      <p>{t('sourceAge').replace('{source}', sourceName)}</p>
      <button type="button" className="djp-primary" autoFocus={Boolean(onCancel)} onClick={onAccept}>{continueLabel ?? t('sourceEnter')}</button>
      {onCancel && <button type="button" className="djp-text-button" onClick={onCancel}>{t('cancel')}</button>}
    </div>
  )
}

export function SourceHome({
  sources, active, hidden, continuations, sourceNames, resumeBusy, resumeError,
  onOpen, onContinue, onHistory, onSettings, t,
}) {
  const head = useRef(null)
  const trigger = useRef(null)
  useLayoutEffect(() => {
    if (!active || resumeBusy) return
    const target = trigger.current?.isConnected ? trigger.current : head.current
    target.focus({ preventScroll: true })
  }, [active, resumeBusy])
  useLayoutEffect(() => {
    if (!active || resumeBusy || !trigger.current || trigger.current.isConnected) return
    trigger.current = null
    if (document.activeElement === document.body) head.current.focus({ preventScroll: true })
  }, [active, resumeBusy, continuations])

  return (
    <div className="djp-catalog-view djp-source-home" hidden={hidden}
      onClickCapture={event => { trigger.current = event.target.closest('button') }}>
      <div className="djp-source-home-body">
        <header className="djp-masthead">
          <img className="djp-portrait" src={portrait} alt="" draggable={false} width="540" height="485" />
          <h2 ref={head} tabIndex={-1} aria-label={t('title')}><span>DeepSeek娘</span><span>{t('playerNoun')}</span></h2>
          <button type="button" className="djp-history-link" onClick={onHistory}>
            <IHistory size={16} />{t('historyTitle')}
          </button>
        </header>
        {continuations.length > 0 && <section className="djp-recent" aria-label={t('continueWatching')}>
          <h3>{t('continueWatching')}</h3>
          {continuations.map(target => {
            const { entry, episodeNumber, resume } = target
            return <button type="button" key={target.key} className="djp-continue"
              disabled={resumeBusy} onClick={() => onContinue(target)}>
              <i className="djp-continue-play"><IPlayF size={14} /></i>
              <strong>{entry.title}</strong>
              <span>{historySourceName(entry, sourceNames, t)}
                {entry.episodic && ' · ' + t(resume ? 'resumeEpisode' : 'startEpisode').replace('{number}', episodeNumber)}</span>
              {resume && <>
                <small>{watchPercentage(resume)}%</small>
                <progress aria-hidden="true" max={resume.duration} value={resume.seconds} />
              </>}
            </button>
          })}
        </section>}
        {resumeBusy && <p className="djp-status" role="status">{t('sourceLoadingEpisodes')}</p>}
        {resumeError && <p className="djp-history-feedback" role="alert">{t(resumeError)}</p>}
        <section className="djp-source-section" aria-label={t('sourceSelect')}>
          <div className="djp-section-head">
            <h3>{t('sourceSelect')}</h3>
            <button type="button" className="djp-text-button" onClick={onSettings}>
              <SettingsIcon />{t('sourceSettings')}
            </button>
          </div>
          {sources.length > 0 ? (
            <ul className="djp-source-list">
              {sources.map(source => (
                <li key={source.id}>
                  <button type="button" className="djp-source-tile" title={catalogName(source, t)} onClick={() => onOpen(source.id)}>
                    <SourceMark id={source.id} />
                    <strong>{catalogName(source, t)}</strong>
                    <IChevronRight size={19} />
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="djp-status">{t('noEnabledSources')}</p>}
        </section>
      </div>
    </div>
  )
}

function GalleryCard({ item, loadCover, onRefresh, refreshing, entry, onOpen, onDetailCover, t }) {
  const root = useRef(null)
  const card = useRef(null)
  const [loadedUrl, setLoadedUrl] = useState(null)
  const [phase, setPhase] = useState(item.cover === undefined ? 'missing' : item.cover === null ? 'failed' : 'loading')
  const [attempt, setAttempt] = useState(0)
  const [lookupExpired, setLookupExpired] = useState(false)
  const url = typeof item.cover === 'string' ? item.cover : loadedUrl

  useEffect(() => {
    if (onDetailCover && url && phase !== 'failed') onDetailCover(url)
  }, [onDetailCover, url, phase])

  useEffect(() => {
    if (item.cover !== true) return
    const request = new AbortController()
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      observer.disconnect()
      loadCover(item.id, request.signal).then(
        data => {
          if (request.signal.aborted) return
          if (typeof data === 'string' && data.trim()) setLoadedUrl(data)
          else setPhase('failed')
        },
        error => {
          if (request.signal.aborted) return
          setLookupExpired(error?.message === 'sourceNoCover' || error?.message === 'hongguoNoCover')
          setPhase('failed')
        },
      )
    }, { rootMargin: '120px' })
    observer.observe(root.current)
    return () => { observer.disconnect(); request.abort() }
  }, [item.cover, item.id, loadCover, attempt])

  async function retryCover() {
    card.current.focus({ preventScroll: true })
    if (item.cover === null) {
      await onRefresh()
      return
    }
    if (lookupExpired && !await onRefresh()) return
    setLoadedUrl(null)
    setLookupExpired(false)
    setPhase('loading')
    setAttempt(current => current + 1)
  }

  return (
    <li>
      <button type="button" ref={card} className="djp-gallery-card" value={item.id} title={item.title}
        onClick={() => onOpen(item, phase === 'ready' ? url : null, card.current)}>
        <span ref={root} className="djp-poster" data-cover={phase}>
          {phase !== 'ready' && <span className="djp-poster-fallback">
            <IPlayF size={23} />
            {phase === 'missing' && <span>{t('noCover')}</span>}
            {phase === 'failed' && <span>{t('coverLoadFailed')}</span>}
          </span>}
          {url && phase !== 'failed' && <img key={attempt} src={url} alt="" draggable={false} loading="lazy" decoding="async"
            referrerPolicy="no-referrer" onLoad={() => setPhase('ready')} onError={() => setPhase('failed')} />}
          {Number.isInteger(item.episodeCount) && item.episodeCount > 0 &&
            <span className="djp-poster-count">{t('episodeCount').replace('{count}', item.episodeCount)}</span>}
          {entry && <progress className="djp-library-progress" aria-hidden="true" max={entry.duration} value={entry.seconds} />}
        </span>
        <strong>{item.title}</strong>
        {entry && <small className="djp-card-progress">
          {entry.episodic && t('catalogLastEpisode').replace('{number}', entry.episodeNumber) + ' · '}
          {t('historyPercent').replace('{percent}', watchPercentage(entry))}
        </small>}
      </button>
      {phase === 'failed' && <button type="button" className="djp-cover-retry" disabled={refreshing}
        aria-label={t('coverRetryFor').replace('{title}', item.title)} onClick={retryCover}>{t('coverRetry')}</button>}
    </li>
  )
}

const hongguoModes = { discover: 'hongguoDiscover', browse: 'hongguoExplore', rank: 'hongguoRank', recommend: 'hongguoRecommend' }
const hongguoGenres = { short_play: 'hongguoLiveAction', comic_series: 'hongguoComics', ai_series: 'hongguoAiSeries' }
const hongguoSorts = { online_time: 'hongguoNew', hot_score: 'hongguoHot', hot_collect: 'hongguoMostSaved' }
const filterLabels = { theme: 'hongguoTheme', setting: 'hongguoSetting', background: 'hongguoBackground' }
const hongguoBoards = { hot: 'hongguoHotRank', new: 'hongguoNewRank' }

function HongguoCatalogOptions({ scope, searching, active, source, onChange, t }) {
  const [expanded, setExpanded] = useState(false)
  const [selector, setSelector] = useState(null)
  const [revision, setRevision] = useState(0)
  const { genre, mode, board, sort, filters } = scope
  const showFilters = expanded && mode === 'browse' && !searching
  useEffect(() => {
    if (!active || !showFilters) return
    const controller = new AbortController()
    setSelector(null)
    source.filters(genre, controller.signal).then(groups => {
      if (!controller.signal.aborted) setSelector({ genre, groups })
    }, error => {
      if (!controller.signal.aborted) setSelector({ genre, error: error.message })
    })
    return () => controller.abort()
  }, [source, genre, showFilters, active, revision])
  const selected = selector?.genre === genre ? selector : null
  const filterCount = Object.keys(filters).length

  return <>
    <nav className="djp-hongguo-tabs" aria-label={t('hongguoCatalogViews')}>
      {Object.entries(hongguoModes).map(([value, label]) => <button key={value} type="button"
        className="djp-text-button" aria-pressed={!searching && mode === value}
        onClick={() => { if (mode !== value || searching) onChange({ mode: value }) }}>{t(label)}</button>)}
    </nav>
    {!searching && (mode === 'browse' || mode === 'rank') && <div className="djp-catalog-filters">
      <select aria-label={t('hongguoGenre')} value={genre} onChange={event => onChange({ genre: event.currentTarget.value, filters: {} })}>
        {Object.entries(hongguoGenres).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
      </select>
      {mode === 'rank' ? <select aria-label={t('hongguoRank')} value={board} onChange={event => onChange({ board: event.currentTarget.value })}>
        {Object.entries(hongguoBoards).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
      </select> : <>
        <select aria-label={t('hongguoSort')} value={sort} onChange={event => onChange({ sort: event.currentTarget.value })}>
          {Object.entries(hongguoSorts).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
        </select>
        <button type="button" className="djp-text-button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
          {t('hongguoFilters')}{filterCount ? ` (${filterCount})` : ''}
        </button>
      </>}
    </div>}
    {showFilters && <div className="djp-explore-filters">
      {selected?.error ? <div className="djp-feedback">
        <span role="alert">{t(selected.error)}</span>
        <button type="button" className="djp-text-button" onClick={() => setRevision(value => value + 1)}>{t('retry')}</button>
      </div> : selected ? selected.groups.map(group => <label key={group.key}>
        <span>{t(filterLabels[group.key])}</span>
        <select value={filters[group.key] ?? ''} onChange={event => {
          const value = event.currentTarget.value
          const next = { ...filters }
          if (value) next[group.key] = value
          else delete next[group.key]
          onChange({ filters: next })
        }}>
          <option value="">{t('hongguoAll')}</option>
          {group.options.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>) : <span className="djp-status" role="status">{t('sourceLoading')}</span>}
      {filterCount > 0 && <button type="button" className="djp-text-button" onClick={() => onChange({ filters: {} })}>{t('hongguoResetFilters')}</button>}
    </div>}
  </>
}

export function Catalog({
  source, active, hidden, current, allowed, history, onBack, onAccept, onHistory, onPlay, t,
}) {
  const pending = useRef(null)
  const head = useRef(null)
  const content = useRef(null)
  const searchField = useRef(null)
  const focusAfterLoad = useRef(null)
  const returnCard = useRef(null)
  const [entered, setEntered] = useState(false)
  const [items, setItems] = useState([])
  const [series, setSeries] = useState(null)
  const [detailCover, setDetailCover] = useState(null)
  const [episodes, setEpisodes] = useState([])
  const [input, setInput] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [scope, setScope] = useState({ genre: 'short_play', sort: 'online_time', mode: 'discover', board: 'hot', filters: {} })
  const [sections, setSections] = useState([])
  const cursors = useRef(new Map())
  const hongguo = source.id === hongguoId
  const discover = hongguo && !query && scope.mode === 'discover'
  const recommending = hongguo && !query && scope.mode === 'recommend'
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
      const { id, clicked, scrollTop } = returnCard.current
      returnCard.current = null
      const card = clicked?.isConnected ? clicked
        : Array.from(content.current.querySelectorAll('.djp-gallery-card')).find(button => button.value === id)
      if (card) {
        content.current.scrollTop = scrollTop
        card.focus({ preventScroll: true })
        return
      }
    }
    head.current.focus({ preventScroll: true })
  }, [active, series])
  useLayoutEffect(() => {
    if (!active || loading || !focusAfterLoad.current) return
    const { itemId } = focusAfterLoad.current
    focusAfterLoad.current = null
    const cards = Array.from(content.current.querySelectorAll('.djp-gallery-card'))
    const target = (itemId === undefined ? cards[0] : cards.find(button => button.value === itemId)) ?? head.current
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
        return true
      }
    } catch (error) {
      if (!controller.signal.aborted) setFailure(error)
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
    return false
  }

  function loadPage(next, keyword, refresh = false, nextScope = scope) {
    const changed = nextScope !== scope || keyword !== query
    const keepPosition = refresh && next === page && !changed
    if (changed || next === 1) cursors.current.clear()
    const cursor = cursors.current.get(next)
    returnCard.current = null
    setPage(next)
    setQuery(keyword)
    setSeries(null)
    if (!keepPosition) {
      setItems([])
      setSections([])
      setHasMore(false)
    }
    return load(signal => source.list({ page: next, query: keyword, refresh,
      ...(hongguo && { ...nextScope, cursor }),
    }, signal), result => {
      setItems(result.items)
      setSections(result.sections ?? [])
      setHasMore(result.hasMore)
      if (result.cursor) cursors.current.set(next + 1, result.cursor)
      else cursors.current.delete(next + 1)
    }, !keepPosition)
  }

  function changeScope(changes) {
    const nextScope = { ...scope, ...changes }
    setScope(nextScope)
    setInput('')
    void loadPage(1, '', false, nextScope)
  }

  function resetSearch() {
    setInput('')
    searchField.current.focus()
    if (query) void loadPage(1, '')
  }

  function turnPage(next) {
    focusAfterLoad.current = {}
    loadPage(next, query)
  }

  function refreshCover(itemId) {
    focusAfterLoad.current = { itemId: String(itemId) }
    return loadPage(page, query, true)
  }

  function openItem(item, cover = null, clicked) {
    if (!series) returnCard.current = { id: String(item.id), clicked, scrollTop: content.current.scrollTop }
    if (series?.id !== item.id) setDetailCover(cover)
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
    setDetailCover(null)
    setFailure(null)
    setLoading(false)
  }

  const progress = series && new Map(history.filter(entry => entry.sourceId === source.id && entry.itemId === series.id)
    .map(entry => [entry.episodeId, entry]))
  const target = series && seriesPlaybackTarget(episodes, progress)
  const byId = new Map(items.map(item => [item.id, item]))
  const cards = rows => rows.map(item => <GalleryCard key={JSON.stringify([item.id, item.cover])} item={item} loadCover={source.loadCover}
    onDetailCover={series?.id === item.id ? setDetailCover : undefined}
    onRefresh={() => refreshCover(item.id)} refreshing={loading} entry={latestByItem.get(item.id)} onOpen={openItem} t={t} />)

  return (
    <div className="djp-catalog-view djp-library-view" hidden={hidden}>
      <header className="djp-catalog-head">
        <h2 ref={head} tabIndex={-1}>{series?.episodic ? t('selectEpisode') : catalogName(source, t)}</h2>
        <IconButton label={t(series ? 'sourceBack' : 'sourcesBack')} onClick={series ? back : onBack}><IBack size={21} /></IconButton>
        {entered && !series && <IconButton label={t('sourceRefresh')} disabled={loading} onClick={() => loadPage(page, query, true)}>
          <IRefresh />
        </IconButton>}
        <button type="button" className="djp-history-link" aria-label={t('historyTitle')} title={t('historyTitle')} onClick={onHistory}>
          <IHistory size={18} /><span>{t('historyNav')}</span>
        </button>
      </header>
      {!series && allowed && <div className="djp-source-tools">
        <form className="djp-library-search" role="search" onSubmit={event => {
          event.preventDefault()
          loadPage(1, input.trim())
        }}>
          <input ref={searchField} type="search" aria-label={t('sourceSearch')} placeholder={t('sourceSearch')} value={input}
            maxLength={100} onChange={event => setInput(event.currentTarget.value)}
            onKeyDown={event => {
              if (event.key === 'Escape' && !event.nativeEvent.isComposing && (input || query)) {
                event.preventDefault()
                event.stopPropagation()
                resetSearch()
              }
            }} />
          {(input || query) && <IconButton label={t('historyResetSearch')} onClick={resetSearch}><IClose size={15} /></IconButton>}
          <button type="submit" className="djp-search-submit" aria-label={t('search')} title={t('search')}><SearchIcon /></button>
        </form>
        {hongguo && <HongguoCatalogOptions scope={scope} searching={Boolean(query)} active={active}
          source={source} onChange={changeScope} t={t} />}
      </div>}
      {!allowed ? <SourceAccess sourceName={catalogName(source, t)} onAccept={onAccept} t={t} /> : (
        <div ref={content} className="djp-catalog-content" aria-busy={loading}>
          {series?.episodic && <div className="djp-series-summary">
            {detailCover && <img src={detailCover} alt="" draggable={false} referrerPolicy="no-referrer"
              onError={() => setDetailCover(null)} />}
            <div>
              <h3>{series.title}</h3>
              <p>{catalogName(source, t)}</p>
            </div>
          </div>}
          {(!entered || (loading && (series || items.length === 0))) &&
            <p className="djp-status" role="status">{t(series ? 'sourceLoadingEpisodes' : 'sourceLoading')}</p>}
          {failure && <div className="djp-feedback" role="alert">
            <span>{t(failure.message)}
              {failure.field && <small className="djp-catalog-field">{t('jsonFormatField').replace('{field}', failure.field)}</small>}
            </span>
            <button type="button" className="djp-primary" onClick={() => {
              if (series) openItem(series)
              else if (failure.message === 'hongguoFiltersChanged') changeScope({ filters: {} })
              else void loadPage(failure.message === 'hongguoCatalogExpired' ? 1 : page, query, true)
            }}>{t('retry')}</button>
          </div>}
          {target && !loading && !failure && <button type="button" className="djp-primary djp-series-play"
            onClick={() => onPlay(source, series, episodes, target.episode, target.resume)}>
            <IPlayF size={16} />{t(target.label).replace('{number}', target.episode.number)}
            {target.label === 'resumeEpisode' && <small>{watchPercentage(target.resume)}%</small>}
          </button>}
          {series && episodes.length > 0 && !loading && !failure && <>
            <div className="djp-episode-list-heading"><h3>{t('sourceEpisodes')}</h3>
              <small>{t('episodeCount').replace('{count}', episodes.length)}</small>
            </div>
            <EpisodeList episodes={episodes} progress={progress}
                current={current?.sourceId === source.id && current.itemId === series.id ? current.episodeId : undefined}
                onSelect={(episode, resume) => onPlay(source, series, episodes, episode,
                  resume?.seconds < resume?.duration ? resume : undefined)} t={t} /></>}
          {discover ? <div className="djp-discovery" hidden={Boolean(series)}>
            {sections.map(section => <section key={section.key + (section.title ?? '')}>
              <div className="djp-discovery-head"><h3>{section.title ?? t(section.key === 'hot' ? 'hongguoHotRank' : 'hongguoLatest')}</h3>
                {section.key !== 'topic' && <button type="button" className="djp-text-button"
                  onClick={() => changeScope({ mode: 'rank', genre: 'short_play', board: section.key })}>{t('hongguoViewRank')}</button>}
              </div>
              {section.ids.length > 0 ? <ul className="djp-gallery">{cards(section.ids.map(id => byId.get(id)))}</ul>
                : <p className="djp-status">{t(section.failed ? 'hongguoSectionFailed' : 'sourceEmpty')}</p>}
            </section>)}
          </div> : items.length > 0 && <ul className="djp-gallery" aria-label={t('sourceTitle')} hidden={Boolean(series)}>{cards(items)}</ul>}
          {entered && !loading && !failure && (series ? episodes.length === 0 : !items.length && !sections.length) &&
            <div className="djp-library-empty">
              {query && !series && <SearchIcon size={24} />}
              <p className="djp-status" role="status">{t(!series && query ? 'sourceNoResults' : 'sourceEmpty')}</p>
            </div>}
          {!series && recommending && items.length > 0 && !failure && <button type="button" className="djp-text-button djp-recommend-next"
            disabled={loading} onClick={() => void loadPage(hasMore ? page + 1 : 1, '', !hasMore)}>{t('hongguoAnotherBatch')}</button>}
          {!series && !recommending && entered && !failure && (hasMore || page > 1) && <nav className="djp-catalog-pages" aria-label={t('sourcePages')}>
            <button type="button" className="djp-text-button" disabled={loading || page === 1} onClick={() => turnPage(page - 1)}>{t('previousPage')}</button>
            <span>{t('pageNumber').replace('{page}', page)}</span>
            <button type="button" className="djp-text-button" disabled={loading || !hasMore} onClick={() => turnPage(page + 1)}>{t('nextPage')}</button>
          </nav>}
        </div>
      )}
    </div>
  )
}
