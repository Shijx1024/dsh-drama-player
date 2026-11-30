import React, { useEffect, useRef, useState } from 'react'
import { formatTime, seekAt } from './media.js'

export function SeekBar({ duration, time, buffered, onSeek, label }) {
  const input = useRef(null)
  const pointer = useRef(null)
  const [preview, setPreview] = useState(null)
  const [hoverTime, setHoverTime] = useState(null)
  const enabled = Number.isFinite(duration) && duration > 0
  const displayed = preview ?? time
  const progress = enabled ? Math.min(displayed / duration, 1) : 0
  const hint = preview ?? hoverTime

  useEffect(() => () => pointer.current?.abort(), [])

  function cancel() {
    pointer.current?.abort()
    pointer.current = null
    setPreview(null)
    setHoverTime(null)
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
      <div className="djp-seek-target" onPointerDown={startDrag} data-dragging={preview !== null || undefined}
        onPointerMove={event => {
          if (enabled && !pointer.current && event.pointerType === 'mouse') {
            setHoverTime(seekAt(event.clientX, event.currentTarget.getBoundingClientRect(), duration))
          }
        }}
        onPointerLeave={() => setHoverTime(null)}>
        {enabled && hint !== null && <span className="djp-seek-hint" aria-hidden="true"
          style={{ '--djp-hint-position': (hint / duration) * 100 + '%' }}>{formatTime(hint)}</span>}
        <div className="djp-seek-track" aria-hidden="true">
          <span className="djp-seek-buffered" style={{ width: buffered * 100 + '%' }} />
          <span className="djp-seek-played" style={{ width: progress * 100 + '%' }} />
          {enabled && <span className="djp-seek-dot" style={{ left: progress * 100 + '%' }} />}
        </div>
        <input
          ref={input}
          type="range"
          aria-label={label}
          aria-valuetext={enabled ? formatTime(displayed) + ' / ' + formatTime(duration) : undefined}
          min={0}
          max={enabled ? duration : 1}
          step={0.1}
          value={enabled ? Math.min(displayed, duration) : 0}
          disabled={!enabled}
          onKeyDown={event => {
            const direction = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key]
            if (!direction || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
            event.preventDefault()
            event.stopPropagation()
            onSeek(Math.max(0, Math.min(duration, time + direction * 5)))
          }}
          onChange={event => { if (!pointer.current) onSeek(event.currentTarget.valueAsNumber) }}
        />
      </div>
    </div>
  )
}
