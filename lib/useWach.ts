// Bildschirm an (Screen Wake Lock) - fuer Form im Training und Piano bei der
// Aufnahme. Nur solange die App offen ist: iOS gibt die Sperre beim
// Verlassen frei, beim Zurueckkommen wird sie neu geholt.

import { useEffect } from 'react'

export const kannWach = typeof navigator !== 'undefined' && 'wakeLock' in navigator

/** Haelt den Bildschirm an, solange `an` gilt. */
export function useWach(an: boolean) {
  useEffect(() => {
    if (!an || !kannWach) return
    let sperre: WakeLockSentinel | null = null
    let vorbei = false
    const hole = async () => {
      if (vorbei || document.visibilityState !== 'visible') return
      try {
        const neu = await navigator.wakeLock.request('screen')
        // Schon wieder aus, waehrend die Anfrage lief: gleich freigeben.
        if (vorbei) void neu.release().catch(() => {})
        else sperre = neu
      } catch {
        sperre = null
      }
    }
    void hole()
    const sichtbar = () => void hole()
    document.addEventListener('visibilitychange', sichtbar)
    return () => {
      vorbei = true
      document.removeEventListener('visibilitychange', sichtbar)
      void sperre?.release().catch(() => {})
    }
  }, [an])
}
