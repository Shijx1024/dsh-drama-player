import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import styles from './client.css'
import shortcutStyles from './shortcut.css'
import { Catalog, SourceAccess, SourceHome } from './catalog.jsx'
import { WatchHistory } from './history.jsx'
import { localSource } from './media.js'
import { createPlayerMedia, MediaPlayer } from './player.jsx'
import { NextEpisode } from './next-episode.js'
import { requestSource } from './source-connection.js'
import { SourceSettings } from './source-settings.jsx'
import { createSettings } from './settings.js'
import { episodeKey, huangguoSource, jsonSource } from './sources.js'
import { en, zh } from './strings.js'
import { turnCompletionKey } from './turn-completion.js'
import { readWatchHistory } from './watch-history.js'

const namespace = 'djplayer'
const tabId = 'dsh-plugin-djplayer'
export const inject = ['slots', 'locale', 'sidebarRight', 'sidebarRightTabs', 'connection']

function DebugVideo({ onPlay, t }) {
  const [invalid, setInvalid] = useState(false)
  return (
    <div className="djp-debug">
      <label>{t('debugFile')}
        <input type="file" accept="video/*,.mkv,.mov,.m4v" onChange={event => {
          const [file] = event.currentTarget.files
          event.currentTarget.value = ''
          if (!file) return
          const source = localSource(file)
          setInvalid(!source)
          if (source) onPlay(source)
        }} />
      </label>
      {invalid && <p role="alert">{t('invalidFile')}</p>}
    </div>
  )
}

