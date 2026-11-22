import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import { IonModal } from '@ionic/react'
import { IconClose, IconExternal, IconPause, IconPlay, IconRec, IconShare, IconStop } from '../icons'
import { Sheet, Thumb, PhaseControls } from '../ui'
import { PHASE_LABEL, currentPhase, nextStepLong } from '../model'
import { MIN_SESSION_SECONDS, recordSession, updatePiece } from '../store'
import { dayOf, embedUrl, formatClock, formatDurationLong, formatMinutes } from '../util'
import { useAufnahme, type Aufnahme } from '../useAufnahme'
import { YT_LAEUFT, useYoutube } from '../youtube'
import type { PianoCtx, Piece, Progress, Uebung } from '../types'

// Ueben: Vollbild von unten. Die Uhr rechnet mit Zeitstempeln (laeuft im
// Hintergrund weiter), jede Aenderung landet sofort in piano:uebung.
//
// Laesst sich wie ein Blatt nach unten wegziehen (und am Rechner mit Esc
// schliessen) - das tut dasselbe wie das Kreuz:
// - unter 30 s: zieht frei mit und geht zu, die Sitzung wird verworfen;
// - ab 30 s: das Blatt bleibt schwer (Ionic laesst es dann nur ein Stueck
//   mitgehen, wie bei iOS mit ungesicherten Aenderungen). Weit genug gezogen
//   kommt das Blatt "Wie lief's?" - die Zeit geht nicht verloren.
// Zieht das Programm zu (gespeichert, verworfen), fragt nichts.
//
// Aufnahme: der rote Knopf nimmt mit dem Mikrofon auf, waehrend geuebt wird
// (useAufnahme). Mit eingebettetem Video startet es mit und ist dabei stumm -
// bei offenem Mikrofon spielt iOS den Ton der Seite nur knisternd oder leise
// ab, und er landete sonst in der Aufnahme. Eine laufende oder noch nicht
// geteilte Aufnahme zaehlt wie 30 s Uhr: Schliessen fuehrt zu "Wie lief's?",
// dort laesst sie sich teilen.
function Ueben({ ctx, uebung, onChange }: { ctx: PianoCtx; uebung: Uebung | null; onChange: (u: Uebung | null) => void }) {
  const piece = uebung ? ctx.byId[uebung.pieceId] : undefined
  // Ab 30 s gibt es etwas zu verlieren - meldet der Inhalt, der die Uhr kennt.
  const [fragen, setFragen] = useState(false)
  const fertigRef = useRef<(() => void) | null>(null)
  return (
    <IonModal
      isOpen={!!uebung && !!piece}
      className="p-full-modal"
      aria-label="Üben"
      breakpoints={[0, 1]}
      initialBreakpoint={1}
      handle={false}
      canDismiss={
        fragen
          ? async (_data, role) => {
              if (role !== 'gesture' && role !== 'backdrop') return true
              fertigRef.current?.()
              return false
            }
          : true
      }
      onDidDismiss={(e) => {
        setFragen(false)
        if (e.detail.role === 'gesture' || e.detail.role === 'backdrop') onChange(null)
      }}
    >
      <span className="p-full-griff" aria-hidden="true" />
      {uebung && piece ? (
        <UebenInhalt
          key={`${uebung.pieceId}:${uebung.startedAt}`}
          ctx={ctx}
          u={uebung}
          piece={piece}
          onChange={onChange}
          onFragen={setFragen}
          fertigRef={fertigRef}
        />
      ) : null}
    </IonModal>
  )
}

