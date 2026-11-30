import React, { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import Hls from 'hls.js/light'
import { EpisodeList } from './catalog.jsx'
import { IBack, IChevronUp, IClose, ICompress, IExpand, INext, IPlayF, IPrevious, IVol, IVolMute } from './hghub-icons.jsx'
import { attachMedia } from './media.js'
import { IconButton, PlaybackOptions } from './player-controls.jsx'
import { SeekBar } from './seek.jsx'
import { trackWatchProgress } from './watch-history.js'

export function MediaPlayer({
  player, playback, fullscreenArea, source, resume, historyOpen, setHistorySaveFailed,
  episodes, watching, tabVisible, autoNext, setAutoNext,
  volume, muted, speed, setVolume, setMuted, setSpeed,
  onBrowse, onEpisode, onPrevious, onNext, onRetry, requestSource, t,
}) {
  const videoRef = useRef(null)
  const saveProgress = useRef(null)
  const hasPlayed = useRef(false)
  const resumeFrom = useRef(resume)
  const mediaPreview = useRef(false)
  const autoStartPending = useRef(true)
  const pausedForCompletion = useRef(false)
  const overlay = useRef(null)
  const episodeTrigger = useRef(null)
  const episodeGrid = useRef(null)
  const sheetId = useId()
  const wasWatching = useRef(watching)
  const visible = watching && tabVisible
  const visibleRef = useRef(visible)
  visibleRef.current = visible
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(NaN)
  const [buffered, setBuffered] = useState(0)
  const [preview, setPreview] = useState(false)
  const [fullscreen, setFullscreen] = useState(() =>
    fullscreenArea.current !== null && document.fullscreenElement === fullscreenArea.current)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [controlError, setControlError] = useState('')
  const [phase, setPhase] = useState('loading')
  const [failure, setFailure] = useState('')

  useImperativeHandle(playback, () => ({
    pauseForCompletion() {
      autoStartPending.current = false
      pausedForCompletion.current = true
      const video = videoRef.current
      if (!video.paused) video.pause()
    },
  }), [])

  useEffect(() => {
    const video = videoRef.current
    if (source.kind !== 'upstream') return attachMedia(video, source, Hls, setFailure)
    saveProgress.current = trackWatchProgress(source, setHistorySaveFailed)
    const controller = new AbortController()
    let release
    requestSource({ operation: 'play', id: source.seriesId, episode: source.episode }, controller.signal)
      .then(resolved => {
        if (controller.signal.aborted) return
        mediaPreview.current = resolved.preview
        setPreview(resolved.preview)
        release = attachMedia(video, resolved, Hls, setFailure)
      })
      .catch(error => { if (!controller.signal.aborted) setFailure(error.message) })
    return () => {
      recordProgress(video, true)
      controller.abort()
      release?.()
    }
  }, [source, requestSource])
  useEffect(() => { videoRef.current.volume = volume }, [volume])
  useEffect(() => { videoRef.current.muted = muted }, [muted])
  useEffect(() => { videoRef.current.playbackRate = speed }, [speed])
  useEffect(() => {
    function changed() { setFullscreen(document.fullscreenElement === fullscreenArea.current) }
    changed()
    document.addEventListener('fullscreenchange', changed)
    return () => document.removeEventListener('fullscreenchange', changed)
  }, [fullscreenArea])
  useEffect(() => {
    if (!visible) {
      autoStartPending.current = false
      recordProgress(videoRef.current, true)
      videoRef.current.pause()
    }
  }, [visible])
  useLayoutEffect(() => {
    const resumed = watching && !wasWatching.current
    wasWatching.current = watching
    if (!resumed || !visible || failure) return
    if (saveProgress.current) saveProgress.current = trackWatchProgress(source, setHistorySaveFailed)
    if (phase === 'loading') autoStartPending.current = true
    else if (videoRef.current.paused) play(videoRef.current)
  }, [watching, visible, phase, failure])
  useLayoutEffect(() => {
    overlay.current.inert = sheetOpen
    if (sheetOpen) {
      const grid = episodeGrid.current
      const current = grid.querySelector('[aria-current]')
      if (current) {
        grid.scrollTop = current.getBoundingClientRect().top - grid.getBoundingClientRect().top
        current.focus({ preventScroll: true })
      }
    }
  }, [sheetOpen])

  function play(video) {
    pausedForCompletion.current = false
    setPhase('buffering')
    video.play().catch(error => {
      if (videoRef.current !== video || !visibleRef.current || error.name === 'AbortError') return
      if (error.name === 'NotAllowedError') {
        setPhase('clickToPlay')
      } else {
        setFailure(previous => previous || 'mediaError')
      }
    })
  }

  function readyToPlay(video) {
    setPhase(current => current === 'loading' ? 'ready' : current)
    if (autoStartPending.current && visibleRef.current) {
      autoStartPending.current = false
      play(video)
    }
  }

  function recordProgress(video, force) {
    if (hasPlayed.current) saveProgress.current?.(video, mediaPreview.current, force)
  }

  const playing = phase === 'playing' || phase === 'buffering'
  const hasEpisodes = episodes.length > 0
  const isMuted = muted || volume === 0

  function toggle() {
    if (failure || phase === 'loading' || !visibleRef.current) return
    const video = videoRef.current
    if (video.paused) {
      if (saveProgress.current) saveProgress.current = trackWatchProgress(source, setHistorySaveFailed)
      play(video)
    } else video.pause()
  }

  function seek(position) {
    const video = videoRef.current
    if (Number.isFinite(video.duration)) video.currentTime = Math.max(0, Math.min(position, video.duration))
  }

  function mute() {
    if (volume === 0) {
      setVolume(0.8)
      setMuted(false)
    } else {
      setMuted(!muted)
    }
  }

  async function toggleFullscreen() {
    setControlError('')
    try {
      if (document.fullscreenElement === fullscreenArea.current) await document.exitFullscreen()
      else await fullscreenArea.current.requestFullscreen()
    } catch {
      setControlError('fullscreenFailed')
    }
  }

  function closeSheet() {
    setSheetOpen(false)
    overlay.current.inert = false
    episodeTrigger.current.focus({ preventScroll: true })
  }

  function shortcuts(event) {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey
        || event.target.closest('input, button, select, textarea, a')) return
    switch (event.key.toLowerCase()) {
      case ' ': toggle(); break
      case 'arrowleft': seek(videoRef.current.currentTime - 5); break
      case 'arrowright': seek(videoRef.current.currentTime + 5); break
      case 'm': mute(); break
      case 'f': void toggleFullscreen(); break
      default: return
    }
    event.preventDefault()
    event.stopPropagation()
  }

  function updateBuffer(video) {
    const { buffered: ranges, duration: size } = video
    setBuffered(ranges.length && Number.isFinite(size) && size > 0 ? Math.min(1, ranges.end(ranges.length - 1) / size) : 0)
  }

  return (
    <section ref={player} className="djp-player" aria-label={t('player')} tabIndex={0}
      onKeyDown={event => {
        if (sheetOpen && event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          closeSheet()
        } else if (!sheetOpen) shortcuts(event)
      }}>
      <div ref={overlay} className="djp-stage">
        <video
          ref={videoRef}
          playsInline
          preload="metadata"
          aria-label={source.title}
          onLoadedMetadata={event => {
            const video = event.currentTarget
            const position = resumeFrom.current
            resumeFrom.current = null
            if (position && position.preview === mediaPreview.current && position.seconds < position.duration
                && position.seconds < video.duration) {
              video.currentTime = position.seconds
            }
            readyToPlay(video)
          }}
          onDurationChange={event => {
            setDuration(event.currentTarget.duration)
            updateBuffer(event.currentTarget)
          }}
          onProgress={event => updateBuffer(event.currentTarget)}
          onTimeUpdate={event => {
            const video = event.currentTarget
            setTime(video.currentTime)
            if (!video.paused) recordProgress(video, false)
          }}
          onSeeked={event => recordProgress(event.currentTarget, true)}
          onCanPlay={event => readyToPlay(event.currentTarget)}
          onPlay={event => {
            if (visibleRef.current) setPhase('buffering')
            else event.currentTarget.pause()
          }}
          onPlaying={event => {
            if (visibleRef.current) {
              hasPlayed.current = true
              setPhase('playing')
            } else event.currentTarget.pause()
          }}
          onWaiting={event => { if (!event.currentTarget.paused) setPhase('buffering') }}
          onPause={event => {
            recordProgress(event.currentTarget, true)
            if (!event.currentTarget.ended) setPhase('paused')
          }}
          onEnded={event => {
            recordProgress(event.currentTarget, true)
            setPhase('ended')
            if (visibleRef.current && autoNext && !pausedForCompletion.current) onNext?.()
          }}
          onError={event => {
            const error = event.currentTarget.error
            if (error && error.code !== 1) setFailure(previous => previous || 'mediaError')
          }}
        />
        <header className="djp-watch-head">
          <IconButton label={t(historyOpen ? 'historyBack' : hasEpisodes ? 'episodeBack' : 'sourceBack')} onClick={async () => {
            if (fullscreen) await toggleFullscreen()
            recordProgress(videoRef.current, true)
            onBrowse()
          }}><IBack size={23} /></IconButton>
          <span>{hasEpisodes ? t('episodeLabel').replace('{number}', source.episode) : t('debugTitle')}</span>
          <PlaybackOptions
            speed={speed} volume={muted ? 0 : volume} autoNext={autoNext} hasEpisodes={hasEpisodes}
            onRate={setSpeed} onVolume={value => { setVolume(value); setMuted(false) }} onAutoNext={setAutoNext} t={t}
          />
        </header>
        {!failure && phase !== 'loading' && (
          <button className="djp-stage-toggle" type="button"
            aria-label={t(playing ? 'pause' : phase === 'ended' ? 'replay' : 'play')} onClick={() => {
              player.current.focus({ preventScroll: true })
              toggle()
            }}>
            {!playing && <span className="djp-stage-play"><IPlayF size={34} /></span>}
          </button>
        )}
        {failure ? (
          <div className="djp-stage-message djp-feedback" role="alert">
            <span>{t(failure)}</span>
            <button type="button" className="djp-primary" onClick={onRetry}>{t('retry')}</button>
          </div>
        ) : (phase === 'loading' || phase === 'buffering') && (
          <span className="djp-stage-message djp-stage-status" role="status">
            <i aria-hidden="true" />{t(phase)}
          </span>
        )}
        <footer className="djp-watch-foot">
          <div className="djp-watch-info">
            <div className="djp-playing-title">
              {controlError && <p className="djp-control-error" role="status">{t(controlError)}</p>}
              {preview && <span className="djp-preview">{t('sourcePreview')}</span>}
              <h2 title={source.title}>{source.title}</h2>
              {source.episodeTitle && <p title={source.episodeTitle}>{source.episodeTitle}</p>}
            </div>
            <div className="djp-rail">
              <IconButton label={t(isMuted ? 'unmute' : 'mute')} shortcut="M" onClick={mute}>
                {isMuted ? <IVolMute size={22} /> : <IVol size={22} />}
              </IconButton>
              {hasEpisodes && <>
                <IconButton label={t('previous')} disabled={!onPrevious} onClick={onPrevious}><IPrevious size={21} /></IconButton>
                <IconButton label={t('next')} disabled={!onNext} onClick={onNext}><INext size={21} /></IconButton>
              </>}
            </div>
          </div>
          <SeekBar label={t('seek')} duration={duration} time={time} buffered={buffered} onSeek={seek} />
          <div className="djp-watch-actions">
            {hasEpisodes && <button ref={episodeTrigger} className="djp-episode-trigger" type="button"
                aria-haspopup="dialog" aria-expanded={sheetOpen} aria-controls={sheetOpen ? sheetId : undefined}
                onClick={() => setSheetOpen(true)}>
              <span>{t('selectEpisode')}</span>
              <small>{t('episodeCount').replace('{count}', episodes.length)}</small>
              <IChevronUp size={18} />
            </button>}
            <IconButton label={t(fullscreen ? 'exitFullscreen' : 'fullscreen')} shortcut={fullscreen ? 'Esc' : 'F'} onClick={toggleFullscreen}>
              {fullscreen ? <ICompress size={21} /> : <IExpand size={21} />}
            </IconButton>
          </div>
        </footer>
      </div>
      {sheetOpen && <>
        <div className="djp-scrim" aria-hidden="true" onClick={closeSheet} />
        <div className="djp-sheet" id={sheetId} role="dialog" aria-labelledby={sheetId + '-title'}>
          <header>
            <div>
              <h2 id={sheetId + '-title'}>{t('selectEpisode')}</h2>
              <p>{source.title} · {t('episodeCount').replace('{count}', episodes.length)}</p>
            </div>
            <IconButton label={t('close')} onClick={closeSheet}><IClose size={21} /></IconButton>
          </header>
          <div ref={episodeGrid} className="djp-sheet-grid">
            <EpisodeList episodes={episodes} current={source.episode} onSelect={episode => {
              closeSheet()
              onEpisode(episode)
            }} t={t} />
          </div>
        </div>
      </>}
    </section>
  )
}
