import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { IonReorder, IonReorderGroup, useIonAlert } from '@ionic/react'
import { IconCheck, IconGriff, IconMehr, IconPlus, IconRight, IconX } from '../icons'
import { kannWach } from '@lib/useWach'
import { tick, tonBereit } from '../geraet'
import {
  FELDER,
  abschliessen,
  besser,
  besterSatz,
  effektiv,
  einheiten,
  endeFuer,
  erledigt,
  formatBereich,
  formatDauer,
  formatSatz,
  formatSek,
  formatStoppuhr,
  formatStrecke,
  formatUhr,
  gleicherSatz,
  kurzSaetze,
  naechsterSatz,
  nurNoetige,
  offeneSaetze,
  platzhalter,
  rekordeIn,
  steigerung,
  vergleichMitLetztem,
  vollstaendig,
  vorgabe,
  type Steigerung,
  type Zahlen,
} from '../trainingCalc'
import {
  NOTIZ_TRAINING_MAX,
  PAUSE_MAX,
  PAUSE_MIN,
  SAETZE_MAX,
  getLaufend,
  leererSatz,
  loescheTraining,
  saetzeFuer,
  setzeEinstellungen,
  setzeLaufend,
  setzePausenKorrektur,
  setzeUebung,
  speichereTraining,
} from '../trainingStore'
import { NAME_MAX, sauber } from '../store'
import { Blatt, Schalter, Seite, Stepper, TextKnopf, Zurueck } from '../ui'
import { dateKey, formatZahl, relativTag, wieLange } from '../util'
import { Hinzufuegen } from './Hinzufuegen'
import { LiveZahlen, PauseAnzeige, PauseBlatt } from './Pause'
import { Tastenfeld, feldName, trenner, type Feld } from './Tastenfeld'
import { Zettel, useNotizAendern } from './Zettel'
import type { Einstellungen, Erfassung, FormCtx, Satz, StreckenEinheit, Training, TrainingsUebung, Uebung, VorlagenUebung } from '../types'

// Ein Training. Laufend liegt es ueber der Startseite des Tabs "Training"
// ("< Form" fuehrt dorthin) und jeder Tipp wird sofort gesichert. Als Entwurf aendert es ein beendetes
// oder macht ein nachgetragenes fertig - mit Name, Zeit und Notiz, erst
// "Sichern" schreibt. Fertige Uebungen bleiben offen.
//
// Grau steht in jedem Feld das letzte Mal aus derselben Vorlage, sonst das
// letzte Mal ueberhaupt (trainingCalc.ts, vorgabe) - samt Vorschlag fuers
// naechste Gewicht, wenn beim letzten Mal alles oben im Bereich lag
// (steigerung). Der Haken uebernimmt es. Ein Tipp auf die Satznummer macht
// einen Aufwaermsatz daraus oder entfernt den Satz. Im Blatt der Uebung
// laesst sich ein schwacher Tag "nicht als Vorgabe" markieren - beim
// naechsten Mal steht dann grau das Mal davor.
//
// Oben die Pause: jetzt minus Uhrzeit des letzten Hakens - nichts zaehlt im
// Hintergrund, darum stimmt sie auch, wenn die App zwischendurch zu war
// (Pause.tsx). Darunter Dauer, Volumen und Saetze. Der naechste offene Satz
// ist markiert; ein Haken tickt (Haptik), springt kurz auf, holt den
// naechsten Satz ins Bild und meldet einen neuen Rekord.

const NEIN = { kg: false, wdh: false, sek: false, m: false }

const zeige = (f: Feld, v: number, einheit: StreckenEinheit) =>
  f === 'kg' ? formatZahl(v) : f === 'sek' ? formatSek(v) : f === 'm' ? formatStrecke(v, einheit) : String(v)

/** Aufwaermsaetze zuerst, sonst bleibt die Reihenfolge. */
const sortiert = (saetze: Satz[]) => [...saetze.filter((s) => s.aufwaermen), ...saetze.filter((s) => !s.aufwaermen)]

/** Nummer eines Arbeitssatzes (Aufwaermsaetze zaehlen nicht mit). */
const nummer = (saetze: Satz[], si: number) => saetze.slice(0, si + 1).filter((s) => !s.aufwaermen).length