function PlayerTab({ useTabInfo, useProjection, builtIn, store, t }) {
  const { tab } = useTabInfo()
  const completedTurn = useProjection(turnCompletionKey)
  const lastCompletion = useRef(completedTurn)
  const player = useRef(null)
  const playback = useRef(null)
  const fullscreenArea = useRef(null)
  const resumeRequest = useRef(null)
  const [watching, setWatching] = useState(false)
  const [view, setView] = useState('sources')
  const [catalogId, setCatalogId] = useState(null)
  const [returnSource, setReturnSource] = useState(null)
  const [historyOrigin, setHistoryOrigin] = useState('sources')
  const [history, setHistory] = useState([])
  const [historySaveFailed, setHistorySaveFailed] = useState(false)
  const [sourceAllowed, setSourceAllowed] = useState(false)
  const [consentEntry, setConsentEntry] = useState(null)
  const [resumeBusy, setResumeBusy] = useState(false)
  const [resumeError, setResumeError] = useState('')
  const [settingsError, setSettingsError] = useState('')
  const [selection, setSelection] = useState(null)
  const settings = useSyncExternalStore(store.subscribe, store.snapshot)
  const { autoNext, volume, muted, speed, huangguoEnabled, customSources } = settings
  const sources = useMemo(() => [
    ...(huangguoEnabled ? [builtIn] : []),
    ...customSources.filter(item => item.enabled).map(item => jsonSource(item)),
  ], [huangguoEnabled, builtIn, customSources])
  const sourceNames = new Map(customSources.map(item => [item.id, item.name]))
  const catalogSource = sources.find(item => item.id === catalogId)
  const historyBack = historyOrigin === 'catalog' && catalogSource ? 'catalog' : 'sources'

  const source = selection?.source
  const provider = selection?.provider
  const resolveMedia = useCallback((entry, signal, refresh) => provider.resolve(entry, signal, refresh), [provider])
  const preparation = useMemo(() => new NextEpisode(resolveMedia, createPlayerMedia), [resolveMedia])
  const episodes = selection?.episodes ?? []
  const index = source?.kind === 'catalog' ? episodes.findIndex(episode => episode.id === source.episodeId) : -1
  const nextEpisode = index >= 0 ? episodes[index + 1] : undefined
  const previousEpisode = episodes[index - 1]
  const browseActive = tab.visible && !watching
  const continuation = history.find(entry => entry.seconds > 0 && entry.seconds < entry.duration
    && sources.some(item => item.id === entry.sourceId))

  useEffect(() => () => preparation.clear(), [preparation])
  useEffect(() => () => resumeRequest.current?.controller.abort(), [])
  useEffect(() => {
    if (!browseActive || (view !== 'sources' && view !== 'catalog')) return
    const controller = new AbortController()
    readWatchHistory().then(
      result => { if (!controller.signal.aborted) setHistory(result.entries) },
      () => { if (!controller.signal.aborted) setHistory([]) },
    )
    return () => controller.abort()
  }, [browseActive, view])

  useLayoutEffect(() => {
    const previous = lastCompletion.current
    if (previous === undefined) {
      // The first value is the existing session snapshot, not a new completion.
      lastCompletion.current = completedTurn
    } else if (completedTurn != null && (previous === null || completedTurn > previous)) {
      lastCompletion.current = completedTurn
      playback.current?.pauseForCompletion()
      if (resumeRequest.current) cancelResume()
    }
  }, [completedTurn])

  useLayoutEffect(() => {
    if (watching) player.current.focus({ preventScroll: true })
  }, [watching, selection])

  useLayoutEffect(() => {
    const request = resumeRequest.current
    const isAvailable = adapter => sources.some(item => item.id === adapter.id && item.url === adapter.url)
    if (!tab.visible || (request && !isAvailable(request.adapter))) cancelResume()
    if (provider && !isAvailable(provider)) {
      preparation.clear()
      setWatching(false)
      setSelection(null)
    }
  }, [tab.visible, provider, sources, preparation])

  useLayoutEffect(() => {
    if (!catalogSource && view === 'catalog') {
      setCatalogId(null)
      setView('sources')
    }
  }, [catalogSource, view])

  function cancelResume() {
    resumeRequest.current?.controller.abort()
    resumeRequest.current = null
    setConsentEntry(null)
    setResumeBusy(false)
    setResumeError('')
  }

  function browse(next) {
    cancelResume()
    setSettingsError('')
    setView(next)
  }

  function changeSetting(fields) {
    try {
      store.change(fields)
      setSettingsError('')
    } catch {
      setSettingsError('settingsSaveFailed')
    }
  }

  function openSource(id) {
    preparation.clear()
    setSelection(null)
    setCatalogId(id)
    browse('catalog')
  }

  function returnToSources() {
    setReturnSource(catalogId)
    setCatalogId(null)
    browse('sources')
  }

  function openHistory() {
    setHistoryOrigin(view)
    browse('history')
  }

  function playEpisode(adapter, show, entries, episode, resume) {
    cancelResume()
    const target = {
      kind: 'catalog', sourceId: adapter.id, itemId: show.id, episodeId: episode.id, episodeNumber: episode.number,
      episodic: show.episodic, title: show.title, episodeTitle: episode.title, sourceName: adapter.name,
    }
    const sameEpisode = source?.kind === 'catalog' && episodeKey(source) === episodeKey(target)
    if (resume || !sameEpisode) {
      const intentAt = performance.now()
      setSelection(current => ({
        source: target, provider: adapter, show, episodes: entries,
        attempt: sameEpisode ? current.attempt + 1 : 0,
        resume,
        intentAt,
      }))
    }
    setWatching(true)
  }

  async function resumeEntry(entry, consentGranted = false) {
    cancelResume()
    const adapter = sources.find(item => item.id === entry.sourceId)
    if (!adapter) {
      setResumeError('sourceDisabled')
      return
    }
    if (adapter.requiresConsent && !sourceAllowed && !consentGranted) {
      setConsentEntry(entry)
      return
    }
    const controller = new AbortController()
    resumeRequest.current = { controller, adapter }
    setResumeBusy(true)
    try {
      const entries = await adapter.episodes(entry.itemId, controller.signal)
      if (controller.signal.aborted) return
      const episode = entries.find(item => item.id === entry.episodeId)
      if (!episode) throw new Error('historyEpisodeMissing')
      playEpisode(adapter, { id: entry.itemId, title: entry.title, episodic: entry.episodic }, entries, episode, entry)
    } catch (error) {
      if (!controller.signal.aborted) setResumeError(error.message)
    } finally {
      if (resumeRequest.current?.controller === controller) {
        resumeRequest.current = null
        setResumeBusy(false)
      }
    }
  }

  return (
    <div className="djp" data-djplayer="">
      <style>{styles}</style>
      <div className="djp-browse" hidden={watching}>
        <SourceHome t={t} sources={sources} returnSource={returnSource}
          active={browseActive && view === 'sources' && !consentEntry} hidden={view !== 'sources' || Boolean(consentEntry)}
          continuation={continuation} sourceNames={sourceNames} onContinue={resumeEntry} resumeBusy={resumeBusy} resumeError={resumeError}
          onOpen={openSource} onHistory={openHistory} onSettings={() => browse('settings')} />
        {catalogSource && <Catalog key={JSON.stringify([catalogSource.id, catalogSource.url])}
          t={t} active={browseActive && view === 'catalog' && !consentEntry}
          hidden={view !== 'catalog' || Boolean(consentEntry)}
          source={catalogSource} allowed={!catalogSource.requiresConsent || sourceAllowed}
          history={history} onBack={returnToSources} onAccept={() => setSourceAllowed(true)}
          onHistory={openHistory} onPlay={playEpisode}
          current={source?.kind === 'catalog' ? source : null} />}
        {view === 'history' && <div className="djp-history-view" hidden={Boolean(consentEntry)}>
          <WatchHistory t={t} active={browseActive && !consentEntry}
            saveFailed={historySaveFailed} opening={resumeBusy} resumeError={resumeError}
            sourceNames={sourceNames} onChange={entries => { setHistorySaveFailed(false); setHistory(entries) }}
            onBack={() => browse(historyBack)}
            backLabel={historyBack === 'sources' ? 'sourcesBack' : 'sourceBack'}
            onResume={resumeEntry} />
        </div>}
        {view === 'settings' && <SourceSettings settings={settings} onBack={() => browse('sources')}
          onSave={store.change} t={t} />}
        {consentEntry && <SourceAccess t={t} continueLabel={t('historySourceEnter')} onCancel={cancelResume} onAccept={() => {
          setSourceAllowed(true)
          void resumeEntry(consentEntry, true)
        }} />}
        {__DJPLAYER_DEBUG__ && view === 'sources' && !consentEntry && <DebugVideo t={t} onPlay={source => {
          cancelResume()
          const intentAt = performance.now()
          setSelection(current => ({ source, attempt: (current?.attempt ?? 0) + 1, intentAt }))
          setWatching(true)
        }} />}
      </div>
      {source && <div ref={fullscreenArea} className="djp-watch" hidden={!watching}>
        <MediaPlayer
          key={(source.kind === 'catalog' ? episodeKey(source) : 'file') + ':' + selection.attempt}
          player={player}
          playback={playback}
          fullscreenArea={fullscreenArea}
          source={source}
          resume={selection.resume}
          intentAt={selection.intentAt}
          retryState={selection.retryState}
          backLabel={view === 'history' ? 'historyBack' : view === 'sources' ? 'sourcesBack' : source.episodic ? 'episodeBack' : 'sourceBack'}
          setHistorySaveFailed={setHistorySaveFailed}
          episodes={index >= 0 ? episodes : []}
          previousEpisode={previousEpisode}
          nextEpisode={nextEpisode}
          preparation={preparation}
          watching={watching}
          tabVisible={tab.visible}
          autoNext={autoNext}
          setAutoNext={autoNext => changeSetting({ autoNext })}
          volume={volume}
          muted={muted}
          speed={speed}
          setVolume={volume => changeSetting({ volume, muted: false })}
          setMuted={muted => changeSetting({ muted })}
          setSpeed={speed => changeSetting({ speed })}
          settingsError={settingsError}
          onBrowse={() => setWatching(false)}
          onEpisode={episode => playEpisode(provider, selection.show, episodes, episode)}
          onPrevious={previousEpisode ? () => playEpisode(provider, selection.show, episodes, previousEpisode) : undefined}
          onNext={nextEpisode ? () => playEpisode(provider, selection.show, episodes, nextEpisode) : undefined}
          onRetry={(resume, retryState) => {
            const intentAt = performance.now()
            setSelection(current => current !== selection ? current : {
              ...current, resume, retryState, intentAt, attempt: current.attempt + 1,
            })
          }}
          resolveMedia={resolveMedia}
          t={t}
        />
      </div>}
    </div>
  )
}

