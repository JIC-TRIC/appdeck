import { useState } from 'react'
import { IconZahnrad } from '../icons'
import { anzahl, auftragStand, kannZuruecknehmen, wann } from '../text'
import { Leiste } from '../ui'
import type { Auftrag, Geleert, Notiz } from '../types'

interface Props {
  notizen: Notiz[]
  geleert: Geleert | null
  auftraege: Auftrag[]
  onZurueck: () => void
  /** Laeuft gerade ein Senden? Dann ist der Knopf aus. */
  sendet: boolean
  onSenden: () => void
  onUmsetzen: (notiz: Notiz) => void
  onZuruecknehmen: (auftrag: Auftrag) => void
  onKopieren: () => void
  onLoeschen: () => void
  onZurueckholen: () => void
  onEinrichten: () => void
}

// Alles, was abgelegt wurde, aelteste zuerst - so, wie es auch kopiert wird.
// Antippen klappt eine lange Notiz ganz auf. Unten: alles an die Inbox
// senden, kopieren oder loeschen; das Zahnrad oben richtet das Senden ein.
// Ist der Stapel leer, laesst sich der zuletzt geleerte zurueckholen.
// Eine aufgeklappte Notiz laesst sich einzeln direkt umsetzen; was so
// rausging, steht darunter unter „Direkt umsetzen“ mit seinem Stand.
function Stapel({
  notizen,
  geleert,
  auftraege,
  sendet,
  onZurueck,
  onSenden,
  onUmsetzen,
  onZuruecknehmen,
  onKopieren,
  onLoeschen,
  onZurueckholen,
  onEinrichten,
}: Props) {
  const [offen, setOffen] = useState<ReadonlySet<string>>(() => new Set())
  const jetzt = Date.now()

  const umschalten = (id: string) =>
    setOffen((s) => {
      const neu = new Set(s)
      if (neu.has(id)) neu.delete(id)
      else neu.add(id)
      return neu
    })

  return (
    <div className="s-screen">
      <Leiste
        zurueck="Schreiben"
        onZurueck={onZurueck}
        rechts={
          <button type="button" className="s-einrichten" aria-label="Senden einrichten" onClick={onEinrichten}>
            <IconZahnrad />
          </button>
        }
      />

      <div className="s-body">
        <header className="s-kopf">
          <p className="s-kicker">{notizen.length ? anzahl(notizen.length) : 'leer'}</p>
          <h1 className="s-h1">Stapel</h1>
        </header>

        {notizen.length ? (
          <ol className="s-liste">
            {notizen.map((n) => (
              <li key={n.id}>
                <button
                  type="button"
                  className={`s-notiz${offen.has(n.id) ? ' offen' : ''}`}
                  aria-expanded={n.text ? offen.has(n.id) : undefined}
                  onClick={() => umschalten(n.id)}
                >
                  <span className="s-notiz-kopf">
                    <span className={`s-notiz-titel${n.titel ? '' : ' ohne'}`}>{n.titel || 'Ohne Titel'}</span>
                    <span className="s-notiz-zeit">{wann(n.erstellt, jetzt)}</span>
                  </span>
                  {n.text ? <span className="s-notiz-text">{n.text}</span> : null}
                </button>
                {offen.has(n.id) ? (
                  <div className="s-notiz-aktion">
                    <button type="button" className="s-link" disabled={sendet} onClick={() => onUmsetzen(n)}>
                      Direkt umsetzen
                    </button>
                  </div>
                ) : null}
              </li>
            ))}
          </ol>
        ) : (
          <div className="s-leer">
            <p className="s-leer-t">Nichts im Stapel.</p>
            {geleert ? (
              <div className="s-geleert">
                <p className="s-note">
                  Zuletzt geleert {wann(geleert.am, jetzt)} · {anzahl(geleert.notizen.length)}
                </p>
                <button type="button" className="s-link" onClick={onZurueckholen}>
                  Zurückholen
                </button>
              </div>
            ) : null}
          </div>
        )}

        {auftraege.length ? (
          <section className="s-auftraege" aria-label="Direkt umsetzen">
            <p className="s-kicker">Direkt umsetzen</p>
            <ol className="s-liste">
              {auftraege.map((a) => {
                const stand = auftragStand(a)
                return (
                  <li key={a.name} className="s-auftrag">
                    <span className="s-notiz-kopf">
                      <span className={`s-notiz-titel${a.titel ? '' : ' ohne'}`}>{a.titel || 'Ohne Titel'}</span>
                      <span className="s-notiz-zeit">{wann(a.gesendet, jetzt)}</span>
                    </span>
                    {a.text ? <span className="s-auftrag-auftrag">{a.text}</span> : null}
                    <span className={`s-auftrag-stand ${stand.art}`}>{stand.zeile}</span>
                    {stand.text ? <span className="s-auftrag-text">{stand.text}</span> : null}
                    {kannZuruecknehmen(a) ? (
                      <button type="button" className="s-link links" disabled={sendet} onClick={() => onZuruecknehmen(a)}>
                        Zurücknehmen
                      </button>
                    ) : null}
                  </li>
                )
              })}
            </ol>
          </section>
        ) : null}
      </div>

      {notizen.length ? (
        <div className="s-unten drei">
          <button type="button" className="s-neben" onClick={onLoeschen}>
            Löschen
          </button>
          <button type="button" className="s-neben tinte" onClick={onKopieren}>
            Kopieren
          </button>
          <button type="button" className="s-haupt" disabled={sendet} onClick={onSenden}>
            {sendet ? 'Sendet …' : 'Senden'}
          </button>
        </div>
      ) : null}
    </div>
  )
}

export default Stapel
