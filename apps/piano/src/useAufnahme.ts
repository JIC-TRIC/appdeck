// Aufnahme mit dem Mikrofon des iPhones, waehrend geuebt wird.
//
// - Mikrofon erst beim Tipp, ohne Sprachverarbeitung (klingt sonst nicht nach
//   Klavier). Nach jeder Aufnahme werden alle Spuren beendet - das Mikrofon ist
//   dann frei und die naechste Aufnahme holt es neu.
// - Die Datei entsteht schon beim Stoppen: Teilen muss direkt im Tipp laufen,
//   ohne await davor, sonst lehnt Safari ab.
// - Unterbrechungen (App-Wechsel, Anruf, Fehler) beenden die Aufnahme sauber,
//   das Bisherige bleibt als Datei erhalten.
// - Der Pegel zeigt, dass Ton ankommt. Liefert das Mikrofon reine Stille (iOS
//   tut das manchmal beim wiederholten Holen), gibt es einen Hinweis.

import { useCallback, useEffect, useRef, useState } from 'react'
import { useWach } from '@lib/useWach'
import { dateiname, endung, grundTyp, mikrofonFehler, waehleFormat } from './aufnahme'

export interface Aufnahme {
  id: number
  file: File
  url: string
  sekunden: number
  geteilt: boolean
}

export type AufnahmePhase = 'bereit' | 'startet' | 'laeuft'

interface Lauf {
  stream: MediaStream
  recorder: MediaRecorder
  chunks: Blob[]
  mime: string
  start: number
  ende: number
  ctx: AudioContext | null
  raf: number
  stummTimer: number
  grund: string | null
  stoppt: boolean
  fertig: boolean
}

const UNTERBROCHEN = 'Aufnahme unterbrochen – das Bisherige ist erhalten. Beim Aufnehmen Piano offen lassen.'
const FEHLER = 'Die Aufnahme hatte einen Fehler – das Bisherige ist erhalten.'
/** Spitzenpegel, unter dem nur noch digitale Stille ankommt (kein Raumrauschen) */
const STILLE = 1e-6

function aufraeumen(l: Lauf) {
  cancelAnimationFrame(l.raf)
  window.clearTimeout(l.stummTimer)
  for (const t of l.stream.getTracks()) {
    t.onended = null
    t.onmute = null
    t.onunmute = null
    t.stop()
  }
  void l.ctx?.close().catch(() => {})
  l.ctx = null
}

// Fuer den Pegel. Im Tipp angelegt, sonst laesst Safari ihn stumm.
function neuerKontext(): AudioContext | null {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AC) return null
    const ctx = new AC()
    void ctx.resume().catch(() => {})
    return ctx
  } catch {
    return null
  }
}

