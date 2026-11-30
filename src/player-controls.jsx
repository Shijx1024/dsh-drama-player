// Playback controls adapted from HGhub's PlayerControls.tsx (revision 1d6cc47).
import React, { useEffect, useId, useRef } from 'react'
import { ICheck, IMore, ISpeed } from './hghub-icons.jsx'
import { speeds } from './settings.js'

export function IconButton({ label, shortcut, children, ...props }) {
  return (
    <button type="button" aria-label={label} title={shortcut ? label + ' (' + shortcut + ')' : label}
      className="djp-icon-button" {...props}>
      {children}
    </button>
  )
}

export function PlaybackOptions({ speed, volume, autoNext, hasEpisodes, onRate, onVolume, onAutoNext,
  rendition, qualityPreference, onQuality, open, setOpen, t }) {
  const slot = useRef(null)
  const speedTrigger = useRef(null)
  const moreTrigger = useRef(null)
  const menuId = useId()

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
      <button type="button" className="djp-speed" ref={speedTrigger} aria-label={t('speed')} aria-expanded={open === 'speed'}
        aria-controls={open === 'speed' ? menuId : undefined} onClick={() => setOpen(value => value === 'speed' ? '' : 'speed')}>
        <ISpeed size={18} /><span>{speed === 1 ? t('speed') : speed + '×'}</span>
      </button>
      <button type="button" className="djp-icon-button" ref={moreTrigger} aria-label={t('options')} title={t('options')}
        aria-expanded={open === 'settings'} aria-controls={open === 'settings' ? menuId : undefined}
        onClick={() => setOpen(value => value === 'settings' ? '' : 'settings')}>
        <IMore size={20} />
      </button>
      {open === 'speed' && (
        <div className="djp-popover djp-speeds" id={menuId} role="group" aria-label={t('speed')}>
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
        <div className="djp-popover" id={menuId} role="group" aria-label={t('options')}>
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
            <span>{t('volume')}</span>
            <input type="range" min={0} max={1} step={0.01}
              value={volume} onChange={event => onVolume(event.currentTarget.valueAsNumber)} />
          </label>
          {hasEpisodes && <label className="djp-next-setting">
            <span>{t('autoNext')}</span>
            <input type="checkbox" checked={autoNext} onChange={event => onAutoNext(event.currentTarget.checked)} />
          </label>}
        </div>
      )}
    </div>
  )
}