function TrainingSeite({ ctx, entwurf, neu }: { ctx: FormCtx; entwurf?: Training; neu?: boolean }) {
  const { laufend, trainings, uebungById, vorlagen, heute, refresh, melde, push, replace, back, toRoot, einstellungen: einst } = ctx
  const istLaufend = !entwurf
  const [lokal, setLokal] = useState<Training | null>(entwurf ?? null)
  const t = istLaufend ? laufend : lokal

  const [eingabe, setEingabe] = useState<{ ui: number; si: number; feld: Feld } | null>(null)
  const [blatt, setBlatt] = useState<number | null>(null)
  const [satzBlatt, setSatzBlatt] = useState<{ ui: number; si: number } | null>(null)
  const [menue, setMenue] = useState(false)
  const [pauseOffen, setPauseOffen] = useState(false)
  // Der gerade abgehakte Satz ('ui:si') - springt kurz auf, und ist er ein
  // Rekord, kommt die Meldung.
  const [frisch, setFrisch] = useState<string | null>(null)
  // Ein leeres Training beginnt mit der Auswahl der Uebungen.
  const [hinzu, setHinzu] = useState<{ tauschen?: number } | null>(() =>
    istLaufend && laufend && !laufend.uebungen.length ? {} : null,
  )
  const [ordnen, setOrdnen] = useState(false)
  // Was nach dem Schliessen eines Blatts kommt - zwei Blaetter gleichzeitig
  // vertraegt Ionic schlecht.
  const danach = useRef<(() => void) | null>(null)
  const nachDemBlatt = () => {
    const f = danach.current
    danach.current = null
    f?.()
  }
  const [frage] = useIonAlert()
  const notizAendern = useNotizAendern(refresh)
  const seiteRef = useRef<HTMLDivElement>(null)

  const vorlage = t?.vorlage ? vorlagen.find((v) => v.id === t.vorlage) : undefined
  const vorgaben = useMemo(
    () => (t ? t.uebungen.map((tu) => vorgabe(trainings, tu.uebung, t.vorlage, t.start, t.id)) : []),
    [t, trainings],
  )
  const plusse = useMemo<(Steigerung | null)[]>(
    () =>
      t
        ? t.uebungen.map((tu, ui) => {
            const u = uebungById[tu.uebung]
            const vu = vorlage?.uebungen.find((v) => v.uebung === tu.uebung)
            return u ? steigerung(vorgaben[ui]?.saetze ?? null, vu, u.erfassung, u.schritt) : null
          })
        : [],
    [t, vorgaben, vorlage, uebungById],
  )
  const rekorde = useMemo(() => {
    const r = new Set<string>()
    if (t) for (const x of rekordeIn(t, trainings, uebungById)) r.add(`${x.ui}:${x.si}`)
    return r
  }, [t, trainings, uebungById])
  const dran = istLaufend && t ? naechsterSatz(t) : null

  // Nach einem Haken: ist der Satz ein neuer Rekord, eine Meldung und ein
  // doppelter Tick. Dann den naechsten Satz ins Bild holen, falls er unter dem
  // Rand liegt - nach oben wird nie gesprungen.
  const warRekord = useRef(rekorde)
  useEffect(() => {
    const vorher = warRekord.current
    warRekord.current = rekorde
    if (!frisch || !t) return
    if (rekorde.has(frisch) && !vorher.has(frisch)) {
      const [ui, si] = frisch.split(':').map(Number)
      const tu = t.uebungen[ui]
      const u = tu ? uebungById[tu.uebung] : undefined
      const s = tu?.saetze[si]
      if (u && s) {
        tick(true)
        melde(`Neuer Rekord · ${u.name} ${formatSatz(s, u.erfassung, u.einheit)}`, 'rekord')
      }
    }
    const body = seiteRef.current?.querySelector<HTMLElement>('.f-body')
    const ziel = body?.querySelector<HTMLElement>('.f-satz.dran')
    if (body && ziel) {
      const unten = ziel.getBoundingClientRect().bottom - body.getBoundingClientRect().bottom + 72
      if (unten > 0) body.scrollBy({ top: unten, behavior: 'smooth' })
    }
    const id = window.setTimeout(() => setFrisch(null), 700)
    return () => window.clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frisch, rekorde])

  // Gerade beendet oder verworfen - die Seite gleitet noch hinaus.
  if (!t) return <Seite links={istLaufend ? <Zurueck label="Form" onClick={back} /> : null}>{null}</Seite>

  const erfVon = (tu: TrainingsUebung): Erfassung => uebungById[tu.uebung]?.erfassung ?? 'gewicht'

  // Laufend frisch aus dem Speicher - zwei schnelle Tipps vor dem naechsten
  // Zeichnen sollen sich nicht gegenseitig ueberschreiben.
  const aendere = (fn: (x: Training) => Training) => {
    if (istLaufend) {
      const aktuell = getLaufend()
      if (!aktuell) return
      setzeLaufend(fn(aktuell))
      refresh()
    } else setLokal((x) => (x ? fn(x) : x))
  }

  const aendereUebung = (ui: number, fn: (tu: TrainingsUebung) => TrainingsUebung) =>
    aendere((x) => ({ ...x, uebungen: x.uebungen.map((tu, i) => (i === ui ? fn(tu) : tu)) }))

  const setzeSatz = (ui: number, si: number, fn: (s: Satz) => Satz) =>
    aendereUebung(ui, (tu) => ({ ...tu, saetze: tu.saetze.map((s, j) => (j === si ? fn(s) : s)) }))

  const hakenZeit = () => (istLaufend ? Date.now() : (t.ende ?? Date.now()))

  const haken = (ui: number, si: number) => {
    tonBereit()
    const tu = t.uebungen[ui]
    const s = tu.saetze[si]
    const erf = erfVon(tu)
    if (erledigt(s)) {
      setzeSatz(ui, si, (x) => ({ ...x, fertig: null }))
      return
    }
    const z = effektiv(vorgaben[ui]?.saetze ?? null, tu.saetze, si, plusse[ui])
    if (!z || !vollstaendig(z, erf)) {
      const feld = FELDER[erf].find((f) => z?.[f] == null) ?? FELDER[erf][0]
      setEingabe({ ui, si, feld })
      return
    }
    abgehakt(ui, si, z, erf)
  }

  const abgehakt = (ui: number, si: number, z: Zahlen, erf: Erfassung) => {
    tick()
    setzeSatz(ui, si, (x) => ({ ...nurNoetige(z, erf), fertig: hakenZeit(), aufwaermen: x.aufwaermen }))
    setFrisch(`${ui}:${si}`)
  }

  const plusSatz = (ui: number, aufwaermen = false) =>
    aendereUebung(ui, (tu) =>
      tu.saetze.length >= SAETZE_MAX ? tu : { ...tu, saetze: sortiert([...tu.saetze, leererSatz(aufwaermen)]) },
    )

  const entferneSatz = (ui: number, si: number) =>
    aendereUebung(ui, (tu) => ({ ...tu, saetze: tu.saetze.filter((_, j) => j !== si) }))

  // Nur gespeichert, wenn an.
  const vorgabeUmschalten = (ui: number) =>
    aendereUebung(ui, ({ keineVorgabe, ...tu }) => (keineVorgabe ? tu : { ...tu, keineVorgabe: true }))

  const aufwaermenUmschalten = (ui: number, si: number) =>
    aendereUebung(ui, (tu) => ({
      ...tu,
      saetze: sortiert(tu.saetze.map((s, j) => (j === si ? { ...s, aufwaermen: !s.aufwaermen } : s))),
    }))

  // Neue Uebung: so viele Saetze wie beim letzten Mal (Aufwaermen getrennt), sonst drei.
  const saetzeNeu = (uebung: string) => {
    const ref = vorgabe(trainings, uebung, t.vorlage, t.start, t.id)?.saetze
    if (!ref) return saetzeFuer({ saetze: 3, aufwaermen: 0 })
    const auf = ref.filter((s) => s.aufwaermen).length
    return saetzeFuer({ saetze: Math.max(1, ref.length - auf), aufwaermen: auf })
  }

  const fuegeHinzu = (ids: string[]) =>
    aendere((x) => ({ ...x, uebungen: [...x.uebungen, ...ids.map((id) => ({ uebung: id, saetze: saetzeNeu(id) }))] }))

  const tausche = (ui: number, id: string) =>
    aendereUebung(ui, (tu) => ({ uebung: id, saetze: tu.saetze.map((s) => leererSatz(s.aufwaermen)) }))

  const nimmRaus = (ui: number) => {
    const weg = () => aendere((x) => ({ ...x, uebungen: x.uebungen.filter((_, i) => i !== ui) }))
    const n = t.uebungen[ui]?.saetze.filter(erledigt).length ?? 0
    if (!n) return weg()
    frage({
      header: `${uebungById[t.uebungen[ui].uebung]?.name ?? 'Übung'} herausnehmen?`,
      message: `${n === 1 ? 'Ein abgehakter Satz geht' : `${n} abgehakte Sätze gehen`} mit.`,
      cssClass: 'f-alert',
      buttons: [
        { text: 'Abbrechen', role: 'cancel' },
        { text: 'Herausnehmen', role: 'destructive', handler: weg },
      ],
    })
  }

  const schalte = (k: 'ton' | 'wach') => {
    const neuE: Einstellungen = { ...einst, [k]: !einst[k] }
    setzeEinstellungen(neuE)
    refresh()
    if (k === 'ton' && neuE.ton) tonBereit()
  }

  const notizFragen = () =>
    frage({
      header: 'Notiz',
      cssClass: 'f-alert',
      inputs: [{ name: 'notiz', type: 'textarea', value: t.notiz, placeholder: 'Schulter zwickt, Studio voll …', attributes: { maxlength: NOTIZ_TRAINING_MAX } }],
      buttons: [
        { text: 'Abbrechen', role: 'cancel' },
        { text: 'Sichern', handler: (d: { notiz?: string }) => aendere((x) => ({ ...x, notiz: (d.notiz ?? '').trim() })) },
      ],
    })

  // ---------- Beenden, Sichern, Verwerfen ----------

  const verwerfen = () => {
    setzeLaufend(null)
    refresh()
    back()
    melde('Training verworfen')
  }

  const abschluss = (offene: 'verwerfen' | 'abhaken') => {
    const roh = istLaufend ? getLaufend() : t
    if (!roh) return
    const aktuell = { ...roh, name: sauber(roh.name, NAME_MAX) || 'Training', notiz: roh.notiz.trim() }
    const ende = istLaufend ? endeFuer(aktuell, Date.now()) : (aktuell.ende ?? Date.now())
    const fertig = abschliessen(aktuell, ende, offene, uebungById, trainings, vorlage)
    if (!fertig.uebungen.length) {
      melde('Kein Satz abgehakt')
      return
    }
    speichereTraining(fertig)
    if (istLaufend) {
      setzeLaufend(null)
      refresh()
      // Statt des Trainings - zurueck geht es dann zur Startseite.
      replace({ name: 'fertig', id: fertig.id })
    } else {
      refresh()
      back()
      melde(neu ? 'Training nachgetragen' : 'Gespeichert')
    }
  }

  const fertigMachen = () => {
    const abgehakt = t.uebungen.reduce((n, tu) => n + tu.saetze.filter(erledigt).length, 0)
    const offen = offeneSaetze(t)
    if (istLaufend && !abgehakt) {
      frage({
        header: 'Noch kein Satz abgehakt',
        message: 'Training verwerfen?',
        cssClass: 'f-alert',
        buttons: [
          { text: 'Weiter trainieren', role: 'cancel' },
          { text: 'Verwerfen', role: 'destructive', handler: verwerfen },
        ],
      })
      return
    }
    if (offen) {
      frage({
        header: `${offen} ${offen === 1 ? 'Satz' : 'Sätze'} ohne Haken`,
        message: 'Abhaken nimmt, was grau dasteht.',
        cssClass: 'f-alert',
        buttons: [
          { text: 'Verwerfen', handler: () => abschluss('verwerfen') },
          { text: 'Abhaken', handler: () => abschluss('abhaken') },
          { text: istLaufend ? 'Weiter trainieren' : 'Abbrechen', role: 'cancel' },
        ],
      })
      return
    }
    abschluss('verwerfen')
  }

  const loeschen = () =>
    frage({
      header: 'Training löschen?',
      message: 'Das lässt sich nicht rückgängig machen.',
      cssClass: 'f-alert',
      buttons: [
        { text: 'Abbrechen', role: 'cancel' },
        {
          text: 'Löschen',
          role: 'destructive',
          handler: () => {
            loescheTraining(t.id)
            refresh()
            toRoot()
            melde('Training gelöscht')
          },
        },
      ],
    })

  // Beginn als 'HH:MM' auf denselben Tag setzen - nicht in die Zukunft. Beim
  // Entwurf wandert das Ende mit (die Dauer bleibt).
  const setzeBeginn = (wert: string) => {
    const [h, m] = wert.split(':').map(Number)
    if (!Number.isFinite(h) || !Number.isFinite(m)) return
    const d = new Date(t.start)
    d.setHours(h, m, 0, 0)
    const start = d.getTime()
    if (start > Date.now()) return melde('Der Beginn liegt in der Zukunft')
    aendere((x) => ({ ...x, start, ende: x.ende === null ? null : start + (x.ende - x.start) }))
  }

  // ---------- Seite ----------

  // Stabile Schluessel, auch wenn eine Uebung zweimal drin ist.
  const gezaehlt: Record<string, number> = {}
  const schluessel = t.uebungen.map((tu) => {
    gezaehlt[tu.uebung] = (gezaehlt[tu.uebung] ?? 0) + 1
    return `${tu.uebung}:${gezaehlt[tu.uebung]}`
  })

  const [fUi, fSi] = frisch ? frisch.split(':').map(Number) : [-1, -1]

  const tag = dateKey(new Date(t.start))
  const dauerMin = t.ende !== null ? Math.round((t.ende - t.start) / 60000) : 0

  return (
    <>
      <Seite
        links={istLaufend ? <Zurueck label="Form" onClick={back} /> : <TextKnopf onClick={back}>Abbrechen</TextKnopf>}
        titel={
          istLaufend ? (
            <PauseAnzeige t={t} uebungById={uebungById} korrektur={ctx.pausenKorrektur} onClick={() => setPauseOffen(true)} />
          ) : neu ? (
            'Nachtragen'
          ) : (
            'Bearbeiten'
          )
        }
        rechts={
          <>
            {istLaufend ? (
              <button type="button" className="f-rund" onClick={() => setMenue(true)} aria-label="Menü">
                <IconMehr />
              </button>
            ) : null}
            <TextKnopf stark onClick={fertigMachen}>
              {istLaufend ? 'Beenden' : 'Sichern'}
            </TextKnopf>
          </>
        }
        unterKopf={istLaufend ? <LiveZahlen t={t} uebungById={uebungById} /> : null}
        seiteRef={seiteRef}
      >
        {!istLaufend ? (
          <div className="f-felder">
            <label className="f-feld">
              <span className="f-label">Name</span>
              <input
                type="text"
                value={t.name}
                maxLength={NAME_MAX}
                autoComplete="off"
                onChange={(e) => {
                  const name = e.target.value
                  setLokal((x) => (x ? { ...x, name } : x))
                }}
              />
            </label>
            <div className="f-zwei-felder">
              <label className="f-feld">
                <span className="f-label">Beginn · {relativTag(tag, heute)}</span>
                <input type="time" value={formatUhr(t.start).padStart(5, '0')} onChange={(e) => setzeBeginn(e.target.value)} />
              </label>
              <label className="f-feld">
                <span className="f-label">Dauer (min)</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={dauerMin ? String(dauerMin) : ''}
                  autoComplete="off"
                  onChange={(e) => {
                    const min = Math.min(600, Math.max(0, Math.round(Number(e.target.value.replace(/\D/g, '')) || 0)))
                    setLokal((x) => (x ? { ...x, ende: x.start + min * 60000 } : x))
                  }}
                />
              </label>
            </div>
          </div>
        ) : null}

        {t.uebungen.map((tu, ui) => {
          const u = uebungById[tu.uebung]
          if (!u) return null
          const ref = vorgaben[ui]?.saetze ?? null
          return (
            <UebungBlock
              key={schluessel[ui]}
              tu={tu}
              ui={ui}
              u={u}
              ref_={ref}
              plus={plusse[ui]}
              vu={vorlage?.uebungen.find((v) => v.uebung === tu.uebung)}
              rekorde={rekorde}
              prozent={vergleichMitLetztem(tu.saetze, ref, u.erfassung)}
              dranSi={dran && dran.ui === ui ? dran.si : null}
              frischSi={fUi === ui ? fSi : null}
              aktiv={eingabe && eingabe.ui === ui ? eingabe : null}
              onFeld={(si, feld) => setEingabe({ ui, si, feld })}
              onHaken={(si) => haken(ui, si)}
              onNummer={(si) => setSatzBlatt({ ui, si })}
              onPlus={() => plusSatz(ui)}
              onMehr={() => setBlatt(ui)}
              onNotiz={() => notizAendern(u)}
            />
          )
        })}

        {!t.uebungen.length ? <p className="f-leer-t f-leer-klein">Noch keine Übung.</p> : null}

        <button type="button" className="f-leerbtn" onClick={() => setHinzu({})}>
          <IconPlus />
          Übung
        </button>

        {!istLaufend ? (
          <label className="f-feld">
            <span className="f-label">Notiz</span>
            <textarea
              value={t.notiz}
              maxLength={NOTIZ_TRAINING_MAX}
              rows={2}
              onChange={(e) => {
                const notiz = e.target.value
                setLokal((x) => (x ? { ...x, notiz } : x))
              }}
            />
          </label>
        ) : t.notiz ? (
          <button type="button" className="f-notiz-training" onClick={notizFragen}>
            {t.notiz}
          </button>
        ) : null}

        {entwurf && !neu ? (
          <button type="button" className="f-loeschen" onClick={loeschen}>
            Training löschen
          </button>
        ) : null}
      </Seite>

      {eingabe
        ? (() => {
            const { ui, si } = eingabe
            const tu = t.uebungen[ui]
            const s = tu?.saetze[si]
            const u = tu ? uebungById[tu.uebung] : undefined
            if (!s || !u) return null
            const ref = vorgaben[ui]
            const refSatz = gleicherSatz(ref?.saetze ?? null, tu.saetze, si)
            return (
              <Tastenfeld
                key={`${ui}:${si}`}
                titel={u.name}
                untertitel={s.aufwaermen ? 'Aufwärmsatz' : `Satz ${nummer(tu.saetze, si)}`}
                erf={u.erfassung}
                einheit={u.einheit}
                schritt={u.schritt}
                stange={u.stange}
                start={eingabe.feld}
                werte={s}
                platzhalter={platzhalter(ref?.saetze ?? null, tu.saetze, si, plusse[ui])}
                info={
                  ref && refSatz
                    ? `${
                        ref.ausgelassen
                          ? `Vorgabe von ${ref.training.name} (${wieLange(dateKey(new Date(ref.training.start)), heute)})`
                          : `Zuletzt bei ${ref.training.name}`
                      }: ${formatSatz(refSatz, u.erfassung, u.einheit)}`
                    : null
                }
                erledigt={erledigt(s)}
                melde={melde}
                onFeld={(feld) => setEingabe((e) => (e ? { ...e, feld } : e))}
                onAendern={(z) => setzeSatz(ui, si, (x) => ({ ...x, ...z }))}
                onAbhaken={(z) => {
                  tonBereit()
                  abgehakt(ui, si, z, u.erfassung)
                }}
                onClose={() => setEingabe(null)}
              />
            )
          })()
        : null}

      {satzBlatt && t.uebungen[satzBlatt.ui]?.saetze[satzBlatt.si]
        ? (() => {
            const { ui, si } = satzBlatt
            const tu = t.uebungen[ui]
            const s = tu.saetze[si]
            const name = uebungById[tu.uebung]?.name ?? 'Übung'
            return (
              <Blatt label={`${name}, Satz`} onClose={() => setSatzBlatt(null)}>
                {(schliessen) => (
                  <>
                    <div className="f-sheet-kopf">
                      <div>
                        <b>{name}</b>
                        <small>{s.aufwaermen ? 'Aufwärmsatz' : `Satz ${nummer(tu.saetze, si)}`}</small>
                      </div>
                      <button type="button" className="f-rund klein" onClick={schliessen} aria-label="Schließen">
                        <IconX />
                      </button>
                    </div>
                    <div className="f-gruppe">
                      <button
                        type="button"
                        className="f-zeile"
                        aria-pressed={s.aufwaermen}
                        onClick={() => {
                          aufwaermenUmschalten(ui, si)
                          schliessen()
                        }}
                      >
                        <span>Aufwärmsatz</span>
                        <Schalter an={s.aufwaermen} />
                      </button>
                    </div>
                    <div className="f-gruppe">
                      <button
                        type="button"
                        className="f-zeile gefahr"
                        onClick={() => {
                          entferneSatz(ui, si)
                          schliessen()
                        }}
                      >
                        <span>Satz entfernen</span>
                      </button>
                    </div>
                  </>
                )}
              </Blatt>
            )
          })()
        : null}

      {blatt !== null && t.uebungen[blatt] && uebungById[t.uebungen[blatt].uebung]
        ? (() => {
            const ui = blatt
            const u = uebungById[t.uebungen[ui].uebung]
            const keineVorgabe = t.uebungen[ui].keineVorgabe === true
            const pause = (s: number) => {
              setzeUebung(u.id, { pause: s })
              refresh()
            }
            return (
              <Blatt
                label={u.name}
                onClose={() => {
                  setBlatt(null)
                  nachDemBlatt()
                }}
              >
                {(schliessen) => {
                  const dann = (f: () => void) => () => {
                    danach.current = f
                    schliessen()
                  }
                  return (
                    <>
                      <div className="f-sheet-kopf">
                        <div>
                          <b>{u.name}</b>
                        </div>
                        <button type="button" className="f-rund klein" onClick={schliessen} aria-label="Schließen">
                          <IconX />
                        </button>
                      </div>
                      <LetzteMale trainings={trainings} u={u} ohne={t.id} heute={heute} />
                      <div className="f-gruppe">
                        <div className="f-zeile">
                          <span>Pause</span>
                          <Stepper
                            label="Pause"
                            text={formatStoppuhr(u.pause)}
                            onMinus={() => pause(u.pause - 15)}
                            onPlus={() => pause(u.pause + 15)}
                            minusAus={u.pause <= PAUSE_MIN}
                            plusAus={u.pause >= PAUSE_MAX}
                          />
                        </div>
                        <button type="button" className="f-zeile" onClick={dann(() => notizAendern(u))}>
                          <span className="f-zeile-text">
                            Notiz
                            <small className={u.notiz ? 'f-zeile-notiz' : ''}>
                              {u.notiz || 'Steht dann immer bei der Übung – etwa, wie das Gerät eingestellt wird.'}
                            </small>
                          </span>
                          <span className="f-zeile-r">
                            <IconRight />
                          </span>
                        </button>
                      </div>
                      <div className="f-gruppe">
                        <button type="button" className="f-zeile" aria-pressed={keineVorgabe} onClick={() => vorgabeUmschalten(ui)}>
                          <span className="f-zeile-text">
                            Nicht als Vorgabe
                            <small>Beim nächsten Mal steht grau das Mal davor – etwa nach einem schwachen Tag.</small>
                          </span>
                          <Schalter an={keineVorgabe} />
                        </button>
                      </div>
                      <div className="f-gruppe">
                        <button
                          type="button"
                          className="f-zeile"
                          onClick={() => {
                            plusSatz(ui, true)
                            schliessen()
                          }}
                        >
                          <span>Aufwärmsatz hinzufügen</span>
                        </button>
                        {istLaufend ? (
                          <button type="button" className="f-zeile" onClick={dann(() => push({ name: 'uebung', id: u.id }))}>
                            <span>Verlauf ansehen</span>
                            <span className="f-zeile-r">
                              <IconRight />
                            </span>
                          </button>
                        ) : null}
                        {istLaufend ? (
                          <button type="button" className="f-zeile" onClick={dann(() => push({ name: 'uebungForm', id: u.id }))}>
                            <span>Übung bearbeiten</span>
                            <span className="f-zeile-r">
                              <IconRight />
                            </span>
                          </button>
                        ) : null}
                        <button type="button" className="f-zeile" onClick={dann(() => setHinzu({ tauschen: ui }))}>
                          <span>Übung tauschen</span>
                          <span className="f-zeile-r">
                            <IconRight />
                          </span>
                        </button>
                        {t.uebungen.length > 1 ? (
                          <button type="button" className="f-zeile" onClick={dann(() => setOrdnen(true))}>
                            <span>Verschieben</span>
                          </button>
                        ) : null}
                      </div>
                      <div className="f-gruppe">
                        <button type="button" className="f-zeile gefahr" onClick={dann(() => nimmRaus(ui))}>
                          <span>Aus dem Training nehmen</span>
                        </button>
                      </div>
                    </>
                  )
                }}
              </Blatt>
            )
          })()
        : null}

      {menue ? (
        <Blatt
          label="Menü"
          onClose={() => {
            setMenue(false)
            nachDemBlatt()
          }}
        >
          {(schliessen) => (
            <>
              <div className="f-gruppe">
                <label className="f-zeile">
                  <span>Beginn</span>
                  <span className="f-zeile-r">
                    {formatDauer(Date.now() - t.start)}
                    <input
                      type="time"
                      className="f-zeit"
                      value={formatUhr(t.start).padStart(5, '0')}
                      onChange={(e) => setzeBeginn(e.target.value)}
                    />
                  </span>
                </label>
                <button
                  type="button"
                  className="f-zeile"
                  onClick={() => {
                    danach.current = notizFragen
                    schliessen()
                  }}
                >
                  <span>Notiz</span>
                  <span className="f-zeile-r f-zeile-kurz">
                    {t.notiz || 'keine'}
                    <IconRight />
                  </span>
                </button>
              </div>
              <div className="f-gruppe">
                <button type="button" className="f-zeile" aria-pressed={einst.ton} onClick={() => schalte('ton')}>
                  <span>Ton am Pausenende</span>
                  <Schalter an={einst.ton} />
                </button>
                {kannWach ? (
                  <button type="button" className="f-zeile" aria-pressed={einst.wach} onClick={() => schalte('wach')}>
                    <span>Bildschirm bleibt an</span>
                    <Schalter an={einst.wach} />
                  </button>
                ) : null}
              </div>
              <div className="f-gruppe">
                <button
                  type="button"
                  className="f-zeile gefahr"
                  onClick={() => {
                    danach.current = () =>
                      frage({
                        header: 'Training verwerfen?',
                        message: 'Alle Sätze dieses Trainings gehen verloren.',
                        cssClass: 'f-alert',
                        buttons: [
                          { text: 'Abbrechen', role: 'cancel' },
                          { text: 'Verwerfen', role: 'destructive', handler: verwerfen },
                        ],
                      })
                    schliessen()
                  }}
                >
                  <span>Training verwerfen</span>
                </button>
              </div>
            </>
          )}
        </Blatt>
      ) : null}

      {pauseOffen && istLaufend ? (
        <PauseBlatt
          t={t}
          uebungById={uebungById}
          korrektur={ctx.pausenKorrektur}
          onKorrektur={(k) => {
            setzePausenKorrektur(k)
            refresh()
          }}
          onClose={() => setPauseOffen(false)}
        />
      ) : null}

      {ordnen ? (
        <Blatt label="Reihenfolge" onClose={() => setOrdnen(false)}>
          {(schliessen) => (
            <>
              <div className="f-sheet-kopf">
                <div>
                  <b>Reihenfolge</b>
                </div>
                <TextKnopf stark onClick={schliessen}>
                  Fertig
                </TextKnopf>
              </div>
              <IonReorderGroup
                className="f-gruppe f-ordnen"
                disabled={false}
                onIonReorderEnd={(e) => {
                  const liste = e.detail.complete(t.uebungen) as TrainingsUebung[]
                  aendere((x) => ({ ...x, uebungen: liste }))
                }}
              >
                {t.uebungen.map((tu, ui) => (
                  <div key={schluessel[ui]} className="f-zeile">
                    <span>{uebungById[tu.uebung]?.name ?? 'Übung'}</span>
                    <IonReorder>
                      <span className="f-griff" aria-label="Verschieben">
                        <IconGriff />
                      </span>
                    </IonReorder>
                  </div>
                ))}
              </IonReorderGroup>
            </>
          )}
        </Blatt>
      ) : null}

      {hinzu ? (
        <Hinzufuegen
          ctx={ctx}
          mehrfach={hinzu.tauschen === undefined}
          ohne={t.uebungen.map((tu) => tu.uebung)}
          onWahl={(ids) => (hinzu.tauschen === undefined ? fuegeHinzu(ids) : ids[0] && tausche(hinzu.tauschen, ids[0]))}
          onClose={() => setHinzu(null)}
        />
      ) : null}
    </>
  )
}

