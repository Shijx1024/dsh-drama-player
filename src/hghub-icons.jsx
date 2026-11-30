// Player glyphs from HGhub (ref/HGhub, revision 1d6cc47). See Required Notice in LICENSE.
import React from 'react'

const S = (drawing, fill = false) => function Icon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24"
      fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'}
      strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {drawing}
    </svg>
  )
}

export const IExpand = S(<><path d="M8.5 3.5H3.5v5" /><path d="M15.5 3.5h5v5" /><path d="M8.5 20.5h-5v-5" /><path d="M15.5 20.5h5v-5" /></>)
export const ICompress = S(<><path d="M3.5 8.5h5v-5" /><path d="M20.5 8.5h-5v-5" /><path d="M3.5 15.5h5v5" /><path d="M20.5 15.5h-5v5" /></>)
export const IPlayF = S(<path d="M7.5 4.3c0-1 1.1-1.6 2-1.1l11 6.7c.9.5.9 1.7 0 2.2l-11 6.7c-.9.5-2-.1-2-1.1Z" />, true)
export const ICheck = S(<path d="m4.5 12.5 5 5 10-11" />)
export const IVol = S(<><path d="M4 9.5v5h3.2L12 18.8V5.2L7.2 9.5Z" fill="currentColor" stroke="none" /><path d="M15.5 9a4.3 4.3 0 0 1 0 6" /><path d="M18 6.5a8 8 0 0 1 0 11" /></>)
export const IVolMute = S(<><path d="M4 9.5v5h3.2L12 18.8V5.2L7.2 9.5Z" fill="currentColor" stroke="none" /><path d="m15.5 9.5 5 5" /><path d="m20.5 9.5-5 5" /></>)
export const INext = S(<><path d="M5 5v14l10-7Z" fill="currentColor" stroke="none" /><path d="M18 5v14" /></>)
export const IPrevious = S(<><path d="m19 5-10 7 10 7Z" fill="currentColor" stroke="none" /><path d="M6 5v14" /></>)
export const IBack = S(<path d="m14.5 5-7 7 7 7" />)
export const IChevronRight = S(<path d="m9.5 5 7 7-7 7" />)
export const IChevronUp = S(<path d="m5 15 7-7 7 7" />)
export const IClose = S(<path d="m6 6 12 12M18 6 6 18" />)
export const IRefresh = S(<path d="M20 5v5h-5M20 10a8 8 0 1 0-.6 6" />)
export const IHistory = S(<><path d="M4 5v5h5M4 10a8 8 0 1 1 .6 6" /><path d="M12 7.5v5l3 2" /></>)
export const ISpeed = S(<><circle cx="12" cy="12" r="8.5" /><path d="m12 12 3-3M12 3.5v2" /></>)
export const IMore = S(<><circle cx="12" cy="5" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="12" cy="19" r="1.6" /></>, true)
