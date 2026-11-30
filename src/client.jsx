import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import styles from './client.css'
import { Catalog } from './catalog.jsx'
import { WatchHistory } from './history.jsx'
import { localSource } from './media.js'
import { createPlayerMedia, MediaPlayer } from './player.jsx'
import { NextEpisode } from './next-episode.js'
import { requestSource } from './source-connection.js'
import { en, zh } from './strings.js'
import { turnCompletionKey } from './turn-completion.js'

const namespace = 'djplayer'
const tabId = 'dsh-plugin-djplayer'
export const inject = ['slots', 'locale', 'sidebarRightTabs', 'connection']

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

function PlayerTab({ useTabInfo, useProjection, requestSource, t }) {
  const { tab } = useTabInfo()
  const completedTurn = useProjection(turnCompletionKey)
  const lastCompletion = useRef(completedTurn)
  const player = useRef(null)
  const playback = useRef(null)
  const fullscreenArea = useRef(null)
  const [watching, setWatching] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historySaveFailed, setHistorySaveFailed] = useState(false)
  const [sourceAllowed, setSourceAllowed] = useState(false)
  const [series, setSeries] = useState(null)
  const [episodes, setEpisodes] = useState([])
  const [selection, setSelection] = useState(null)
  const [autoNext, setAutoNext] = useState(true)
  const [volume, setVolume] = useState(0.8)
  const [muted, setMuted] = useState(false)
  const [speed, setSpeed] = useState(1)
  const preparation = useMemo(() => new NextEpisode(requestSource, createPlayerMedia), [requestSource])

  const source = selection?.source
  const index = source?.kind === 'upstream' ? episodes.findIndex(episode => episode.number === source.episode) : -1
  const nextEpisode = index >= 0 ? episodes[index + 1] : undefined
  const previousEpisode = episodes[index - 1]

  useEffect(() => () => preparation.clear(), [preparation])

  useLayoutEffect(() => {
    const previous = lastCompletion.current
    if (previous === undefined) {
      // The first value is the existing session snapshot, not a new completion.
      lastCompletion.current = completedTurn
    } else if (completedTurn != null && (previous === null || completedTurn > previous)) {
      lastCompletion.current = completedTurn
      playback.current?.pauseForCompletion()
    }
  }, [completedTurn])

  useLayoutEffect(() => {
    if (watching) player.current.focus({ preventScroll: true })
  }, [watching, selection])

  function playEpisode(show, entries, episode, resume) {
    const sameEpisode = source?.seriesId === show.id && source?.episode === episode.number
    if (resume || !sameEpisode) {
      const intentAt = performance.now()
      setSelection(current => ({
        source: {
          kind: 'upstream', seriesId: show.id, episode: episode.number,
          title: show.title, episodeTitle: episode.title,
        },
        attempt: sameEpisode ? current.attempt + 1 : 0,
        resume,
        intentAt,
      }))
    }
    setSeries(show)
    setEpisodes(entries)
    setWatching(true)
  }

  return (
    <div className="djp" data-djplayer="">
      <style>{styles}</style>
      <div className="djp-browse" hidden={watching}>
        <Catalog t={t} active={tab.visible && !watching && !historyOpen} hidden={historyOpen}
          sourceAllowed={sourceAllowed} onAccept={() => setSourceAllowed(true)} onHistory={() => setHistoryOpen(true)}
          requestSource={requestSource} onPlay={playEpisode}
          current={source?.kind === 'upstream' ? source : null} />
        {historyOpen && <WatchHistory t={t} active={tab.visible && !watching} sourceAllowed={sourceAllowed}
          saveFailed={historySaveFailed} onCleared={() => setHistorySaveFailed(false)}
          onAccept={() => setSourceAllowed(true)} onBack={() => setHistoryOpen(false)}
          requestSource={requestSource} onPlay={playEpisode} />}
        {__DJPLAYER_DEBUG__ && !historyOpen && <DebugVideo t={t} onPlay={source => {
          const intentAt = performance.now()
          setSelection(current => ({ source, attempt: (current?.attempt ?? 0) + 1, intentAt }))
          setWatching(true)
        }} />}
      </div>
      {source && <div ref={fullscreenArea} className="djp-watch" hidden={!watching}>
        <MediaPlayer
          key={(source.kind === 'upstream' ? source.seriesId + ':' + source.episode : 'file') + ':' + selection.attempt}
          player={player}
          playback={playback}
          fullscreenArea={fullscreenArea}
          source={source}
          resume={selection.resume}
          intentAt={selection.intentAt}
          retryState={selection.retryState}
          historyOpen={historyOpen}
          setHistorySaveFailed={setHistorySaveFailed}
          episodes={index >= 0 ? episodes : []}
          previousEpisode={previousEpisode}
          nextEpisode={nextEpisode}
          preparation={preparation}
          watching={watching}
          tabVisible={tab.visible}
          autoNext={autoNext}
          setAutoNext={setAutoNext}
          volume={volume}
          muted={muted}
          speed={speed}
          setVolume={setVolume}
          setMuted={setMuted}
          setSpeed={setSpeed}
          onBrowse={() => setWatching(false)}
          onEpisode={episode => playEpisode(series, episodes, episode)}
          onPrevious={previousEpisode ? () => playEpisode(series, episodes, previousEpisode) : undefined}
          onNext={nextEpisode ? () => playEpisode(series, episodes, nextEpisode) : undefined}
          onRetry={(resume, retryState) => {
            const intentAt = performance.now()
            setSelection(current => current !== selection ? current : {
              ...current, resume, retryState, intentAt, attempt: current.attempt + 1,
            })
          }}
          requestSource={requestSource}
          t={t}
        />
      </div>}
    </div>
  )
}

export function apply(ctx) {
  const t = ctx.locale.bind(namespace)
  const callSource = (payload, signal) => requestSource(ctx.connection.rpc, payload, signal)
  const SidebarPlayer = props => <PlayerTab {...props} requestSource={callSource} />
  ctx.effect(() => ctx.locale.register(namespace, { en, zh }))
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
}