// Die letzten drei Male dieser Uebung und ihr Rekord - im Blatt der Uebung,
// damit man dafuer das Training nicht verlassen muss. Ausgelassene Male
// ("nicht als Vorgabe") stehen mit dabei, leiser markiert.
function LetzteMale({ trainings, u, ohne, heute }: { trainings: Training[]; u: Uebung; ohne: string; heute: string }) {
  const ein = einheiten(trainings.filter((x) => x.id !== ohne), u.id)
  if (!ein.length) return null
  const rekord = besterSatz(ein.flatMap((e) => e.saetze), u.erfassung)
  return (
    <div className="f-gruppe">
      {ein
        .slice(-3)
        .reverse()
        .map((e) => (
          <div key={e.training.id} className="f-zeile f-zeile-info">
            <span>
              {relativTag(dateKey(new Date(e.training.start)), heute)}
              {e.training.uebungen.some((tu) => tu.uebung === u.id && tu.keineVorgabe) ? (
                <span className="f-aus"> · nicht als Vorgabe</span>
              ) : null}
            </span>
            <span className="f-zeile-r">{kurzSaetze(e.saetze, u.erfassung, u.einheit)}</span>
          </div>
        ))}
      {rekord ? (
        <div className="f-zeile f-zeile-info">
          <span>Rekord bisher</span>
          <span className="f-zeile-r f-gut">{formatSatz(rekord, u.erfassung, u.einheit)}</span>
        </div>
      ) : null}
    </div>
  )
}

