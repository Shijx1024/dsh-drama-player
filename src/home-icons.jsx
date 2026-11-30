import React from 'react'
import { hongguoId, huangguoId } from './sources.js'

export function SettingsIcon() {
  return <svg aria-hidden="true" width="15" height="15" viewBox="0 0 20 20" fill="none"
    stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
    <path d="M3 6h5m4 0h5M3 14h8m4 0h2" />
    <circle cx="10" cy="6" r="2" /><circle cx="13" cy="14" r="2" />
  </svg>
}

export function SourceMark({ id }) {
  const fruit = id === huangguoId || id === hongguoId
  return <span className="djp-source-tile-icon" data-kind={fruit ? id : 'library'}>
    <svg aria-hidden="true" width="30" height="30" viewBox="0 0 32 32" fill="none">
      {fruit ? <>
        <path d={id === huangguoId
          ? 'M19 8c.1-3.6 3.3-5.2 6.5-5.2-.5 3.7-2.8 6-6.5 5.2ZM15.3 8.5c-2-2.6-4.9-3-7.4-2.4 1.7 3.2 4.3 4.2 7.4 2.4Z'
          : 'M16 9.5c.2-3.7 3.2-6.5 7.8-6.7-.7 4-3.1 6.6-7.8 6.7Z'} fill="currentColor" />
        <path fill="currentColor" fillRule="evenodd"
          d="M16 9.4c6.2 0 11 3.7 11 9.5 0 6.2-4.6 10.2-11 10.2S5 25.1 5 18.9c0-5.8 4.8-9.5 11-9.5Zm-2.4 5.4v8.5l7-4.2-7-4.3Z" />
      </> : <g stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
        <path d="M5 10.5h8l2.4 2.5H27v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2Z" />
        <path d="M8 7.5h7l2.3 2.3H25" strokeLinecap="round" /><path d="m14 16.7 5.2 3.1-5.2 3.2Z" fill="currentColor" stroke="none" />
      </g>}
    </svg>
  </span>
}
