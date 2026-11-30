// Playback controls adapted from HGhub's PlayerControls.tsx (revision 1d6cc47).
import React, { useEffect, useId, useLayoutEffect, useRef } from 'react'
import { ICheck, IMore, ISpeed } from './hghub-icons.jsx'
import { readInterruption } from './playback-timing.js'
import { formatTime } from './media.js'
import { speeds } from './settings.js'

export function IconButton({ label, shortcut, children, ...props }) {
  return (
    <button type="button" aria-label={label} title={shortcut ? label + ' (' + shortcut + ')' : label}
      className="djp-icon-button" {...props}>
      {children}
    </button>
  )
}

function LastInterruption({ t }) {
  const [entry] = React.useState(readInterruption)
  if (!entry) return null
  return <details className="djp-interruption">
    <summary>{t('lastInterruption')}</summary>
    <div>{new Date(entry.at).toLocaleString()}</div>
    <div>{t(entry.reason)}</div>
    <div>{t('lastPosition')} {formatTime(entry.seconds)} / {formatTime(entry.duration)}</div>
    <div>{t('mediaClock')} {formatTime(entry.mediaTime)}</div>
    <div>{t('bufferAtFailure')} {entry.ahead == null ? '–' : entry.ahead.toFixed(1) + ' s'}</div>
    {entry.code != null && <div>MediaError {entry.code}</div>}
    {entry.status != null && <div>HTTP {entry.status}</div>}
  </details>
}

export function PlaybackOptions({ speed, volume, autoNext, hasEpisodes, onRate, onVolume, onAutoNext,
  rendition, qualityPreference, onQuality, open, setOpen, t }) {
  const slot = useRef(null)
  const speedTrigger = useRef(null)
  const moreTrigger = useRef(null)
  const popover = useRef(null)
  const menuId = useId()

  useLayoutEffect(() => {
    if (!open) return
    const selector = open === 'speed' ? '[aria-pressed="true"]' : 'select, input'
    popover.current.querySelector(selector)?.focus({ preventScroll: true })
  }, [open])

  useEffect(() => {
    if (!open) return
    function outside(event) {
      if (!slot.current?.contains(event.target)) setOpen('')
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open, setOpen])

  function close() {
    const trigger = open === 'speed' ? speedTrigger : moreTrigger
    setOpen('')
    trigger.current.focus({ preventScroll: true })
  }

  return (
    <div ref={slot} className="djp-options"
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen('') }}
      onKeyDown={event => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation()
          close()
        }
      }}>
      <button type="button" className="djp-speed" ref={speedTrigger} aria-label={t('speed') + ' · ' + speed + '×'} aria-expanded={open === 'speed'}
        aria-controls={open === 'speed' ? menuId : undefined} onClick={() => setOpen(value => value === 'speed' ? '' : 'speed')}>
        <ISpeed size={18} /><span>{speed === 1 ? t('speed') : speed + '×'}</span>
      </button>
      <button type="button" className="djp-icon-button" ref={moreTrigger} aria-label={t('options')} title={t('options')}
        aria-expanded={open === 'settings'} aria-controls={open === 'settings' ? menuId : undefined}
        onClick={() => setOpen(value => value === 'settings' ? '' : 'settings')}>
        <IMore size={20} />
      </button>
      {open === 'speed' && (
        <div ref={popover} className="djp-popover djp-speeds" id={menuId} role="group" aria-label={t('speed')}
          onKeyDown={event => {
            if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
            const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -2, ArrowDown: 2 }[event.key]
            if (!delta) return
            const buttons = Array.from(event.currentTarget.querySelectorAll('button'))
            const index = Math.max(0, Math.min(buttons.length - 1, buttons.indexOf(event.target) + delta))
            event.preventDefault()
            event.stopPropagation()
            buttons[index].focus()
          }}>
          {speeds.map(rate => (
            <button type="button" key={rate} aria-pressed={speed === rate} onClick={() => {
              onRate(rate)
              close()
            }}>
              <span>{rate === 1 ? t('normalSpeed') : rate + '×'}</span>
              {speed === rate && <ICheck size={15} />}
            </button>
          ))}
        </div>
      )}
      {open === 'settings' && (
        <div ref={popover} className="djp-popover" id={menuId} role="group" aria-label={t('options')}>
          {onQuality && rendition?.options.length > 0 && <label className="djp-next-setting">
            <span>{t('videoQuality')}</span>
            <select value={rendition.options.includes(qualityPreference) ? qualityPreference : 'best'} onChange={event => {
              onQuality(event.currentTarget.value)
              close()
            }}>
              <option value="best">{t('videoQualityAuto')}{rendition.current ? ` · ${rendition.current}` : ''}</option>
              {rendition.options.map(value => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>}
          <label className="djp-volume-setting">
            <span>{t('volume')}<small aria-hidden="true">{Math.round(volume * 100)}%</small></span>
            <input type="range" min={0} max={1} step={0.01}
              aria-valuetext={Math.round(volume * 100) + '%'} value={volume} onChange={event => onVolume(event.currentTarget.valueAsNumber)} />
          </label>
          {hasEpisodes && <label className="djp-next-setting">
            <span>{t('autoNext')}</span>
            <input type="checkbox" checked={autoNext} onChange={event => onAutoNext(event.currentTarget.checked)} />
          </label>}
          <LastInterruption t={t} />
        </div>
      )}
    </div>
  )
}