function UebungBlock({
  tu,
  ui,
  u,
  ref_,
  plus,
  vu,
  rekorde,
  prozent,
  dranSi,
  frischSi,
  aktiv,
  onFeld,
  onHaken,
  onNummer,
  onPlus,
  onMehr,
  onNotiz,
}: {
  tu: TrainingsUebung
  ui: number
  u: Uebung
  /** Die Saetze vom letzten Mal (vorgabe) */
  ref_: Satz[] | null
  plus: Steigerung | null
  vu: VorlagenUebung | undefined
  rekorde: Set<string>
  /** Alles abgehakt: so viel Prozent mehr als beim letzten Mal (null = noch offen oder nichts zu vergleichen) */
  prozent: number | null
  /** Der Satz, der als Naechstes dran ist */
  dranSi: number | null
  /** Der gerade abgehakte Satz */
  frischSi: number | null
  aktiv: { si: number; feld: Feld } | null
  onFeld: (si: number, feld: Feld) => void
  onHaken: (si: number) => void
  onNummer: (si: number) => void
  onPlus: () => void
  onMehr: () => void
  onNotiz: () => void
}) {
  // Der Wdh-Bereich nur, wo es Wdh gibt.
  const bereich = vu && FELDER[u.erfassung].includes('wdh') ? formatBereich(vu) : ''
  const fertig = tu.saetze.length > 0 && tu.saetze.every(erledigt)
  return (
    <section className="f-ex">
      <div className="f-ex-kopf">
        {fertig ? (
          <span className="f-ex-fertig" aria-label="Alle Sätze abgehakt">
            <IconCheck />
          </span>
        ) : null}
        <button type="button" className="f-ex-name" onClick={onMehr}>
          {u.name}
        </button>
        {prozent !== null ? (
          <span className={`f-ex-vgl${prozent > 0 ? ' gut' : ''}`} title="Verglichen mit dem letzten Mal">
            {prozent > 0 ? `+${prozent}` : prozent === 0 ? '±0' : `−${-prozent}`} %
          </span>
        ) : plus ? (
          <span className="f-ex-plus">+{formatZahl(plus.kg)} kg</span>
        ) : null}
        {bereich && !fertig ? <span className="f-ex-ziel">{bereich}</span> : null}
        <button type="button" className="f-ex-mehr" onClick={onMehr} aria-label={`${u.name}: mehr`}>
          <IconMehr />
        </button>
      </div>
      {u.notiz ? <Zettel text={u.notiz} onClick={onNotiz} /> : null}
      {tu.keineVorgabe ? <p className="f-ex-notiz f-aus">Nicht als Vorgabe</p> : null}
      <div className="f-saetze">
        {tu.saetze.map((s, si) => (
          <SatzZeile
            key={si}
            s={s}
            nr={nummer(tu.saetze, si)}
            erf={u.erfassung}
            einheit={u.einheit}
            ph={platzhalter(ref_, tu.saetze, si, plus)}
            refSatz={gleicherSatz(ref_, tu.saetze, si)}
            pr={rekorde.has(`${ui}:${si}`)}
            dran={dranSi === si}
            frisch={frischSi === si}
            aktivFeld={aktiv && aktiv.si === si ? aktiv.feld : null}
            onFeld={(feld) => onFeld(si, feld)}
            onHaken={() => onHaken(si)}
            onNummer={() => onNummer(si)}
          />
        ))}
      </div>
      <button type="button" className="f-plus-satz" onClick={onPlus}>
        <IconPlus />
        Satz
      </button>
    </section>
  )
}