export function apply(ctx) {
  const t = ctx.locale.bind(namespace)
  const builtIn = huangguoSource((payload, signal) => requestSource(ctx.connection.rpc, payload, signal))
  const store = createSettings()
  const SidebarPlayer = props => <PlayerTab {...props} builtIn={builtIn} store={store} />
  const sidebar = ctx.sidebarRight

  function PlayerShortcut({ session, t }) {
    if (!session.running || sidebar.mounted.getSnapshot() !== session.sessionId) return null

    return (
      <>
        <style>{shortcutStyles}</style>
        <button type="button" className="djp-shortcut" onClick={() => {
          const existing = sidebar.openTabs.getSnapshot().find(tab =>
            tab.sessionId === session.sessionId && tab.kind === namespace,
          )
          // When the same page is already in that tab's pane, the host reveals it.
          sidebar.openTab(namespace, { replaceTab: existing?.tabId })
        }}>{t('openDuringTurn')}</button>
      </>
    )
  }

  ctx.effect(() => ctx.locale.register(namespace, { en, zh }))
  ctx.effect(store.connect)
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: tabId,
    kind: namespace,
    title: () => t('title'),
    guide: [{ id: 'player', order: 50, title: () => t('title'), description: () => t('guide') }],
    keepMounted: true,
  }))
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () =>
    ctx.slots.register({ name: 'sidebar.right.pane.tab', key: tabId, locale: namespace }, SidebarPlayer),
  ))
  ctx.effect(() => ctx.slots.inject('conversation.input.dock', () =>
    ctx.slots.register({ name: 'conversation.input.dock', id: tabId, order: -1, locale: namespace }, PlayerShortcut),
  ))
}
