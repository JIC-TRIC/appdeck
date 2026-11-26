import { beforeEach, describe, expect, it } from 'vitest'
import {
  AUFTRAEGE_MAX,
  ablegen,
  getAuftraege,
  merkeAuftrag,
  merkeZurueck,
  normalisiereAuftraege,
  offeneNamen,
  setzeRueckmeldung,
  getEntwurf,
  getGeleert,
  getInbox,
  getNotizen,
  getTitel,
  leeren,
  normalisiereEntwurf,
  normalisiereGeleert,
  normalisiereInbox,
  normalisiereNotizen,
  normalisiereTitel,
  speichereEntwurf,
  speichereInbox,
  zurueckholen,
} from './store'

// localStorage gibt es in der Node-Testumgebung nicht - ein einfacher Ersatz.
class Speicher {
  private m = new Map<string, string>()
  getItem(k: string) {
    return this.m.has(k) ? this.m.get(k)! : null
  }
  setItem(k: string, v: string) {
    this.m.set(k, String(v))
  }
  removeItem(k: string) {
    this.m.delete(k)
  }
  clear() {
    this.m.clear()
  }
}

beforeEach(() => {
  ;(globalThis as { localStorage?: unknown }).localStorage = new Speicher()
})

describe('normalisiereNotizen', () => {
  it('verwirft Kaputtes und Doppeltes, sortiert aelteste zuerst', () => {
    const raw = [
      { id: 'b', titel: 'B', text: 'zwei', erstellt: 2000 },
      { id: 'a', titel: '  A  ', text: '  eins \n', erstellt: 1000 },
      { id: 'b', titel: 'doppelt', text: 'x', erstellt: 3000 },
      { id: 'c', titel: '', text: '   ', erstellt: 4000 },
      { id: 'd', titel: 'ohne Zeit', text: 'x' },
      { titel: 'ohne id', text: 'x', erstellt: 5000 },
      'Unsinn',
      null,
    ]
    expect(normalisiereNotizen(raw)).toEqual([
      { id: 'a', titel: 'A', text: 'eins', erstellt: 1000 },
      { id: 'b', titel: 'B', text: 'zwei', erstellt: 2000 },
    ])
  })

  it('kein Array: leer', () => {
    expect(normalisiereNotizen({ id: 'a' })).toEqual([])
    expect(normalisiereNotizen(null)).toEqual([])
  })
})

describe('normalisiereTitel', () => {
  it('nur Text, ohne Doppelte (der vordere gewinnt), hoechstens sechs', () => {
    expect(normalisiereTitel(['Kontor', 'kontor', 3, '', ' Einkauf ', 'a', 'b', 'c', 'd', 'e'])).toEqual([
      'Kontor',
      'Einkauf',
      'a',
      'b',
      'c',
      'd',
    ])
    expect(normalisiereTitel('Kontor')).toEqual([])
  })
})

describe('normalisiereEntwurf und normalisiereGeleert', () => {
  it('Entwurf: fehlende Felder sind leer', () => {
    expect(normalisiereEntwurf({ titel: 'X', text: 5 })).toEqual({ titel: 'X', text: '' })
    expect(normalisiereEntwurf(null)).toEqual({ titel: '', text: '' })
  })

  it('Geleert: nur mit Zeitpunkt und mindestens einer gueltigen Notiz', () => {
    const notiz = { id: 'a', titel: 'A', text: '', erstellt: 1 }
    expect(normalisiereGeleert({ am: 5, notizen: [notiz] })).toEqual({ am: 5, notizen: [notiz] })
    expect(normalisiereGeleert({ am: 5, notizen: [] })).toBeNull()
    expect(normalisiereGeleert({ notizen: [notiz] })).toBeNull()
  })
})

describe('ablegen', () => {
  it('legt ab, merkt den Titel und leert den Entwurf', () => {
    speichereEntwurf({ titel: ' Kontor ', text: 'CSV-Export' })
    expect(getEntwurf()).toEqual({ titel: ' Kontor ', text: 'CSV-Export' })

    const n = ablegen(getEntwurf(), 1000)
    expect(n).toMatchObject({ titel: 'Kontor', text: 'CSV-Export', erstellt: 1000 })
    expect(getNotizen()).toHaveLength(1)
    expect(getTitel()).toEqual(['Kontor'])
    expect(getEntwurf()).toEqual({ titel: '', text: '' })
  })

  it('nichts drin: legt nichts ab', () => {
    expect(ablegen({ titel: '  ', text: '\n ' }, 1000)).toBeNull()
    expect(getNotizen()).toEqual([])
  })

  it('ohne Titel: kein neuer Vorschlag', () => {
    ablegen({ titel: '', text: 'Nur Text' }, 1000)
    expect(getTitel()).toEqual([])
  })

  it('jede Notiz bekommt eine eigene id', () => {
    ablegen({ titel: 'A', text: '' }, 1000)
    ablegen({ titel: 'A', text: '' }, 1000)
    const [a, b] = getNotizen()
    expect(a.id).not.toBe(b.id)
  })
})