function SatzZeile({
  s,
  nr,
  erf,
  einheit,
  ph,
  refSatz,
  pr,
  dran,
  frisch,
  aktivFeld,
  onFeld,
  onHaken,
  onNummer,
}: {
  s: Satz
  nr: number
  erf: Erfassung
  einheit: StreckenEinheit
  ph: Zahlen | null
  refSatz: Satz | undefined
  pr: boolean
  dran: boolean
  frisch: boolean
  aktivFeld: Feld | null
  onFeld: (f: Feld) => void
  onHaken: () => void
  onNummer: () => void
}) {
  const fertig = erledigt(s)
  const gut = fertig && !s.aufwaermen ? besser(s, refSatz, erf) : NEIN
  const name = s.aufwaermen ? 'Aufwärmsatz' : `Satz ${nr}`

  const zelle = (f: Feld) => {
    const v = s[f]
    const grau = ph?.[f] ?? null
    const text = v !== null ? zeige(f, v, einheit) : grau !== null ? zeige(f, grau, einheit) : '–'
    const art = fertig ? (gut[f] ? ' fest gut' : ' fest') : v === null ? ' ph' : ''
    return (
      <button
        type="button"
        className={`f-z${art}${aktivFeld === f ? ' aktiv' : ''}`}
        onClick={() => onFeld(f)}
        aria-label={`${name}, ${feldName(f, einheit)} ${text}`}
      >
        {text}
      </button>
    )
  }

  return (
    <div
      className={`f-satz${FELDER[erf].length === 1 ? ' einzeln' : ''}${s.aufwaermen ? ' auf' : ''}${dran ? ' dran' : ''}${
        frisch ? ' frisch' : ''
      }${frisch && pr ? ' rekord' : ''}`}
    >
      <button type="button" className="f-nr" onClick={onNummer} aria-label={`${name}: Aufwärmsatz oder entfernen`}>
        {pr ? <span className="f-pr">PR</span> : s.aufwaermen ? 'A' : nr}
      </button>
      {FELDER[erf].map((f, i) => (
        <Fragment key={f}>
          {i ? <span className="f-mal">{trenner(erf)}</span> : null}
          {zelle(f)}
        </Fragment>
      ))}
      <button
        type="button"
        className={`f-haken${fertig ? ' an' : ''}`}
        onClick={onHaken}
        aria-pressed={fertig}
        aria-label={fertig ? `${name} wieder öffnen` : `${name} abhaken`}
      >
        {fertig ? <IconCheck /> : null}
      </button>
    </div>
  )
}

export default TrainingSeite