function UebenInhalt({
  ctx,
  u,
  piece,
  onChange,
  onFragen,
  fertigRef,
}: {
  ctx: PianoCtx
  u: Uebung
  piece: Piece
  onChange: (u: Uebung | null) => void
  onFragen: (fragen: boolean) => void
  fertigRef: MutableRefObject<(() => void) | null>
}) {
  const { settings, sessions, today, byId } = ctx
  const [, setTick] = useState(0)
  const [sheet, setSheet] = useState(false)
  const running = u.pausedAt === null

  useEffect(() => {
    if (!running) return
    const id = window.setInterval(() => setTick((t) => t + 1), 500)
    const wach = () => setTick((t) => t + 1)
    document.addEventListener('visibilitychange', wach)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', wach)
    }
  }, [running])

  const seconds = Math.max(0, Math.floor(((u.pausedAt ?? Date.now()) - u.startedAt - u.pausedMs) / 1000))

  const pause = () => onChange({ ...u, pausedAt: Date.now() })
  const resume = () => onChange({ ...u, pausedMs: u.pausedMs + (Date.now() - (u.pausedAt ?? Date.now())), pausedAt: null })

  const embed = settings.videoMode === 'app' ? embedUrl(piece.youtubeUrl, window.location.origin) : null
  const iframe = useRef<HTMLIFrameElement | null>(null)
  // Stand des Tons vor der Aufnahme, um ihn danach wiederherzustellen
  const warStumm = useRef<boolean | null>(null)
  const aufnahme = useAufnahme({
    titel: piece.title,
    onStart: () => {
      // Wer aufnimmt, uebt: eine pausierte Uhr laeuft weiter.
      if (!running) resume()
      const p = yt.current
      if (!p) return
      try {
        if (settings.recMuteVideo) {
          warStumm.current = p.isMuted()
          p.mute()
        }
        if (settings.recStartVideo && p.getPlayerState() !== YT_LAEUFT) p.playVideo()
      } catch {
        /* Video laesst sich nicht steuern - die Aufnahme laeuft trotzdem */
      }
    },
    onEnde: () => {
      const vorher = warStumm.current
      warStumm.current = null
      try {
        if (vorher === false) yt.current?.unMute()
      } catch {
        /* egal */
      }
    },
  })
  const steuern = !!embed && (settings.recStartVideo || settings.recMuteVideo || settings.recStopAtEnd)
  const yt = useYoutube(iframe, steuern, () => {
    if (settings.recStopAtEnd) aufnahme.stop()
  })

  const finish = () => {
    if (running) pause()
    aufnahme.stop()
    setSheet(true)
  }
  // Schliessen: unter 30 s (und ohne Aufnahme) gibt es nichts zu retten, sonst erst fragen.
  const close = () => (seconds < MIN_SESSION_SECONDS && !aufnahme.offen ? onChange(null) : finish())

  // Fuers Wegziehen (siehe Ueben): ab 30 s schwer, dann kommt "Wie lief's?".
  const lang = seconds >= MIN_SESSION_SECONDS || aufnahme.offen
  useEffect(() => onFragen(lang), [lang, onFragen])
  useEffect(() => {
    fertigRef.current = finish
  })

  const before = (sessions[piece.id] ?? [])
    .filter((s) => dayOf(s.timestamp, settings.dayStart) === today)
    .reduce((sum, s) => sum + s.duration, 0)
  const queue = u.queue.filter((id) => byId[id])
  const nimmtAuf = aufnahme.phase !== 'bereit'
  const mikroFremd = aufnahme.mikro && !/iphone|ipad/i.test(aufnahme.mikro) ? aufnahme.mikro : null

  const save = (progress: Progress) => {
    const stored = recordSession(piece.id, seconds)
    if (JSON.stringify(progress) !== JSON.stringify(piece.progress)) updatePiece(piece.id, { progress })
    ctx.refresh()
    ctx.notify(stored ? `Gespeichert · ${formatMinutes(seconds)}` : 'Unter 30 Sekunden – die Zeit zählt nicht')
    const [nextId, ...rest] = queue
    onChange(nextId ? { pieceId: nextId, queue: rest, startedAt: Date.now(), pausedMs: 0, pausedAt: null } : null)
  }

  return (
    <div className="p-ueben ion-content-scroll-host">
      <header className="p-ueben-bar">
        <button type="button" className="p-ib" aria-label="Schließen" onClick={close}>
          <IconClose />
        </button>
        <span className="p-strong p-ell p-center">{piece.title}</span>
        {piece.youtubeUrl ? (
          <a className="p-link end" href={piece.youtubeUrl} target="_blank" rel="noreferrer">
            YouTube
            <IconExternal />
          </a>
        ) : (
          <span />
        )}
      </header>

      {embed ? (
        <div className="p-video">
          <iframe
            ref={iframe}
            src={embed}
            title={`Video: ${piece.title}`}
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
          />
        </div>
      ) : piece.youtubeUrl ? (
        <a className="p-video" href={piece.youtubeUrl} target="_blank" rel="noreferrer" aria-label="Video in YouTube öffnen">
          <Thumb piece={piece} className="video">
            <span className="p-play">
              <IconPlay />
            </span>
            <span className="p-video-hint">In YouTube öffnen</span>
          </Thumb>
        </a>
      ) : (
        <div className="p-video">
          <Thumb piece={piece} className="video">
            <span className="p-video-hint">Kein Video hinterlegt</span>
          </Thumb>
        </div>
      )}

      <main className="p-ueben-body">
        <section className="p-stack p-center" style={{ gap: 8, alignItems: 'center' }} aria-live="off">
          <span className="p-lbl">{running ? 'Läuft' : 'Pausiert'}</span>
          <span className={`p-clock${running ? '' : ' paused'}`}>{formatClock(seconds)}</span>
          <span className="p-s2">{before ? `Davor heute schon ${formatMinutes(before)}` : 'Erste Sitzung heute'}</span>
        </section>

        <div className="p-hstack" style={{ gap: 14, width: '100%' }}>
          <button
            type="button"
            className="p-btn round sec"
            aria-label={running ? 'Pause' : 'Weiter'}
            onClick={running ? pause : resume}
          >
            {running ? <IconPause /> : <IconPlay />}
          </button>
          <button type="button" className="p-btn tall" onClick={finish}>
            Fertig
          </button>
          <button
            type="button"
            className={`p-btn round rec${nimmtAuf ? ' on' : ''}`}
            aria-label={nimmtAuf ? 'Aufnahme stoppen' : 'Aufnehmen'}
            onClick={nimmtAuf ? aufnahme.stop : aufnahme.start}
          >
            {nimmtAuf ? <IconStop /> : <IconRec />}
          </button>
        </div>

        {nimmtAuf ? (
          <div className="p-rec">
            <div className="p-rec-row">
              <span className="p-rec-dot" aria-hidden="true" />
              <span className="p-strong p-num">{aufnahme.phase === 'startet' ? 'Mikrofon …' : formatClock(aufnahme.sekunden)}</span>
              <span className="p-rec-meter" aria-hidden="true">
                <i ref={aufnahme.pegel} />
              </span>
            </div>
            {mikroFremd ? <span className="p-s3">Nimmt über „{mikroFremd}“ auf</span> : null}
            {aufnahme.still ? (
              <span className="p-error">Vom Mikrofon kommt kein Ton. Stoppen und neu starten – hilft das nicht, Piano neu öffnen.</span>
            ) : null}
          </div>
        ) : null}
        {aufnahme.meldung ? <p className="p-s2 p-center">{aufnahme.meldung}</p> : null}
        {aufnahme.aufnahmen.length ? (
          <AufnahmeListe liste={aufnahme.aufnahmen} onTeilen={aufnahme.teilen} className="p-card p-pad" />
        ) : null}

        <section className="p-card p-pad p-stack" style={{ gap: 4, width: '100%' }}>
          <span className="p-lbl">Ziel dieser Sitzung</span>
          <span className="p-strong">{nextStepLong(piece.progress)}</span>
          {queue.length ? (
            <span className="p-s3">
              Danach: {byId[queue[0]].title}
              {queue.length > 1 ? ` und ${queue.length - 1} weitere` : ''}
            </span>
          ) : null}
        </section>
      </main>

      {sheet ? (
        <Abschluss
          piece={piece}
          seconds={seconds}
          aufnahmen={aufnahme.aufnahmen}
          onTeilen={aufnahme.teilen}
          hasNext={queue.length > 0}
          onClose={() => setSheet(false)}
          onSave={save}
          onDiscard={() => onChange(null)}
        />
      ) : null}
    </div>
  )
}