describe('leeren und zurueckholen', () => {
  it('leeren merkt sich den Stapel, zurueckholen legt ihn zu den neuen', () => {
    ablegen({ titel: 'A', text: 'eins' }, 1000)
    ablegen({ titel: 'B', text: 'zwei' }, 2000)
    leeren(3000)
    expect(getNotizen()).toEqual([])
    expect(getGeleert()?.am).toBe(3000)
    expect(getGeleert()?.notizen.map((n) => n.titel)).toEqual(['A', 'B'])

    ablegen({ titel: 'C', text: 'drei' }, 4000)
    zurueckholen()
    expect(getNotizen().map((n) => n.titel)).toEqual(['A', 'B', 'C'])
    expect(getGeleert()).toBeNull()
  })

  it('leerer Stapel: leeren ueberschreibt den letzten geleerten nicht', () => {
    ablegen({ titel: 'A', text: '' }, 1000)
    leeren(2000)
    leeren(3000)
    expect(getGeleert()?.am).toBe(2000)
  })

  it('erneutes Leeren ersetzt den alten geleerten Stapel', () => {
    ablegen({ titel: 'A', text: '' }, 1000)
    leeren(2000)
    ablegen({ titel: 'B', text: '' }, 3000)
    leeren(4000)
    expect(getGeleert()?.notizen.map((n) => n.titel)).toEqual(['B'])
  })

  it('mit ids nur diese: was waehrend des Sendens dazukam, bleibt liegen', () => {
    const a = ablegen({ titel: 'A', text: '' }, 1000)!
    const b = ablegen({ titel: 'B', text: '' }, 2000)!
    ablegen({ titel: 'C', text: '' }, 3000)
    leeren(4000, new Set([a.id, b.id]))
    expect(getNotizen().map((n) => n.titel)).toEqual(['C'])
    expect(getGeleert()?.notizen.map((n) => n.titel)).toEqual(['A', 'B'])
  })
})

describe('Inbox', () => {
  it('braucht Repo als besitzer/name und einen Token', () => {
    expect(normalisiereInbox({ repo: ' JIC-TRIC/stash-inbox ', token: ' github_pat_x ' })).toEqual({
      repo: 'JIC-TRIC/stash-inbox',
      token: 'github_pat_x',
    })
    expect(normalisiereInbox({ repo: 'stash-inbox', token: 'x' })).toBeNull()
    expect(normalisiereInbox({ repo: 'a/b', token: '  ' })).toBeNull()
    expect(normalisiereInbox(null)).toBeNull()
  })

  it('liegt unter einem Schluessel, den das Backup auslaesst', () => {
    speichereInbox({ repo: 'a/b', token: 't' })
    expect(localStorage.getItem('stash:inbox:geheim')).not.toBeNull()
    expect(getInbox()).toEqual({ repo: 'a/b', token: 't' })
    speichereInbox(null)
    expect(getInbox()).toBeNull()
  })
})

describe('Aufträge (Direkt umsetzen)', () => {
  const notiz = { id: 'n1', titel: 'Tick', text: 'Todos ohne Datum', erstellt: 1 }
  const fertig = { status: 'umgesetzt' as const, text: 'Geht jetzt.', commits: ['abc1234'], branch: null }

  it('merken, Rückmeldung eintragen, zurücknehmen - offen ist, was noch wartet', () => {
    merkeAuftrag(notiz, 'a.json', 1000)
    expect(offeneNamen(getAuftraege())).toEqual(['a.json'])
    setzeRueckmeldung('a.json', fertig)
    expect(getAuftraege()[0].rueckmeldung).toEqual(fertig)
    expect(offeneNamen(getAuftraege())).toEqual([])
    merkeZurueck('a.json', 'b.json', 2000)
    expect(offeneNamen(getAuftraege())).toEqual(['b.json'])
    setzeRueckmeldung('b.json', { ...fertig, status: 'zurueckgenommen', commits: [] })
    const a = getAuftraege()[0]
    expect(a.rueckmeldung?.status).toBe('umgesetzt')
    expect(a.zurueck?.rueckmeldung?.status).toBe('zurueckgenommen')
  })

  it('neuester zuerst, höchstens AUFTRAEGE_MAX, Kaputtes und Doppeltes fällt weg', () => {
    const roh = [
      ...Array.from({ length: AUFTRAEGE_MAX + 2 }, (_, i) => ({ name: `${i}.json`, titel: 't', text: '', gesendet: 1000 + i })),
      { name: '../weg.json', gesendet: 5 },
      { name: '3.json', gesendet: 9999 },
      { name: 'ohne-zeit.json' },
    ]
    const out = normalisiereAuftraege(roh)
    expect(out).toHaveLength(AUFTRAEGE_MAX)
    expect(out[0].name).toBe(`${AUFTRAEGE_MAX + 1}.json`)
    expect(out.filter((a) => a.name === '3.json')).toHaveLength(1)
    expect(out.some((a) => a.name.includes('/'))).toBe(false)
  })
})
