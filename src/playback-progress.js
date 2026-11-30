export class PlaybackProgress {
  constructor(resume) {
    this.position = resume
    this.pending = resume
  }

  restore(video, preview) {
    const saved = this.pending
    if (!saved) return false
    if (saved.preview !== preview || !(saved.seconds > 0 && saved.seconds < saved.duration)) {
      this.pending = null
      this.position = null
      return false
    }
    if (video.readyState < 1 || !Number.isFinite(video.duration) || video.duration <= 0) return false
    this.pending = null
    if (saved.seconds >= video.duration) {
      this.position = null
      return false
    }
    this.seek(video, saved.seconds, preview)
    return true
  }

  seek(video, seconds, preview) {
    const target = Math.max(0, Math.min(seconds, video.duration))
    video.currentTime = target
    this.pending = null
    this.position = { seconds: target, duration: video.duration, preview }
  }

  capture(video, preview) {
    if (this.pending || (!video.ended && video.readyState < 2) || video.error || video.seeking
        || !Number.isFinite(video.currentTime) || !Number.isFinite(video.duration) || video.duration <= 0) return
    const seconds = video.ended ? video.duration : Math.min(video.duration, Math.max(0, video.currentTime))
    this.position = { seconds, duration: video.duration, preview }
  }
}
