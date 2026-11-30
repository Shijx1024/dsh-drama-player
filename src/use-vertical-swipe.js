// Gesture settling adapted from HGhub's useVerticalSwipe.ts (revision 9a2585e).
import { useEffect, useRef, useState } from 'react'

const initial = { offset: 0, height: 1, settling: false }

export function useVerticalSwipe(enabled, previous, next) {
  const [motion, setMotion] = useState(initial)
  const timer = useRef()
  const gesture = useRef()
  const suppressClick = useRef(false)
  const switching = useRef(false)
  const latest = useRef({ enabled, previous, next })
  latest.current = { enabled, previous, next }

  function cancel() {
    clearTimeout(timer.current)
    timer.current = undefined
    gesture.current = undefined
    suppressClick.current = false
    switching.current = false
    setMotion(initial)
  }

  useEffect(() => { if (!enabled) cancel() }, [enabled])
  useEffect(() => () => clearTimeout(timer.current), [])

  return {
    ...motion,
    handlers: {
      onPointerDown(event) {
        if (event.pointerType === 'mouse') {
          suppressClick.current = false
          return
        }
        if (!enabled || !event.isPrimary || event.button !== 0 || timer.current !== undefined) return
        suppressClick.current = false
        gesture.current = {
          id: event.pointerId, x: event.clientX, y: event.clientY, at: performance.now(),
          height: event.currentTarget.clientHeight, axis: '',
        }
        event.currentTarget.setPointerCapture(event.pointerId)
      },
      onPointerMove(event) {
        const drag = gesture.current
        if (!drag || drag.id !== event.pointerId) return
        const distance = event.clientY - drag.y
        const horizontal = Math.abs(event.clientX - drag.x)
        if (!drag.axis && Math.max(Math.abs(distance), horizontal) >= 10) {
          drag.axis = Math.abs(distance) > horizontal * 1.1 ? 'vertical' : 'horizontal'
        }
        if (drag.axis !== 'vertical') return
        const action = distance < 0 ? next : previous
        const offset = Math.max(-drag.height, Math.min(drag.height, distance * (action ? 1 : 0.2)))
        setMotion({ offset, height: drag.height, settling: false })
      },
      onPointerUp(event) {
        const drag = gesture.current
        if (!drag || drag.id !== event.pointerId) return
        gesture.current = undefined
        suppressClick.current = Boolean(drag.axis)
        if (drag.axis !== 'vertical') return
        const distance = event.clientY - drag.y
        const elapsed = performance.now() - drag.at
        const direction = distance < 0 ? 'next' : 'previous'
        const action = latest.current[direction]
        const travel = Math.abs(distance)
        const commit = action && (travel >= Math.max(60, drag.height * 0.16)
          || (travel >= 32 && travel / Math.max(1, elapsed) > 0.55))
        switching.current = Boolean(commit)
        const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 220
        if (duration) {
          setMotion({ offset: commit ? Math.sign(distance) * drag.height : 0, height: drag.height, settling: true })
        }
        timer.current = setTimeout(() => {
          timer.current = undefined
          switching.current = false
          if (commit && latest.current.enabled) latest.current[direction]?.()
          setMotion(initial)
        }, duration)
      },
      onPointerCancel(event) {
        if (gesture.current?.id === event.pointerId) cancel()
      },
      onLostPointerCapture(event) {
        if (gesture.current?.id === event.pointerId) cancel()
      },
    },
    isSwitching: () => switching.current,
    consumeClick(event) {
      if ((!suppressClick.current && timer.current === undefined) || event.detail === 0) return false
      suppressClick.current = false
      return true
    },
  }
}
