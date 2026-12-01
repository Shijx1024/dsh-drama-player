import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import baseStyles from './client.css'
import libraryStyles from './library-theme.css'
import playerStyles from './player-theme.css'
import shortcutStyles from './shortcut.css'
import { Catalog } from './catalog.jsx'
import portrait from './art/deepseek-girl.webp'
import { createAccountState } from './account-state.js'
import { WatchHistory } from './history.jsx'
import { localSource, supportedVideoCodecs } from './media.js'
import { createPlayerMedia, MediaPlayer } from './player.jsx'
import { NextEpisode } from './next-episode.js'
import { IPlayF } from './hghub-icons.jsx'
import { requestSource } from './source-connection.js'
import { HongguoAccount } from './hongguo-account.jsx'
import { createSettings } from './settings.js'
import { episodeKey, hongguoId, hongguoSource } from './sources.js'
import { en, zh } from './strings.js'
import { turnCompletionKey } from './turn-completion.js'
import { historyTargetEpisode, readWatchHistory, recentUnfinishedShows } from './watch-history.js'

const namespace = 'djplayer'
const tabId = 'dsh-plugin-djplayer'
const styles = [baseStyles, libraryStyles, playerStyles].join('\n')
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

function PlayerTab({ tab, useProjection, hongguo, store, status, onAccountChange, t }) {
  const completedTurn = useProjection(turnCompletionKey)
  const lastCompletion = useRef(completedTurn)
  const player = useRef(null)
  const playback = useRef(null)
  const fullscreenArea = useRef(null)
  const resumeRequest = useRef(null)
  const [watching, setWatching] = useState(false)
  const [view, setView] = useState('catalog')
  const [history, setHistory] = useState([])
  const [historySaveFailed, setHistorySaveFailed] = useState(false)
  const [resumeBusy, setResumeBusy] = useState(false)
  const [resumeError, setResumeError] = useState('')
  const [settingsError, setSettingsError] = useState('')
  const [selection, setSelection] = useState(null)
  const settings = useSyncExternalStore(store.subscribe, store.snapshot)
  const { autoNext, volume, muted, speed } = settings

  const source = selection?.source
  const provider = selection?.provider
  const quality = selection?.quality
  const codecs = useMemo(() => supportedVideoCodecs(document.createElement('video')), [])
  const resolveMedia = useCallback((entry, signal, refresh) => provider.resolve(provider.id === hongguoId
    ? { ...entry, quality, codecs, desktop: location.protocol === 'dsh-app:' } : entry, signal, refresh), [provider, quality, codecs])
  const preparation = useMemo(() => new NextEpisode(resolveMedia, createPlayerMedia), [resolveMedia])
  const episodes = selection?.episodes ?? []
  const index = source?.kind === 'catalog' ? episodes.findIndex(episode => episode.id === source.episodeId) : -1
  const nextEpisode = index >= 0 ? episodes[index + 1] : undefined
  const previousEpisode = episodes[index - 1]
  const browseActive = tab.visible && !watching
  const continuations = useMemo(() => recentUnfinishedShows(history, [hongguo]), [history, hongguo])

  useEffect(() => () => preparation.clear(), [preparation])
  useEffect(() => () => resumeRequest.current?.controller.abort(), [])
  useEffect(() => {
    if (!browseActive || view !== 'catalog') return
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
    if (!tab.visible) cancelResume()
  }, [tab.visible])

  function cancelResume() {
    resumeRequest.current?.controller.abort()
    resumeRequest.current = null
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

  function playEpisode(adapter, show, entries, episode, resume, backLabel = show.episodic ? 'episodeBack' : 'sourceBack') {
    cancelResume()
    const target = {
      kind: 'catalog', sourceId: adapter.id, itemId: show.id, episodeId: episode.id, episodeNumber: episode.number,
      episodic: show.episodic, title: show.title, episodeTitle: episode.title, sourceName: adapter.name,
    }
    const sameEpisode = source?.kind === 'catalog' && episodeKey(source) === episodeKey(target)
    if (resume || !sameEpisode) {
      const intentAt = performance.now()
      setSelection(current => ({
        source: target, provider: adapter, show, episodes: entries, backLabel,
        attempt: sameEpisode ? current.attempt + 1 : 0,
        resume,
        retryState: sameEpisode && current.retryState?.seekMedia ? { seekMedia: current.retryState.seekMedia } : undefined,
        quality: adapter.id === hongguoId ? current?.quality ?? settings.hongguoQuality : undefined,
        intentAt,
      }))
    }
    setWatching(true)
  }

  async function openHistoryTarget(target) {
    cancelResume()
    const { entry, resume } = target
    if (entry.sourceId !== hongguo.id) return
    const controller = new AbortController()
    resumeRequest.current = { controller }
    setResumeBusy(true)
    try {
      const entries = await hongguo.episodes(entry.itemId, controller.signal)
      if (controller.signal.aborted) return
      const episode = historyTargetEpisode(entries, target)
      playEpisode(hongguo, { id: entry.itemId, title: entry.title, episodic: entry.episodic }, entries, episode, resume, 'sourceBack')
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
    <>
      <div className="djp-browse" hidden={watching}>
        <Catalog
          t={t} active={browseActive && view === 'catalog'}
          hidden={view !== 'catalog'}
          source={hongguo}
          history={history} onAccount={() => browse('account')}
          continuations={continuations} onContinue={openHistoryTarget} cancelContinue={cancelResume}
          resumeBusy={resumeBusy} resumeError={view === 'catalog' ? resumeError : ''}
          onHistory={() => browse('history')} onPlay={playEpisode}
          current={source?.kind === 'catalog' ? source : null} />
        {view === 'history' && <div className="djp-history-view">
          <WatchHistory t={t} active={browseActive}
            saveFailed={historySaveFailed} opening={resumeBusy} resumeError={resumeError}
            onChange={entries => { setHistorySaveFailed(false); setHistory(entries) }}
            onBack={() => browse('catalog')}
            backLabel="sourceBack"
            onResume={entry => openHistoryTarget({ entry, episodeId: entry.episodeId, resume: entry })} />
        </div>}
        {view === 'account' && <div className="djp-catalog-view">
          <header className="djp-catalog-head">
            <button type="button" className="djp-text-button" autoFocus onClick={() => browse('catalog')}>{t('sourceBack')}</button>
          </header>
          <div className="djp-catalog-content"><HongguoAccount account={hongguo.account} status={status} onChange={onAccountChange} active={browseActive} t={t} /></div>
        </div>}
        {__DJPLAYER_DEBUG__ && view === 'catalog' && <DebugVideo t={t} onPlay={source => {
          cancelResume()
          const intentAt = performance.now()
          setSelection(current => ({ source, backLabel: 'sourceBack', attempt: (current?.attempt ?? 0) + 1, intentAt }))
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
          backLabel={view === 'history' ? 'historyBack' : selection.backLabel}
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
          qualityPreference={quality}
          setVolume={volume => changeSetting({ volume, muted: false })}
          setMuted={muted => changeSetting({ muted })}
          setSpeed={speed => changeSetting({ speed })}
          settingsError={settingsError}
          onBrowse={() => setWatching(false)}
          onEpisode={episode => playEpisode(provider, selection.show, episodes, episode, undefined, selection.backLabel)}
          onPrevious={previousEpisode ? () => playEpisode(provider, selection.show, episodes, previousEpisode, undefined, selection.backLabel) : undefined}
          onNext={nextEpisode ? () => playEpisode(provider, selection.show, episodes, nextEpisode, undefined, selection.backLabel) : undefined}
          onRetry={(resume, retryState) => {
            const intentAt = performance.now()
            setSelection(current => current !== selection ? current : {
              ...current, resume, retryState, intentAt, attempt: current.attempt + 1,
            })
          }}
          onQuality={provider?.id === hongguoId ? (quality, resume, retryState) => {
            changeSetting({ hongguoQuality: quality })
            const intentAt = performance.now()
            setSelection(current => current !== selection ? current : {
              ...current, quality, resume, retryState, intentAt, attempt: current.attempt + 1,
            })
          } : undefined}
          resolveMedia={resolveMedia}
          t={t}
        />
      </div>}
    </>
  )
}

export function apply(ctx) {
  const t = ctx.locale.bind(namespace)
  const request = (payload, signal) => requestSource(ctx.connection.rpc, payload, signal)
  const hongguo = hongguoSource(request)
  const store = createSettings()
  const session = createAccountState(() => hongguo.account({ operation: 'account' }))

  function SidebarPlayer({ useTabInfo, useProjection, t }) {
    const { tab } = useTabInfo()
    const { status, error } = useSyncExternalStore(session.subscribe, session.snapshot)
    const [checked, setChecked] = useState(false)
    useEffect(() => {
      if (!tab.visible) return
      let active = true
      session.refresh().then(() => { if (active) setChecked(true) })
      return () => { active = false }
    }, [tab.visible])

    return <div className="djp" data-djplayer="">
      <style>{styles}</style>
      {checked && status?.loggedIn ? <PlayerTab key={status.uid || status.savedAt} tab={tab} useProjection={useProjection}
        hongguo={hongguo} store={store} status={status} onAccountChange={session.change} t={t} /> :
        <div className="djp-browse"><div className="djp-login-page">
          <header className="djp-masthead">
            <img className="djp-portrait" src={portrait} alt="" draggable={false} width="540" height="485" />
            <h2 aria-label={t('title')}><span>DeepSeek娘</span><span>{t('playerNoun')}</span></h2>
          </header>
          {checked && status ? <HongguoAccount account={hongguo.account} status={status} onChange={session.change} active={tab.visible} t={t} />
            : error ? <div className="djp-feedback"><span role="alert">{t(error)}</span>
              <button type="button" className="djp-text-button" onClick={session.refresh}>{t('retry')}</button>
            </div> : <p className="djp-status" role="status">{t('hongguoAccountLoading')}</p>}
        </div></div>}
    </div>
  }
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
        }}><IPlayF size={12} />{t('openDuringTurn')}</button>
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
