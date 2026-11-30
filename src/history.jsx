import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { IBack, IChevronRight, IClose } from './hghub-icons.jsx'
import { IconButton } from './player-controls.jsx'
import { clearWatchHistory, groupWatchHistory, readWatchHistory, removeWatchEntry, watchPercentage } from './watch-history.js'
import { episodeKey, historySourceName } from './sources.js'

export function WatchHistory({
  active, saveFailed, opening, resumeError, backLabel, sourceNames, onBack, onChange, onResume, t,
}) {
  const heading = useRef(null)
  const confirmBox = useRef(null)
  const content = useRef(null)
  const [entries, setEntries] = useState(null)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(null)
  const [clearing, setClearing] = useState(false)
  const [filter, setFilter] = useState('')
  const [expanded, setExpanded] = useState(new Set())
  const filterChoices = useMemo(() => {
    const choices = new Map()
    for (const entry of entries ?? []) {
      if (!choices.has(entry.sourceId)) choices.set(entry.sourceId, historySourceName(entry, sourceNames, t))
    }
    return choices
  }, [entries, sourceNames, t])
  const activeFilter = filterChoices.has(filter) ? filter : ''
  const groups = useMemo(() => groupWatchHistory(activeFilter
    ? entries.filter(entry => entry.sourceId === activeFilter) : entries ?? []), [entries, activeFilter])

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

  async function remove() {
    setClearing(true)
    try {
      const history = await (confirm === 'all' ? clearWatchHistory() : removeWatchEntry(confirm))
      setEntries(history.entries)
      setError('')
      onChange(history.entries)
    } catch {
      setError(confirm === 'all' ? 'historyClearFailed' : 'historyDeleteFailed')
    } finally {
      setClearing(false)
      setConfirm(null)
      heading.current?.focus({ preventScroll: true })
    }
  }

  return (
    <div className="djp-catalog-view">
      <header ref={heading} className="djp-catalog-head" tabIndex={-1}>
        <IconButton label={t(backLabel)} onClick={onBack}><IBack size={21} /></IconButton>
        <h2>{t('historyTitle')}</h2>
        {Boolean(entries?.length) && <button type="button" className="djp-text-button"
          disabled={opening || Boolean(confirm)} onClick={() => { setError(''); setConfirm('all') }}>{t('historyClear')}</button>}
      </header>
      <div ref={content} className="djp-catalog-content">
        {confirm && <div ref={confirmBox} className="djp-history-confirm" tabIndex={-1}>
          <p>{t(confirm === 'all' ? 'historyClearPrompt' : 'historyDeletePrompt')}</p>
          <div>
            <button type="button" className="djp-text-button" disabled={clearing} onClick={() => {
              setConfirm(null)
              heading.current.focus({ preventScroll: true })
            }}>{t('cancel')}</button>
            <button type="button" className="djp-primary" disabled={clearing} onClick={() => void remove()}>
              {t(confirm === 'all' ? 'historyClearConfirm' : 'historyDeleteConfirm')}
            </button>
          </div>
        </div>}
        {(error || resumeError) && <p className="djp-history-feedback" role="alert">{t(error || resumeError)}</p>}
        {saveFailed && !error && !resumeError && <p className="djp-history-feedback" role="alert">{t('historySaveFailed')}</p>}
        {opening && <p className="djp-status" role="status">{t('sourceLoadingEpisodes')}</p>}
        {entries === null && !error && <p className="djp-status" role="status">{t('historyLoading')}</p>}
        {entries?.length === 0 && <p className="djp-status" role="status">{t('historyEmpty')}</p>}
        {filterChoices.size > 1 && <select className="djp-history-filter" aria-label={t('historySourceFilter')}
          value={activeFilter} disabled={Boolean(confirm) || opening} onChange={event => setFilter(event.currentTarget.value)}>
          <option value="">{t('historyAllSources')}</option>
          {[...filterChoices].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>}
        {groups.length > 0 && <ul className="djp-history-groups" aria-label={t('historyTitle')}>
          {groups.map(group => {
            const [latest] = group.entries
            const isExpanded = expanded.has(group.key)
            const visible = isExpanded ? group.entries : [latest]
            return <li key={group.key} className="djp-history-group">
              <header>
                <h3>{latest.title}</h3>
                <small>{historySourceName(latest, sourceNames, t)}</small>
              </header>
              <ul className="djp-history-episodes">
                {visible.map(entry => {
                  const label = entry.episodic ? t('episodeLabel').replace('{number}', entry.episodeNumber)
                    : t(entry.seconds < entry.duration ? 'continueWatching' : 'replay')
                  const percent = t('historyPercent').replace('{percent}', watchPercentage(entry))
                  const recordLabel = [entry.title, label, percent].join(' · ')
                  return <li key={episodeKey(entry)}>
                    <button type="button" className="djp-history-resume" disabled={opening || Boolean(confirm)}
                      aria-label={recordLabel} onClick={() => onResume(entry)}>
                      <span>{label}{entry.preview && ' · ' + t('sourcePreview')}</span>
                      <small className="djp-history-percent">{percent}</small>
                      <IChevronRight size={17} />
                    </button>
                    <IconButton label={t('historyDeleteFor').replace('{title}', entry.title).replace('{episode}', label)}
                      disabled={opening || Boolean(confirm)} onClick={() => { setError(''); setConfirm(entry) }}>
                      <IClose size={17} />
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