export function useAufnahme({ titel, onStart, onEnde }: { titel: string; onStart?: () => void; onEnde?: () => void }) {
  const [phase, setPhase] = useState<AufnahmePhase>('bereit')
  const [aufnahmen, setAufnahmen] = useState<Aufnahme[]>([])
  const [meldung, setMeldung] = useState<string | null>(null)
  const [still, setStill] = useState(false)
  const [mikro, setMikro] = useState<string | null>(null)
  const [, setTick] = useState(0)
  /** Balken des Pegels - wird direkt gesetzt, nicht 60-mal pro Sekunde neu gezeichnet */
  const pegel = useRef<HTMLElement | null>(null)
  const lauf = useRef<Lauf | null>(null)
  const startet = useRef(false)
  /** Stopp getippt, waehrend das Mikrofon noch angefragt wird */
  const abbruch = useRef(false)
  const weg = useRef(false)
  const liste = useRef<Aufnahme[]>([])
  const opts = useRef({ titel, onStart, onEnde })
  useEffect(() => {
    opts.current = { titel, onStart, onEnde }
  })
  useEffect(() => {
    liste.current = aufnahmen
  }, [aufnahmen])

  useWach(phase === 'laeuft')

  useEffect(() => {
    if (phase !== 'laeuft') return
    const id = window.setInterval(() => setTick((t) => t + 1), 500)
    return () => window.clearInterval(id)
  }, [phase])

  const fertig = useCallback((l: Lauf) => {
    if (l.fertig) return
    l.fertig = true
    aufraeumen(l)
    if (lauf.current === l) lauf.current = null
    if (weg.current) return
    setPhase('bereit')
    setStill(false)
    opts.current.onEnde?.()
    if (l.grund) setMeldung(l.grund)
    if (!l.chunks.length) {
      if (!l.grund) setMeldung('Die Aufnahme ist leer geblieben.')
      return
    }
    const typ = grundTyp(l.recorder.mimeType || l.mime || 'audio/mp4')
    const file = new File(l.chunks, dateiname(opts.current.titel, endung(typ), new Date(l.start)), { type: typ })
    const neu: Aufnahme = {
      id: l.start,
      file,
      url: URL.createObjectURL(file),
      sekunden: Math.max(1, Math.round(((l.ende || Date.now()) - l.start) / 1000)),
      geteilt: false,
    }
    setAufnahmen((xs) => [...xs, neu])
  }, [])

  const beende = useCallback(
    (l: Lauf, grund?: string) => {
      if (l.stoppt) return
      l.stoppt = true
      l.ende = Date.now()
      if (grund) l.grund = grund
      try {
        if (l.recorder.state !== 'inactive') l.recorder.stop()
      } catch {
        /* dann eben ueber den Notausgang unten */
      }
      // Normal kommt "stop" gleich und ruft fertig(). Bleibt es aus (iOS im
      // Hintergrund, Fehler), wird die Aufnahme trotzdem abgeschlossen.
      window.setTimeout(() => fertig(l), 3000)
    },
    [fertig],
  )

  const stop = useCallback(
    (grund?: string) => {
      const l = lauf.current
      if (l) beende(l, grund)
      else if (startet.current && !grund) abbruch.current = true
    },
    [beende],
  )

  const beginne = useCallback(
    (stream: MediaStream, ctx: AudioContext | null) => {
      const mime = waehleFormat((t) => MediaRecorder.isTypeSupported(t)) ?? ''
      let recorder: MediaRecorder
      try {
        recorder = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 256000 })
      } catch {
        try {
          recorder = new MediaRecorder(stream)
        } catch {
          for (const t of stream.getTracks()) t.stop()
          void ctx?.close().catch(() => {})
          setPhase('bereit')
          setMeldung('Die Aufnahme ließ sich nicht starten.')
          return
        }
      }
      const l: Lauf = {
        stream,
        recorder,
        chunks: [],
        mime,
        start: Date.now(),
        ende: 0,
        ctx,
        raf: 0,
        stummTimer: 0,
        grund: null,
        stoppt: false,
        fertig: false,
      }
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) l.chunks.push(e.data)
      }
      recorder.onstop = () => fertig(l)
      recorder.onerror = () => beende(l, FEHLER)

      const track = stream.getAudioTracks()[0]
      setMikro(track?.label || null)
      if (track) {
        track.onended = () => beende(l, UNTERBROCHEN)
        // iOS schaltet das Mikrofon bei Anrufen, Siri & Co. stumm. Kurze
        // Aussetzer abwarten, laengere beenden die Aufnahme.
        track.onmute = () => {
          window.clearTimeout(l.stummTimer)
          l.stummTimer = window.setTimeout(() => beende(l, UNTERBROCHEN), 1500)
        }
        track.onunmute = () => window.clearTimeout(l.stummTimer)
      }

      try {
        recorder.start(1000)
      } catch {
        aufraeumen(l)
        setPhase('bereit')
        setMeldung('Die Aufnahme ließ sich nicht starten.')
        return
      }
      l.start = Date.now()
      lauf.current = l
      setStill(false)
      setPhase('laeuft')
      messe(l)
      opts.current.onStart?.()
    },
    // messe braucht nur Refs und Setter, die bleiben gleich
    [beende, fertig],
  )

  // Pegel und Stille-Erkennung, solange die Aufnahme laeuft.
  function messe(l: Lauf) {
    const ctx = l.ctx
    if (!ctx) return
    let analyser: AnalyserNode
    try {
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
      analyser = ctx.createAnalyser()
      analyser.fftSize = 1024
      ctx.createMediaStreamSource(l.stream).connect(analyser)
    } catch {
      return
    }
    const daten = new Float32Array(analyser.fftSize)
    let anzeige = 0
    let lautester = 0
    let gemessen = 0
    let zuletzt = performance.now()
    let stillGemeldet = false
    const schritt = (jetzt: number) => {
      if (l.fertig) return
      // Nur ein laufender Kontext misst - ein angehaltener lieferte Nullen.
      if (ctx.state === 'running') {
        analyser.getFloatTimeDomainData(daten)
        let spitze = 0
        for (let i = 0; i < daten.length; i += 1) {
          const a = Math.abs(daten[i])
          if (a > spitze) spitze = a
        }
        lautester = Math.max(lautester, spitze)
        gemessen += Math.max(0, jetzt - zuletzt)
        anzeige = Math.max(Math.min(1, Math.sqrt(spitze)), anzeige * 0.92)
        const el = pegel.current
        if (el) el.style.transform = `scaleX(${anzeige.toFixed(3)})`
        if (!stillGemeldet && gemessen > 2500 && lautester < STILLE) {
          stillGemeldet = true
          setStill(true)
        } else if (stillGemeldet && spitze >= STILLE) {
          stillGemeldet = false
          setStill(false)
        }
      }
      zuletzt = jetzt
      l.raf = requestAnimationFrame(schritt)
    }
    l.raf = requestAnimationFrame(schritt)
  }

  const start = useCallback(() => {
    if (lauf.current || startet.current) return
    setMeldung(null)
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setMeldung('Hier lässt sich nicht aufnehmen – dafür braucht es https und einen aktuellen Browser.')
      return
    }
    const ctx = neuerKontext()
    startet.current = true
    abbruch.current = false
    setPhase('startet')
    navigator.mediaDevices
      .getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
      .then((stream) => {
        startet.current = false
        if (weg.current || abbruch.current) {
          for (const t of stream.getTracks()) t.stop()
          void ctx?.close().catch(() => {})
          if (!weg.current) setPhase('bereit')
          return
        }
        beginne(stream, ctx)
      })
      .catch((err: unknown) => {
        startet.current = false
        void ctx?.close().catch(() => {})
        if (weg.current) return
        setPhase('bereit')
        setMeldung(mikrofonFehler(err))
      })
  }, [beginne])

  // Teilen ("In Dateien sichern") direkt im Tipp - ohne await davor. Abbrechen
  // des Teilen-Menues ist kein Fehler. Ohne Teilen (Desktop): Download.
  const teilen = useCallback((a: Aufnahme) => {
    const markiere = () => setAufnahmen((xs) => xs.map((x) => (x.id === a.id ? { ...x, geteilt: true } : x)))
    const laden = () => {
      const link = document.createElement('a')
      link.href = a.url
      link.download = a.file.name
      document.body.appendChild(link)
      link.click()
      link.remove()
      markiere()
    }
    try {
      if (navigator.canShare?.({ files: [a.file] })) {
        navigator.share({ files: [a.file] }).then(markiere, (err: unknown) => {
          if (err instanceof DOMException && err.name === 'AbortError') return
          laden()
        })
        return
      }
    } catch {
      /* dann Download */
    }
    laden()
  }, [])

  // App-Wechsel, Sperrbildschirm: iOS nimmt im Hintergrund nicht auf.
  useEffect(() => {
    const sichtbar = () => {
      if (document.visibilityState === 'hidden') stop(UNTERBROCHEN)
    }
    const zu = () => stop(UNTERBROCHEN)
    document.addEventListener('visibilitychange', sichtbar)
    window.addEventListener('pagehide', zu)
    return () => {
      document.removeEventListener('visibilitychange', sichtbar)
      window.removeEventListener('pagehide', zu)
    }
  }, [stop])

  // Ansicht zu: Mikrofon frei, Dateien weg.
  useEffect(() => {
    weg.current = false
    return () => {
      weg.current = true
      const l = lauf.current
      lauf.current = null
      if (l) {
        l.fertig = true
        try {
          if (l.recorder.state !== 'inactive') l.recorder.stop()
        } catch {
          /* egal */
        }
        aufraeumen(l)
      }
      for (const a of liste.current) URL.revokeObjectURL(a.url)
    }
  }, [])

  const l = lauf.current
  return {
    phase,
    /** Sekunden der laufenden Aufnahme */
    sekunden: phase === 'laeuft' && l ? Math.max(0, Math.floor((Date.now() - l.start) / 1000)) : 0,
    aufnahmen,
    /** Laeuft eine Aufnahme oder liegt eine noch nicht geteilte vor? */
    offen: phase !== 'bereit' || aufnahmen.some((a) => !a.geteilt),
    meldung,
    still,
    mikro,
    pegel,
    start,
    stop: () => stop(),
    teilen,
  }
}
