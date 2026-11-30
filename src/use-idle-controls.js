import { useCallback, useEffect, useRef, useState } from 'react'

export function useIdleControls(enabled) {
  const [idle, setIdle] = useState(false)
  const timer = useRef()
  const wake = useCallback(() => {
    clearTimeout(timer.current)
    setIdle(false)
    if (enabled) timer.current = setTimeout(() => setIdle(true), 1800)
  }, [enabled])
  useEffect(() => {
    wake()
    return () => clearTimeout(timer.current)
  }, [wake])
  return [enabled && idle, wake]
}
