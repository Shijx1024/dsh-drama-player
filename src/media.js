export function localSource(file) {
  if (!file.type.startsWith('video/') && !/\.(mp4|m4v|webm|ogv|mov|mkv)$/i.test(file.name)) return null
  return { kind: 'file', title: file.name, file }
}

export function requiresFreshMedia(status) {
  return [401, 403, 404, 410].includes(status)
}

export function supportedVideoCodecs(video) {
  const types = {
    avc: 'avc1.640029', hevc: 'hvc1.1.6.L123.B0', av1: 'av01.0.08M.08', vvc: 'vvc1',
  }
  return Object.entries(types).filter(([, codec]) => video.canPlayType(`video/mp4; codecs="${codec}"`)).map(([family]) => family)
}

export function attachMedia(video, source, Hls, onError, { speculative = false } = {}) {
  const objectUrl = source.kind === 'file' ? URL.createObjectURL(source.file) : null
  const url = objectUrl ?? source.url
  let hls
  let triedRecovery = false

  function destroyHls() {
    const current = hls
    hls = undefined
    current?.destroy()
  }

  if (source.kind === 'hls' && Hls.isSupported()) {
    hls = new Hls({ enableWorker: false, ...(speculative && {
      maxBufferLength: 4, maxMaxBufferLength: 8, maxBufferSize: 4 * 1024 * 1024,
    }) })
    hls.on(Hls.Events.ERROR, (_event, error) => {
      const network = error.type === Hls.ErrorTypes.NETWORK_ERROR
      const status = network ? error.response?.code : undefined
      if (!hls || (!error.fatal && !requiresFreshMedia(status))) return
      if (error.type === Hls.ErrorTypes.MEDIA_ERROR && !triedRecovery) {
        triedRecovery = true
        hls.recoverMediaError()
        return
      }
      onError(network ? 'hlsNetworkError' : 'mediaError', status)
      destroyHls()
    })
    hls.attachMedia(video)
    hls.loadSource(url)
  } else if (source.kind !== 'hls' || video.canPlayType('application/vnd.apple.mpegurl')) {
    video.src = url
  } else {
    onError('hlsUnavailable')
  }

  const release = () => {
    destroyHls()
    video.pause()
    video.removeAttribute('src')
    video.load()
    if (objectUrl) URL.revokeObjectURL(objectUrl)
  }
  release.rest = () => {
    hls?.stopLoad()
    video.preload = 'metadata'
  }
  release.activate = () => {
    if (hls && speculative) {
      const { DefaultConfig } = Hls
      hls.config.maxBufferLength = DefaultConfig.maxBufferLength
      hls.config.maxMaxBufferLength = DefaultConfig.maxMaxBufferLength
      hls.config.maxBufferSize = DefaultConfig.maxBufferSize
      if (!hls.loadingEnabled) hls.startLoad(video.currentTime)
    }
    video.preload = 'auto'
  }
  return release
}

export function bufferedAhead(video) {
  const { buffered, currentTime } = video
  for (let i = 0; i < buffered.length; i++) {
    if (buffered.start(i) <= currentTime + 0.05 && buffered.end(i) > currentTime) {
      return buffered.end(i) - currentTime
    }
  }
  return 0
}

export function createMediaSession(source, Hls, speculative) {
  const video = document.createElement('video')
  video.playsInline = true
  video.preload = speculative ? 'auto' : 'metadata'
  let failure, reportFailure
  const release = attachMedia(video, source, Hls, (reason, status) => {
    failure = { reason, status }
    reportFailure?.(failure)
  }, { speculative })
  return {
    video,
    preview: Boolean(source.preview),
    quality: source.quality,
    qualities: source.qualities,
    get failed() { return Boolean(failure || video.error) },
    onFailure(handler) {
      reportFailure = handler
      if (failure) handler(failure)
    },
    rest: release.rest,
    activate: release.activate,
    dispose() {
      reportFailure = undefined
      release()
      video.remove()
    },
  }
}

export function seekAt(clientX, { left, width }, duration) {
  if (width <= 0 || !Number.isFinite(duration) || duration <= 0) return null
  return Math.max(0, Math.min(1, (clientX - left) / width)) * duration
}

export function formatTime(value) {
  if (!Number.isFinite(value) || value < 0) return '–:––'
  const total = Math.floor(value)
  const seconds = String(total % 60).padStart(2, '0')
  const minutes = Math.floor(total / 60) % 60
  const hours = Math.floor(total / 3600)
  return hours ? hours + ':' + String(minutes).padStart(2, '0') + ':' + seconds : minutes + ':' + seconds
}