// Aufnahmen dieser Sitzung zum Probehoeren und Teilen ("In Dateien sichern").
// Sie leben nur, solange Ueben fuer dieses Stueck offen ist.
function AufnahmeListe({
  liste,
  onTeilen,
  className = '',
}: {
  liste: Aufnahme[]
  onTeilen: (a: Aufnahme) => void
  className?: string
}) {
  return (
    <section className={`p-takes ${className}`}>
      {liste.map((a, i) => (
        <div key={a.id} className="p-take">
          <div className="p-between">
            <span className="p-stack" style={{ gap: 0 }}>
              <span className="p-strong">{liste.length > 1 ? `Aufnahme ${i + 1}` : 'Aufnahme'}</span>
              <span className="p-s2 p-num">
                {formatClock(a.sekunden)}
                {a.geteilt ? ' · geteilt' : ''}
              </span>
            </span>
            <button type="button" className="p-btn sm sec" onClick={() => onTeilen(a)}>
              <IconShare />
              Teilen …
            </button>
          </div>
          <audio controls preload="metadata" src={a.url} />
        </div>
      ))}
    </section>
  )
}

// "Wie lief's?" - erst ueben, dann den Lernweg weiterschalten. Die
// Schwierigkeit fragt es nicht ab: die ist eine Einschaetzung des Stuecks,
// nicht wie es heute lief. Wegwischen fuehrt zurueck zur pausierten Uhr;
// Speichern oder Verwerfen laufen erst, wenn das Blatt zu ist.
function Abschluss({
  piece,
  seconds,
  aufnahmen,
  onTeilen,
  hasNext,
  onClose,
  onSave,
  onDiscard,
}: {
  piece: Piece
  seconds: number
  aufnahmen: Aufnahme[]
  onTeilen: (a: Aufnahme) => void
  hasNext: boolean
  onClose: () => void
  onSave: (progress: Progress) => void
  onDiscard: () => void
}) {
  const [progress, setProgress] = useState(piece.progress)
  const after = useRef<(() => void) | null>(null)
  const phase = currentPhase(piece.progress)
  const short = seconds < MIN_SESSION_SECONDS

  return (
    <Sheet
      label="Wie lief es?"
      onClose={() => {
        const f = after.current
        after.current = null
        onClose()
        f?.()
      }}
    >
      {(zu) => (
        <div className="p-sheet-pad">
          <div className="p-stack" style={{ gap: 4 }}>
            <h2 className="p-h2">Wie lief’s?</h2>
            <p className="p-sub">
              <b className="p-num p-ink">{formatDurationLong(seconds)}</b> · {piece.title}
            </p>
            {short ? <p className="p-s3">Unter 30 Sekunden – die Zeit wird nicht gespeichert, der Lernstand schon.</p> : null}
          </div>

          <div className="p-stack" style={{ gap: 8 }}>
            <span className="p-lbl">{PHASE_LABEL[phase]}</span>
            <PhaseControls progress={progress} phase={phase} onChange={setProgress} />
            <span className="p-s3">{nextStepLong(progress)}</span>
          </div>

          {aufnahmen.length ? <AufnahmeListe liste={aufnahmen} onTeilen={onTeilen} /> : null}

          <div className="p-stack" style={{ gap: 6 }}>
            <button
              type="button"
              className="p-btn"
              onClick={() => {
                after.current = () => onSave(progress)
                zu()
              }}
            >
              {hasNext ? 'Speichern und weiter' : 'Speichern'}
            </button>
            <button
              type="button"
              className="p-btn ghost danger"
              onClick={() => {
                after.current = onDiscard
                zu()
              }}
            >
              Sitzung verwerfen
            </button>
          </div>
        </div>
      )}
    </Sheet>
  )
}

export default Ueben
