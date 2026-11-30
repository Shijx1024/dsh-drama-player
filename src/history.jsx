import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { IBack, IChevronRight, IClose, IHistory } from './hghub-icons.jsx'
import { SearchIcon, TrashIcon } from './library-icons.jsx'
import { IconButton } from './player-controls.jsx'
import { clearWatchHistory, groupWatchHistory, historyEpisodeLabel, readWatchHistory, removeWatchEntry, watchPercentage } from './watch-history.js'
import { episodeKey, historySourceName } from './sources.js'

export function WatchHistory({
  active, saveFailed, opening, resumeError, backLabel, sourceNames, onBack, onChange, onResume, t,
}) {
  const heading = useRef(null)
  const confirmBox = useRef(null)
  const confirmTrigger = useRef(null)
  const searchField = useRef(null)
  const content = useRef(null)
  const [entries, setEntries] = useState(null)
  const [readAttempt, setReadAttempt] = useState(0)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(null)
  const [clearing, setClearing] = useState(false)
  const [filter, setFilter] = useState('')
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState(new Set())
  const dateFormat = useMemo(() => new Intl.DateTimeFormat(document.documentElement.lang || undefined,
    { year: 'numeric', month: 'numeric', day: 'numeric' }), [])
  const filterChoices = useMemo(() => {
    const choices = new Map()
    for (const entry of entries ?? []) {
      if (!choices.has(entry.sourceId)) choices.set(entry.sourceId, historySourceName(entry, sourceNames, t))
    }
    return choices
  }, [entries, sourceNames, t])
  const activeFilter = filterChoices.has(filter) ? filter : ''
  const episodeLabel = t('episodeLabel')
  const groups = useMemo(() => groupWatchHistory(entries ?? [], { sourceId: activeFilter, query, episodeLabel }),
    [entries, activeFilter, query, episodeLabel])

  useLayoutEffect(() => {
    if (active) heading.current.focus({ preventScroll: true })
  }, [active])
  useLayoutEffect(() => {
    if (!active) return
    if (confirm) {
      confirmBox.current.focus()
    } else if (confirmTrigger.current) {
      const button = confirmTrigger.current
      confirmTrigger.current = null
      if (error) {
        content.current.scrollTop = 0
        heading.current.focus({ preventScroll: true })
      } else {
        const target = button.isConnected ? button : searchField.current ?? heading.current
        target.focus()
      }
    } else if (opening || error || resumeError) content.current.scrollTop = 0
  }, [active, confirm, opening, error, resumeError])
  useEffect(() => {
    if (!active) return
    setError('')
    const controller = new AbortController()
    readWatchHistory().then(
      history => { if (!controller.signal.aborted) setEntries(history.entries) },
      () => { if (!controller.signal.aborted) setError('historyReadFailed') },
    )
    return () => controller.abort()
  }, [active, readAttempt])

  function confirmRemoval(record, button) {
    confirmTrigger.current = button
    setError('')
    setConfirm(record)
  }

  async function remove() {
    setClearing(true)
    try {
      const history = await (confirm === 'all' ? clearWatchHistory() : removeWatchEntry(confirm))
      setEntries(history.entries)
      if (!history.entries.length) {
        setQuery('')
        setFilter('')
        setExpanded(new Set())
      }
      setError('')
      onChange(history.entries)
    } catch {
      setError(confirm === 'all' ? 'historyClearFailed' : 'historyDeleteFailed')
    } finally {
      setClearing(false)
      setConfirm(null)
    }
  }

  return (
    <div className="djp-catalog-view djp-library-view">
      <header className="djp-catalog-head">
        <h2 ref={heading} tabIndex={-1}>{t('historyTitle')}</h2>
        <IconButton label={t(backLabel)} onClick={onBack}><IBack size={21} /></IconButton>
        {Boolean(entries?.length) && <button type="button" className="djp-text-button"
          disabled={opening || Boolean(confirm)} onClick={event => confirmRemoval('all', event.currentTarget)}>{t('historyClear')}</button>}
      </header>
      {Boolean(entries?.length) && <div className="djp-source-tools">
        <div className="djp-library-search">
          <SearchIcon />
          <input ref={searchField} type="search" maxLength={100} aria-label={t('historySearch')} placeholder={t('historySearch')}
            value={query} disabled={Boolean(confirm) || opening} onChange={event => setQuery(event.currentTarget.value)}
            onKeyDown={event => {
              if (event.key === 'Escape' && !event.nativeEvent.isComposing && query) {
                event.preventDefault()
                event.stopPropagation()
                setQuery('')
              }
            }} />
          {query && <IconButton label={t('historyResetSearch')} disabled={Boolean(confirm) || opening} onClick={() => {
            setQuery('')
            searchField.current.focus()
          }}><IClose size={15} /></IconButton>}
        </div>
        {filterChoices.size > 1 && <select className="djp-history-filter" aria-label={t('historySourceFilter')}
          value={activeFilter} disabled={Boolean(confirm) || opening} onChange={event => setFilter(event.currentTarget.value)}>
          <option value="">{t('historyAllSources')}</option>
          {[...filterChoices].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>}
      </div>}
      <div ref={content} className="djp-catalog-content">
        {confirm && <div ref={confirmBox} className="djp-history-confirm" tabIndex={-1}
          role="group" aria-label={t(confirm === 'all' ? 'historyClearPrompt' : 'historyDeletePrompt')}
          onKeyDown={event => { if (event.key === 'Escape' && !clearing) { event.stopPropagation(); setConfirm(null) } }}>
          <p>{t(confirm === 'all' ? 'historyClearPrompt' : 'historyDeletePrompt')}</p>
          {confirm !== 'all' && <strong>{historySourceName(confirm, sourceNames, t)} · {confirm.title}
            {confirm.episodic && ' · ' + historyEpisodeLabel(confirm, episodeLabel)}</strong>}
          <div>
            <button type="button" className="djp-text-button" disabled={clearing} onClick={() => setConfirm(null)}>{t('cancel')}</button>
            <button type="button" className="djp-primary" disabled={clearing} onClick={() => void remove()}>
              {t(confirm === 'all' ? 'historyClearConfirm' : 'historyDeleteConfirm')}
            </button>
          </div>
        </div>}
        {(error || resumeError) && <div className="djp-feedback djp-history-feedback">
          <span role="alert">{t(error || resumeError)}</span>
          {error === 'historyReadFailed' && <button type="button" className="djp-text-button" onClick={() => {
            heading.current.focus({ preventScroll: true })
            setReadAttempt(value => value + 1)
          }}>{t('retry')}</button>}
        </div>}
        {saveFailed && !error && !resumeError && <p className="djp-history-feedback" role="alert">{t('historySaveFailed')}</p>}
        {opening && <p className="djp-status" role="status">{t('sourceLoadingEpisodes')}</p>}
        {entries === null && !error && <p className="djp-status" role="status">{t('historyLoading')}</p>}
        {entries?.length === 0 && <div className="djp-library-empty"><IHistory size={26} />
          <p className="djp-status" role="status">{t('historyEmpty')}</p>
        </div>}
        {Boolean(entries?.length) && !groups.length && <div className="djp-library-empty">
          <SearchIcon size={24} />
          <span role="status">{t('historyNoResults')}</span>
        </div>}
        {groups.length > 0 && <ul className="djp-history-groups" aria-label={t('historyTitle')}>
          {groups.map(group => {
            const [latest] = group.entries
            const isExpanded = expanded.has(group.key)
            const visible = isExpanded ? group.entries : [latest]
            return <li key={group.key} className="djp-history-group">
              <header>
                <h3>{latest.title}</h3>
                <div className="djp-history-meta">
                  <small>{historySourceName(latest, sourceNames, t)}</small>
                  {Number.isFinite(latest.updatedAt) && <time dateTime={new Date(latest.updatedAt).toISOString()}>
                    {dateFormat.format(latest.updatedAt)}
                  </time>}
                </div>
              </header>
              <ul className="djp-history-episodes">
                {visible.map(entry => {
                  const label = entry.episodic ? historyEpisodeLabel(entry, episodeLabel)
                    : t(entry.seconds < entry.duration ? 'continueWatching' : 'replay')
                  const percent = t('historyPercent').replace('{percent}', watchPercentage(entry))
                  const recordLabel = [entry.title, label, percent].join(' · ')
                  return <li key={episodeKey(entry)}>
                    <button type="button" className="djp-history-resume" disabled={opening || Boolean(confirm)}
                      aria-label={recordLabel} onClick={() => onResume(entry)}>
                      <span>{label}{entry.preview && ' · ' + t('sourcePreview')}</span>
                      <small className="djp-history-percent">{percent}</small>
                      <IChevronRight size={17} />
                      <progress className="djp-library-progress" aria-hidden="true" max={entry.duration} value={entry.seconds} />
                    </button>
                    <IconButton label={t('historyDeleteFor').replace('{title}', entry.title).replace('{episode}', label)}
                      disabled={opening || Boolean(confirm)} onClick={event => confirmRemoval(entry, event.currentTarget)}>
                      <TrashIcon />
                    </IconButton>
                  </li>
                })}
              </ul>
              {group.entries.length > 1 && <button type="button" className="djp-text-button" aria-expanded={isExpanded}
                disabled={opening || Boolean(confirm)}
                onClick={() => setExpanded(current => {
                  const next = new Set(current)
                  if (next.has(group.key)) next.delete(group.key)
                  else next.add(group.key)
                  return next
                })}>
                {t(isExpanded ? 'historyCollapse' : 'historyExpand').replace('{count}', group.entries.length - 1)}
              </button>}
            </li>
          })}
        </ul>}
      </div>
    </div>
  )
}
