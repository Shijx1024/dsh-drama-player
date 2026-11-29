import React, { useEffect, useRef, useState } from 'react'
import { formatTime, seekAt } from './media.js'

export function SeekBar({ duration, time, buffered, onSeek, label }) {
  const input = useRef(null)
  const pointer = useRef(null)
  const [preview, setPreview] = useState(null)
  const enabled = Number.isFinite(duration) && duration > 0
  const displayed = preview ?? time
  const progress = enabled ? Math.min(displayed / duration, 1) : 0

  useEffect(() => () => pointer.current?.abort(), [])

  function cancel() {
    pointer.current?.abort()
    pointer.current = null
    setPreview(null)
  }

  function startDrag(event) {
    if (!enabled || event.button !== 0 || pointer.current) return
    const track = event.currentTarget
    const positionAt = x => seekAt(x, track.getBoundingClientRect(), duration)
    const position = positionAt(event.clientX)
    if (position === null) return

    event.preventDefault()
    input.current.focus({ preventScroll: true })
    const id = event.pointerId
    const controller = new AbortController()
    const options = { capture: true, signal: controller.signal }
    pointer.current = controller
    setPreview(position)

    window.addEventListener('pointermove', move => {
      if (move.pointerId !== id) return
      if (move.pointerType === 'mouse' && move.buttons === 0) cancel()
      else setPreview(positionAt(move.clientX))
    }, options)
    window.addEventListener('pointerup', up => {
      if (up.pointerId !== id) return
      const target = positionAt(up.clientX)
      cancel()
      if (target !== null) onSeek(target)
    }, options)
    window.addEventListener('pointercancel', cancelEvent => {
      if (cancelEvent.pointerId === id) cancel()
    }, options)
    window.addEventListener('blur', cancel, { signal: controller.signal })
  }

  return (
    <div className="djp-timeline">
      <div className="djp-time" aria-hidden="true">
        <span>{formatTime(displayed)}</span><span>{formatTime(duration)}</span>
      </div>
      <div className="djp-seek-target" onPointerDown={startDrag}>
        <div className="djp-seek-track" aria-hidden="true">
          <span className="djp-seek-buffered" style={{ width: buffered * 100 + '%' }} />
          <span className="djp-seek-played" style={{ width: progress * 100 + '%' }} />
          {enabled && <span className="djp-seek-dot" style={{ left: progress * 100 + '%' }} />}
        </div>
        <input
          ref={input}
          type="range"
          aria-label={label}
          aria-valuetext={formatTime(displayed)}
          min={0}
          max={enabled ? duration : 1}
          step={0.1}
          value={enabled ? Math.min(displayed, duration) : 0}
          disabled={!enabled}
          onChange={event => { if (!pointer.current) onSeek(event.currentTarget.valueAsNumber) }}
        />
      </div>
    </div>
  )
}
