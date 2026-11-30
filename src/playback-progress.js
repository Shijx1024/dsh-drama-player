export class PlaybackProgress {
  constructor(resume, explicitSeek = false) {
    this.position = resume
    this.pending = resume
    this.explicitSeek = explicitSeek
  }

  restore(video, preview) {
    const saved = this.pending
    if (!saved) return false
    if (saved.preview !== preview || (!this.explicitSeek && !(saved.seconds > 0 && saved.seconds < saved.duration))) {
      this.pending = null
      this.position = null
      return false
    }
    if (video.readyState < 1 || !Number.isFinite(video.duration) || video.duration <= 0) return false
    if (!this.explicitSeek && saved.seconds >= video.duration) {
      this.pending = null
      this.position = null
      return false
    }
    return this.seek(video, saved.seconds, preview)
  }

  seek(video, seconds, preview) {
    const target = Math.max(0, Math.min(seconds, video.duration))
    const ranges = video.seekable
    for (let index = 0; index < ranges.length; index++) {
      if (target >= ranges.start(index) && target <= ranges.end(index)) {
        video.currentTime = target
        this.pending = null
        this.position = { seconds: target, duration: video.duration, preview }
        return true
      }
    }
    return false
  }

  capture(video, preview) {
    if ((!video.ended && video.readyState < 2) || video.error || video.seeking
        || !Number.isFinite(video.currentTime) || !Number.isFinite(video.duration) || video.duration <= 0) return
    const seconds = video.ended ? video.duration : Math.min(video.duration, Math.max(0, video.currentTime))
    if (this.pending && seconds < this.pending.seconds) return
    this.pending = null
    this.position = { seconds, duration: video.duration, preview }
  }
}
