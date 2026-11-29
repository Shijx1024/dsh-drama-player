export function localSource(file) {
  if (!file.type.startsWith('video/') && !/\.(mp4|m4v|webm|ogv|mov|mkv)$/i.test(file.name)) return null
  return { kind: 'file', title: file.name, file }
}

export function attachMedia(video, source, Hls, onError) {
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
    hls = new Hls({ enableWorker: false })
    hls.on(Hls.Events.ERROR, (_event, error) => {
      if (!hls || !error.fatal) return
      if (error.type === Hls.ErrorTypes.MEDIA_ERROR && !triedRecovery) {
        triedRecovery = true
        hls.recoverMediaError()
        return
      }
      destroyHls()
      onError(error.type === Hls.ErrorTypes.NETWORK_ERROR ? 'hlsNetworkError' : 'mediaError')
    })
    hls.attachMedia(video)
    hls.loadSource(url)
  } else if (source.kind !== 'hls' || video.canPlayType('application/vnd.apple.mpegurl')) {
    video.src = url
  } else {
    onError('hlsUnavailable')
  }

  return () => {
    destroyHls()
    video.pause()
    video.removeAttribute('src')
    video.load()
    if (objectUrl) URL.revokeObjectURL(objectUrl)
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
