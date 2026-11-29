import React, { useLayoutEffect, useRef, useState } from 'react'
import styles from './client.css'
import { Catalog } from './catalog.jsx'
import { localSource } from './media.js'
import { MediaPlayer } from './player.jsx'
import { requestSource } from './source-connection.js'
import { en, zh } from './strings.js'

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

function PlayerTab({ useTabInfo, requestSource, t }) {
  const { tab } = useTabInfo()
  const player = useRef(null)
  const fullscreenArea = useRef(null)
  const [watching, setWatching] = useState(false)
  const [series, setSeries] = useState(null)
  const [episodes, setEpisodes] = useState([])
  const [selection, setSelection] = useState(null)
  const [autoNext, setAutoNext] = useState(true)
  const [volume, setVolume] = useState(0.8)
  const [muted, setMuted] = useState(false)
  const [speed, setSpeed] = useState(1)

  const source = selection?.source
  const index = source?.kind === 'upstream' ? episodes.findIndex(episode => episode.number === source.episode) : -1

  useLayoutEffect(() => {
    if (watching) player.current.focus({ preventScroll: true })
  }, [watching, selection])

  function playEpisode(show, entries, episode) {
    if (source?.seriesId !== show.id || source?.episode !== episode.number) {
      setSelection({
        source: {
          kind: 'upstream', seriesId: show.id, episode: episode.number,
          title: show.title, episodeTitle: episode.title,
        },
        attempt: 0,
      })
    }
    setSeries(show)
    setEpisodes(entries)
    setWatching(true)
  }

  return (
    <div className="djp" data-djplayer="">
      <style>{styles}</style>
      <div className="djp-browse" hidden={watching}>
        <Catalog t={t} active={!watching} requestSource={requestSource} onPlay={playEpisode}
          current={source?.kind === 'upstream' ? source : null} />
        {__DJPLAYER_DEBUG__ && <DebugVideo t={t} onPlay={source => {
          setSelection(current => ({ source, attempt: (current?.attempt ?? 0) + 1 }))
          setWatching(true)
        }} />}
      </div>
      {source && <div ref={fullscreenArea} className="djp-watch" hidden={!watching}>
        <MediaPlayer
          key={(source.kind === 'upstream' ? source.seriesId + ':' + source.episode : 'file') + ':' + selection.attempt}
          player={player}
          fullscreenArea={fullscreenArea}
          source={source}
          episodes={index >= 0 ? episodes : []}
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
          onPrevious={index > 0 ? () => playEpisode(series, episodes, episodes[index - 1]) : undefined}
          onNext={index >= 0 && index + 1 < episodes.length
            ? () => playEpisode(series, episodes, episodes[index + 1]) : undefined}
          onRetry={() => setSelection(current => ({ ...current, attempt: current.attempt + 1 }))}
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
