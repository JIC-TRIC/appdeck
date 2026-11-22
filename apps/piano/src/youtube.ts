// Das eingebettete Video steuern (fuer die Aufnahme: stumm schalten, starten,
// Ende erkennen). Dafuer braucht es YouTubes IFrame-API - ein Skript von
// youtube.com, das sich an das vorhandene iframe haengt (enablejsapi=1 in
// embedUrl). Ohne Netz oder wenn es nicht laedt, laeuft das Video wie bisher,
// nur ohne Steuerung.

import { useEffect, useRef, type RefObject } from 'react'

export interface YtPlayer {
  mute(): void
  unMute(): void
  isMuted(): boolean
  playVideo(): void
  /** -1 nicht gestartet, 0 zu Ende, 1 laeuft, 2 pausiert, 3 laedt, 5 bereit */
  getPlayerState(): number
}

interface YtApi {
  Player: new (
    el: HTMLIFrameElement,
    opts: { events?: { onReady?: () => void; onStateChange?: (e: { data: number }) => void } },
  ) => YtPlayer
}

declare global {
  interface Window {
    YT?: YtApi
    onYouTubeIframeAPIReady?: () => void
  }
}

export const YT_ENDE = 0
export const YT_LAEUFT = 1

let laden: Promise<YtApi> | null = null

function ladeApi(): Promise<YtApi> {
  if (window.YT?.Player) return Promise.resolve(window.YT)
  laden ??= new Promise<YtApi>((resolve, reject) => {
    const vorher = window.onYouTubeIframeAPIReady
    window.onYouTubeIframeAPIReady = () => {
      vorher?.()
      if (window.YT?.Player) resolve(window.YT)
    }
    const s = document.createElement('script')
    s.src = 'https://www.youtube.com/iframe_api'
    s.async = true
    s.onerror = () => {
      laden = null
      s.remove()
      reject(new Error('YouTube-API nicht geladen'))
    }
    document.head.appendChild(s)
  })
  return laden
}

/**
 * Haengt die Steuerung an das iframe, solange `an` gilt. Der Player steht erst
 * nach "bereit" im Ref - bis dahin ist er null und Aufrufe entfallen.
 */
export function useYoutube(iframe: RefObject<HTMLIFrameElement | null>, an: boolean, onEnde: () => void) {
  const player = useRef<YtPlayer | null>(null)
  const onEndeRef = useRef(onEnde)
  useEffect(() => {
    onEndeRef.current = onEnde
  })

  useEffect(() => {
    if (!an) return
    let vorbei = false
    ladeApi()
      .then((YT) => {
        const el = iframe.current
        if (vorbei || !el) return
        // Kein destroy() beim Aufraeumen: das wuerde das iframe aus der Seite
        // reissen, das React gehoert.
        const p = new YT.Player(el, {
          events: {
            onReady: () => {
              if (!vorbei) player.current = p
            },
            onStateChange: (e) => {
              if (!vorbei && e.data === YT_ENDE) onEndeRef.current()
            },
          },
        })
      })
      .catch(() => {})
    return () => {
      vorbei = true
      player.current = null
    }
  }, [an, iframe])

  return player
}
