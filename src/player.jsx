import React, { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import Hls from 'hls.js/light'
import { EpisodeList } from './catalog.jsx'
import { IBack, IChevronUp, IClose, ICompress, IExpand, INext, IPlayF, IPrevious, IRefresh, IVol, IVolMute } from './hghub-icons.jsx'
import { bufferedAhead, createMediaSession, formatTime, isTimeBuffered, localSeekCopy, requiresFreshMedia } from './media.js'
import { nextEpisodeBufferState } from './next-episode.js'
import { IconButton, PlaybackOptions } from './player-controls.jsx'
import { PlaybackProgress } from './playback-progress.js'
import { rememberInterruption, startPlaybackTiming } from './playback-timing.js'
import { SeekBar } from './seek.jsx'
import { useIdleControls } from './use-idle-controls.js'
import { useVerticalSwipe } from './use-vertical-swipe.js'
import { trackWatchProgress } from './watch-history.js'

const waitDelay = 200
const tideHeights = [5, 8, 13, 18, 15, 11, 16, 21, 17, 12, 7, 4]

export function createPlayerMedia(source, speculative) {
  return createMediaSession(source, Hls, speculative)
}

export function MediaPlayer({
  player, playback, fullscreenArea, source, resume, intentAt, retryState, backLabel, setHistorySaveFailed, settingsError,
  episodes, previousEpisode, nextEpisode, preparation, watching, tabVisible, autoNext, setAutoNext,
  volume, muted, speed, setVolume, setMuted, setSpeed, qualityPreference,
  onBrowse, onEpisode, onPrevious, onNext, onRetry, onQuality, resolveMedia, t,
}) {
  const videoRef = useRef(null)
  const videoMount = useRef(null)
  const handlers = useRef(null)
  const preferences = useRef(null)
  preferences.current = { volume, muted, speed }
  const saveProgress = useRef(null)
  const hasPlayed = useRef(false)
  const [progress] = useState(() => new PlaybackProgress(resume, retryState?.explicitSeek))
  const copyLocalMedia = useRef(null)
  const pendingSeek = useRef(null)
  const triedResumeCopy = useRef(false)
  const mediaPreview = useRef(false)
  const autoStartPending = useRef(retryState?.autoStart ?? true)
  const wantsPlay = useRef(autoStartPending.current)
  const pausedForCompletion = useRef(retryState?.completionPaused ?? false)
  const recoveryAttempt = retryState?.recoveryAttempt ?? 0
  const failed = useRef(false)
  const touchWake = useRef(false)
  const overlay = useRef(null)
  const episodeTrigger = useRef(null)
  const episodeGrid = useRef(null)
  const sheetId = useId()
  const wasWatching = useRef(watching)
  const [pageVisible, setPageVisible] = useState(() => !document.hidden)
  const visible = watching && tabVisible && pageVisible
  const visibleRef = useRef(visible)
  visibleRef.current = visible
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(NaN)
  const [buffered, setBuffered] = useState(0)
  const [preview, setPreview] = useState(false)
  const [fullscreen, setFullscreen] = useState(() =>
    fullscreenArea.current !== null && document.fullscreenElement === fullscreenArea.current)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [options, setOptions] = useState('')
  const [rendition, setRendition] = useState(null)
  const [controlError, setControlError] = useState('')
  const [taskInterrupted, setTaskInterrupted] = useState(false)
  const [phase, setPhase] = useState('loading')
  const [failure, setFailure] = useState('')
  const [seekWait, setSeekWait] = useState(null)
  const localMedia = Boolean(retryState?.seekMedia) || source.kind === 'file'
  const mediaWaiting = !localMedia && (phase === 'loading' || phase === 'buffering')
  const needsData = visible && !failure && (seekWait ? !seekWait.buffered : mediaWaiting)
  const waitKind = needsData ? (seekWait ? 'seek' : 'media') : null
  const [visibleWaitKind, setVisibleWaitKind] = useState(null)
  const showWait = waitKind !== null && waitKind === visibleWaitKind
  const [idle, wakeControls] = useIdleControls(visible && phase === 'playing'
    && !sheetOpen && !options && !seekWait && !controlError && !failure)
  const swipe = useVerticalSwipe(visible && !sheetOpen && !options && !failure && phase !== 'loading', onPrevious, onNext)

  useImperativeHandle(playback, () => ({
    pauseForCompletion() {
      if (visibleRef.current && wantsPlay.current && !videoRef.current?.ended) setTaskInterrupted(true)
      autoStartPending.current = false
      wantsPlay.current = false
      pausedForCompletion.current = true
      preparation.clear()
      const video = videoRef.current
      if (video && !video.paused) video.pause()
    },
  }), [preparation])

  useEffect(() => {
    setVisibleWaitKind(null)
    if (!waitKind) return
    const timer = setTimeout(() => {
      if (waitKind === 'seek' && videoRef.current) updateBuffer(videoRef.current)
      setVisibleWaitKind(waitKind)
    }, waitDelay)
    return () => clearTimeout(timer)
  }, [waitKind])

  useLayoutEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const timing = startPlaybackTiming(intentAt)
    let session, frame, retryTimer
    timing('selection')
    if (source.kind === 'catalog') saveProgress.current = trackWatchProgress(source, setHistorySaveFailed, nextEpisode)
    window.addEventListener('pagehide', () => recordProgress(videoRef.current, true), { signal })

    async function open() {
      try {
        if (source.kind === 'catalog') {
          session = await preparation.take(source, signal)
          if (session) timing('prepared-hit')
          else if (!signal.aborted) {
            const started = performance.now()
            const resolved = await resolveMedia(source, signal, retryState?.refresh === true)
            if (signal.aborted) return
            timing('address-ready', started)
            // A full seekable copy can recover a DSH response that failed during range playback.
            const copy = recoveryAttempt ? localSeekCopy(resolved, document.baseURI) : undefined
            const media = copy ? await copy(signal) : resolved
            if (signal.aborted) return
            session = createPlayerMedia(media)
          }
        } else {
          preparation.clear()
          session = createPlayerMedia(source)
        }
      } catch (error) {
        if (!signal.aborted) handlers.current.failure(error.message)
        return
      }
      if (signal.aborted) {
        session?.dispose()
        return
      }
      mountMedia()
    }

    function mountMedia() {
      const { video, preview } = session
      copyLocalMedia.current = session.localSeekCopy
      videoRef.current = video
      mediaPreview.current = preview
      setPreview(preview)
      setRendition(session.qualities ? { current: session.quality, options: session.qualities } : null)
      video.setAttribute('aria-label', source.title)
      const { volume, muted, speed } = preferences.current
      video.volume = volume
      video.muted = muted
      video.playbackRate = speed
      for (const type of Object.keys(handlers.current.events)) {
        video.addEventListener(type, () => handlers.current.events[type](video), { signal })
      }
      session.onFailure(({ reason, status }) => handlers.current.failure(reason, status))
      timing('media-load')
      const firstFrame = () => timing('first-frame')
      if (video.requestVideoFrameCallback) frame = video.requestVideoFrameCallback(firstFrame)
      else if (video.readyState >= 2) firstFrame()
      else video.addEventListener('loadeddata', firstFrame, { once: true, signal })
      videoMount.current.append(video)
      session.activate()
      if (video.readyState >= 1) handlers.current.events.loadedmetadata(video)
      if (video.readyState >= 3) handlers.current.events.canplay(video)
      if (video.error) handlers.current.events.error(video)
    }

    if (retryState?.seekMedia) session = createPlayerMedia(retryState.seekMedia)
    else if (source.kind === 'catalog') session = preparation.takeReady(source)
    if (session) {
      timing(retryState?.seekMedia ? 'seek-ready' : 'prepared-hit')
      mountMedia()
    } else if (recoveryAttempt > 1) {
      retryTimer = setTimeout(open, 1000)
    } else {
      void open()
    }
    return () => {
      clearTimeout(retryTimer)
      pendingSeek.current?.controller.abort()
      pendingSeek.current = null
      copyLocalMedia.current = null
      if (session) recordProgress(session.video, true)
      controller.abort()
      videoRef.current = null
      if (frame !== undefined) session.video.cancelVideoFrameCallback(frame)
      session?.dispose()
    }
  }, [source, intentAt, resolveMedia, preparation, retryState])
  useEffect(() => {
    if (controlError !== 'seekUnavailable' && controlError !== 'seekCopyFailed') return
    const timer = setTimeout(() => setControlError(''), 3500)
    return () => clearTimeout(timer)
  }, [controlError])
  useEffect(() => { if (videoRef.current) videoRef.current.volume = volume }, [volume])
  useEffect(() => { if (videoRef.current) videoRef.current.muted = muted }, [muted])
  useEffect(() => { if (videoRef.current) videoRef.current.playbackRate = speed }, [speed])
  useEffect(() => {
    function changed() {
      if (document.hidden) {
        visibleRef.current = false
        autoStartPending.current = false
        wantsPlay.current = false
        preparation.clear()
        recordProgress(videoRef.current, true)
        videoRef.current?.pause()
      }
      setPageVisible(!document.hidden)
    }
    document.addEventListener('visibilitychange', changed)
    return () => document.removeEventListener('visibilitychange', changed)
  }, [preparation])
  useEffect(() => {
    function changed() { setFullscreen(document.fullscreenElement === fullscreenArea.current) }
    changed()
    document.addEventListener('fullscreenchange', changed)
    return () => document.removeEventListener('fullscreenchange', changed)
  }, [fullscreenArea])
  useEffect(() => {
    if (!visible) {
      setSeekWait(null)
      if (pendingSeek.current) {
        pendingSeek.current.controller.abort()
        pendingSeek.current = null
        setControlError('')
      }
      autoStartPending.current = false
      wantsPlay.current = false
      preparation.clear()
      const video = videoRef.current
      if (video) {
        recordProgress(video, true)
        video.pause()
      }
    }
  }, [visible, preparation])
  useEffect(() => {
    if (!autoNext || sheetOpen || options) preparation.clear()
  }, [autoNext, sheetOpen, options, preparation])
  useLayoutEffect(() => {
    const resumed = watching && !wasWatching.current
    wasWatching.current = watching
    if (!resumed || !visible || failure || pausedForCompletion.current) return
    if (saveProgress.current) saveProgress.current = trackWatchProgress(source, setHistorySaveFailed, nextEpisode)
    if (phase === 'loading' || !videoRef.current) {
      autoStartPending.current = true
      wantsPlay.current = true
    } else if (videoRef.current.paused) play(videoRef.current)
  }, [watching, visible, phase, failure])
  useLayoutEffect(() => {
    overlay.current.inert = sheetOpen
    if (sheetOpen) {
      const grid = episodeGrid.current
      const current = grid.querySelector('[aria-current]')
      if (current) {
        const below = current.getBoundingClientRect().bottom - grid.getBoundingClientRect().bottom
        if (below > 0) grid.scrollTop += below
        current.focus({ preventScroll: true })
      }
    }
  }, [sheetOpen])

  function play(video) {
    wantsPlay.current = true
    setPhase(video.readyState >= 3 ? 'starting' : 'buffering')
    video.play().catch(error => {
      if (videoRef.current !== video || !visibleRef.current || !wantsPlay.current || error.name === 'AbortError') return
      if (error.name === 'NotAllowedError') {
        wantsPlay.current = false
        setPhase('clickToPlay')
      } else {
        handleFailure('mediaError')
      }
    })
  }

  function readyToPlay(video) {
    if (failed.current) return
    if (video.seeking) updateBuffer(video)
    restorePosition(video)
    if (progress.pending && Number.isFinite(video.duration) && video.duration > 0 &&
        copyLocalMedia.current && visibleRef.current && !triedResumeCopy.current) {
      void seekLocal(video, progress.pending.seconds)
    }
    setPhase(current => current === 'loading' ? 'ready' : current)
    if (autoStartPending.current && visibleRef.current) {
      autoStartPending.current = false
      play(video)
    }
  }

  function recordProgress(video, force) {
    if (!hasPlayed.current) return
    if (video && !failed.current) progress.capture(video, mediaPreview.current)
    if (progress.position) saveProgress.current?.(progress.position, force)
  }

  const playing = phase === 'playing' || phase === 'starting' || phase === 'buffering'
  const hasEpisodes = source.episodic && episodes.length > 0
  const nowLabel = hasEpisodes ? t('episodeLabel').replace('{number}', source.episodeNumber)
    : t(source.kind === 'file' ? 'debugTitle' : 'player')
  const subtitle = source.episodeTitle
  const showSubtitle = subtitle && subtitle.replace(/\s/g, '') !== nowLabel.replace(/\s/g, '')
  const isMuted = muted || volume === 0

  function toggle() {
    if (failure || phase === 'loading' || !visibleRef.current) return
    const video = videoRef.current
    if (!video) return
    autoStartPending.current = false
    if (video.paused) {
      pausedForCompletion.current = false
      setTaskInterrupted(false)
      if (saveProgress.current) saveProgress.current = trackWatchProgress(source, setHistorySaveFailed, nextEpisode)
      play(video)
    } else {
      wantsPlay.current = false
      preparation.clear()
      video.pause()
    }
  }

  async function seekLocal(video, seconds) {
    triedResumeCopy.current = true
    setSeekWait({ seconds, buffered: false })
    if (pendingSeek.current) {
      pendingSeek.current.seconds = seconds
      return
    }
    preparation.clear()
    const request = { seconds, controller: new AbortController() }
    pendingSeek.current = request
    setControlError('')
    try {
      const seekMedia = await copyLocalMedia.current(request.controller.signal)
      if (request.controller.signal.aborted || !visibleRef.current) return
      onRetry({ seconds: request.seconds, duration: video.duration, preview: mediaPreview.current }, {
        seekMedia, recoveryAttempt, explicitSeek: true, autoStart: wantsPlay.current, completionPaused: pausedForCompletion.current,
      })
    } catch {
      if (!request.controller.signal.aborted) {
        setSeekWait(null)
        setControlError('seekCopyFailed')
      }
    } finally {
      if (pendingSeek.current === request) pendingSeek.current = null
    }
  }

  function seek(position) {
    const video = videoRef.current
    if (video && video.readyState >= 1 && Number.isFinite(video.duration) && video.duration > 0) {
      if (progress.seek(video, position, mediaPreview.current)) {
        pendingSeek.current?.controller.abort()
        pendingSeek.current = null
        preparation.clear()
        setControlError('')
        const target = progress.position.seconds
        const buffered = localMedia || isTimeBuffered(video.buffered, target, video.duration)
        setSeekWait(video.seeking ? { seconds: target, buffered } : null)
        setTime(target)
        saveProgress.current?.(progress.position, true)
      } else if (copyLocalMedia.current) {
        void seekLocal(video, position)
      } else {
        setControlError('seekUnavailable')
      }
    }
  }

  function mute() {
    if (volume === 0) {
      setVolume(0.8)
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
      case 'arrowleft': if (videoRef.current) seek(videoRef.current.currentTime - 5); break
      case 'arrowright': if (videoRef.current) seek(videoRef.current.currentTime + 5); break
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
    if (!pendingSeek.current) {
      setSeekWait(current => current && !current.buffered && isTimeBuffered(ranges, current.seconds, size)
        ? { ...current, buffered: true } : current)
    }
  }

  function prepareNext(video) {
    if (!nextEpisode || !autoNext || sheetOpen || options || pendingSeek.current || !visibleRef.current || !hasPlayed.current
        || video.paused || video.ended || video.seeking || video.readyState < 3 || failed.current) return
    const buffer = nextEpisodeBufferState(video)
    if (buffer === 'ready') {
      preparation.offer({ sourceId: source.sourceId, itemId: source.itemId, episodeId: nextEpisode.id })
    } else if (buffer === 'low') {
      preparation.stopWarmup()
    }
  }

  function retry(automatic) {
    preparation.clear()
    onRetry(progress.position, {
      autoStart: visibleRef.current && (!automatic || wantsPlay.current),
      completionPaused: automatic && pausedForCompletion.current,
      recoveryAttempt: automatic ? recoveryAttempt + 1 : 0,
      refresh: true,
    })
  }

  function switchQuality(quality) {
    const video = videoRef.current
    if (!video || quality === qualityPreference) return
    if (!video.ended) progress.capture(video, mediaPreview.current)
    preparation.clear()
    onQuality(quality, progress.position, {
      autoStart: visibleRef.current && wantsPlay.current && !video.ended,
      completionPaused: pausedForCompletion.current,
      refresh: false,
    })
  }

  function handleFailure(reason, status) {
    if (failed.current) return
    const video = videoRef.current
    if (video) progress.capture(video, mediaPreview.current)
    failed.current = true
    const recoverable = ['mediaEndedEarly', 'mediaError', 'mediaDecodeFailed', 'mediaUnsupported',
      'hlsNetworkError', 'mediaNetworkFailed', 'seekCopyFailed'].includes(reason) || requiresFreshMedia(status)
    if (recoverable && recoveryAttempt === 0) {
      rememberInterruption(reason, status, video, progress.position, video ? bufferedAhead(video) : null)
    }
    if (source.kind === 'catalog' && recoverable && visibleRef.current && recoveryAttempt < 2) {
      retry(true)
    } else {
      preparation.clear()
      autoStartPending.current = false
      setFailure(reason)
    }
  }

  function waiting(video) {
    if (video.seeking && (localMedia || isTimeBuffered(video.buffered, video.currentTime, video.duration))) return
    if (!video.paused) {
      if (nextEpisodeBufferState(video) !== 'finishing') preparation.stopWarmup()
      setPhase('buffering')
    }
  }

  function restorePosition(video) {
    if (progress.restore(video, mediaPreview.current)) {
      setTime(progress.position.seconds)
      if (retryState?.seekMedia) saveProgress.current?.(progress.position, true)
    }
  }

  function updateTimeline(video) {
    restorePosition(video)
    setDuration(video.duration)
    updateBuffer(video)
  }

  handlers.current = {
    failure: handleFailure,
    events: {
      loadedmetadata: updateTimeline,
      durationchange: updateTimeline,
      progress(video) {
        restorePosition(video)
        updateBuffer(video)
        prepareNext(video)
      },
      timeupdate(video) {
        if (!video.error && !failed.current && !video.ended && !video.seeking && video.readyState >= 2) setTime(video.currentTime)
        if (!video.paused) {
          recordProgress(video, false)
          prepareNext(video)
        }
      },
      seeking: waiting,
      seeked(video) {
        if (!video.seeking && !pendingSeek.current) setSeekWait(null)
        recordProgress(video, true)
        if (!video.paused && video.readyState >= 3) setPhase('playing')
      },
      canplay: readyToPlay,
      play(video) {
        if (!visibleRef.current || !wantsPlay.current) video.pause()
        else setPhase(video.readyState >= 3 ? 'starting' : 'buffering')
      },
      playing(video) {
        if (!visibleRef.current || !wantsPlay.current) {
          video.pause()
          return
        }
        hasPlayed.current = true
        progress.capture(video, mediaPreview.current)
        setPhase('playing')
        prepareNext(video)
      },
      waiting,
      stalled(video) {
        if (video.readyState < 3) waiting(video)
      },
      pause(video) {
        recordProgress(video, true)
        if (!video.ended) {
          if (!video.error && !failed.current) wantsPlay.current = false
          preparation.clear()
          setPhase('paused')
        }
      },
      ended(video) {
        if (!video.ended || video.seeking || pendingSeek.current || failed.current) return
        if (!progress.completed(video)) {
          handleFailure('mediaEndedEarly')
          return
        }
        recordProgress(video, true)
        setPhase('ended')
        if (swipe.isSwitching()) return
        if (visibleRef.current && autoNext && !pausedForCompletion.current && !pendingSeek.current && onNext) onNext()
        else preparation.clear()
      },
      error(video) {
        const { error } = video
        if (!error || error.code === 1) return
        const reason = { 2: 'mediaNetworkFailed', 3: 'mediaDecodeFailed', 4: 'mediaUnsupported' }[error.code]
        handleFailure(reason ?? 'mediaError')
      },
    },
  }

  const neighbor = swipe.offset < 0 ? nextEpisode : previousEpisode

  return (
    <section ref={player} className="djp-player" aria-label={t('player')} tabIndex={0}
      onPointerMove={wakeControls} onPointerDown={wakeControls} onFocus={wakeControls}
      onKeyDown={event => {
        wakeControls()
        if (sheetOpen && event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          closeSheet()
        } else if (!sheetOpen) shortcuts(event)
      }}>
      <div ref={overlay} className="djp-stage" data-idle={idle || undefined}>
        {swipe.offset !== 0 && neighbor && <div className="djp-swipe-neighbor" aria-hidden="true" data-settling={swipe.settling || undefined}
          style={{ transform: 'translateY(' + (swipe.offset + (swipe.offset < 0 ? swipe.height : -swipe.height)) + 'px)' }}>
          {t('episodeLabel').replace('{number}', neighbor.number)}
        </div>}
        <div ref={videoMount} className="djp-video-mount" data-settling={swipe.settling || undefined}
          style={swipe.offset || swipe.settling ? { transform: 'translateY(' + swipe.offset + 'px)' } : undefined} />
        <header className="djp-watch-head">
          <IconButton label={t(backLabel)} onClick={async () => {
            if (fullscreen) await toggleFullscreen()
            recordProgress(videoRef.current, true)
            onBrowse()
          }}><IBack size={23} /></IconButton>
          <span className="djp-now-label">{nowLabel}</span>
          <PlaybackOptions open={options} setOpen={setOptions}
            speed={speed} volume={muted ? 0 : volume} autoNext={autoNext} hasEpisodes={hasEpisodes}
            rendition={rendition} qualityPreference={qualityPreference} onQuality={onQuality ? switchQuality : undefined}
            onRate={setSpeed} onVolume={setVolume} onAutoNext={setAutoNext} t={t}
          />
        </header>
        {!failure && phase !== 'loading' && (
          <button className="djp-stage-toggle" type="button" {...swipe.handlers}
            onPointerDown={event => {
              touchWake.current = idle && event.pointerType !== 'mouse'
              swipe.handlers.onPointerDown(event)
            }}
            aria-label={t(playing ? 'pause' : phase === 'ended' ? 'replay' : 'play')} onClick={event => {
              const reveal = touchWake.current && event.detail > 0
              touchWake.current = false
              if (swipe.consumeClick(event) || reveal) return
              player.current.focus({ preventScroll: true })
              toggle()
            }}>
            {!playing && !showWait && <span className="djp-stage-play">{phase === 'ended' ? <IRefresh size={27} /> : <IPlayF size={32} />}</span>}
          </button>
        )}
        {failure ? (
          <div className="djp-stage-message djp-feedback" role="alert">
            <span>{t(failure)}</span>
            <button type="button" className="djp-primary" onClick={() => retry(false)}>{t('retry')}</button>
          </div>
        ) : showWait && (
          <div className="djp-stage-status" role="status" aria-atomic="true">
            <span className="djp-tide" aria-hidden="true">
              {tideHeights.map((height, index) => <i key={index}
                style={{ height, animationDelay: (index * 75 - 1120) + 'ms' }} />)}
            </span>
            <span>{seekWait ? t('seekingTo').replace('{time}', formatTime(seekWait.seconds))
              : t(phase === 'loading' && recoveryAttempt ? 'recovering' : phase)}</span>
          </div>
        )}
        <footer className="djp-watch-foot">
          <div className="djp-watch-info">
            <div className="djp-playing-title">
              {(controlError || settingsError) && <p className="djp-control-error" role="status">{t(controlError || settingsError)}</p>}
              {taskInterrupted && !failure && !playing && <p className="djp-control-error" role="status">{t('taskPaused')}</p>}
              {preview && <span className="djp-preview">{t('sourcePreview')}</span>}
              <h2 title={source.title}>{source.title}</h2>
              {showSubtitle && <p title={subtitle}>{subtitle}</p>}
            </div>
            <IconButton label={t(isMuted ? 'unmute' : 'mute')} shortcut="M" onClick={mute}>
              {isMuted ? <IVolMute size={19} /> : <IVol size={19} />}
            </IconButton>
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
            {hasEpisodes && <>
              <IconButton label={t('previous')} disabled={!onPrevious} onClick={onPrevious}><IPrevious size={18} /></IconButton>
              <IconButton label={t('next')} disabled={!onNext} onClick={onNext}><INext size={18} /></IconButton>
            </>}
            <IconButton label={t(fullscreen ? 'exitFullscreen' : 'fullscreen')} shortcut={fullscreen ? 'Esc' : 'F'} onClick={toggleFullscreen}>
              {fullscreen ? <ICompress size={18} /> : <IExpand size={18} />}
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
            <EpisodeList episodes={episodes} current={source.episodeId} onSelect={episode => {
              closeSheet()
              onEpisode(episode)
            }} t={t} />
          </div>
        </div>
      </>}
    </section>
  )
}
