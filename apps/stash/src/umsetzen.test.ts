import { describe, expect, it } from 'vitest'
import { base64, fehlerText } from './senden'
import { beauftrage, holeRueckmeldung, normalisiereRueckmeldung, rueckgaengigDatei, umsetzenDatei } from './umsetzen'

const ms = (y: number, mo: number, d: number, h = 12, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime()
const JETZT = ms(2026, 11, 26, 14, 32)
const INBOX = { repo: 'JIC-TRIC/stash-inbox', token: 'github_pat_test' }
const NOTIZ = { id: 'n1', titel: 'Tick', text: 'Todos ohne Datum', erstellt: ms(2026, 11, 26, 9, 5) }

describe('Auftragsdateien', () => {
  it('umsetzen: eine Notiz, Name wie in der Inbox', () => {
    const { name, inhalt } = umsetzenDatei(NOTIZ, JETZT, () => 0)
    expect(name).toBe('2026-11-26-1432-0000.json')
    const json = JSON.parse(inhalt)
    expect(json.art).toBe('umsetzen')
    expect(Date.parse(json.gesendet)).toBe(JETZT)
    expect([json.notiz.id, json.notiz.titel, json.notiz.text]).toEqual(['n1', 'Tick', 'Todos ohne Datum'])
    expect(Date.parse(json.notiz.erstellt)).toBe(NOTIZ.erstellt)
  })

  it('rückgängig: Bezug und Commits', () => {
    const json = JSON.parse(rueckgaengigDatei('2026-11-26-1432-0000.json', ['abc1234'], JETZT, () => 0).inhalt)
    expect(json).toMatchObject({ art: 'rueckgaengig', bezug: '2026-11-26-1432-0000.json', commits: ['abc1234'] })
  })
})

describe('normalisiereRueckmeldung', () => {
  it('nimmt Commits als sha oder { sha, zeile }, Unbekanntes fällt weg', () => {
    expect(
      normalisiereRueckmeldung({
        status: 'umgesetzt',
        text: ' Kontor zählt ab der ersten Buchung. ',
        commits: ['afe2a1a', { sha: '9463fc0d', zeile: 'feat(tick): …' }, 'kein sha', 42],
        branch: '',
      }),
    ).toEqual({ status: 'umgesetzt', text: 'Kontor zählt ab der ersten Buchung.', commits: ['afe2a1a', '9463fc0d'], branch: null })
  })

  it('ohne gültigen Status: null', () => {
    expect(normalisiereRueckmeldung({ status: 'fertig' })).toBeNull()
    expect(normalisiereRueckmeldung(null)).toBeNull()
  })
})

describe('beauftrage und holeRueckmeldung', () => {
  it('legt den Auftrag unter auftrag/ an', async () => {
    let url = ''
    let init: RequestInit = {}
    const f = (async (u: string, i: RequestInit) => {
      url = u
      init = i
      return new Response('{}', { status: 201 })
    }) as typeof fetch
    const datei = umsetzenDatei(NOTIZ, JETZT, () => 0)
    expect(await beauftrage(INBOX, datei, 'umsetzen: Tick', f)).toEqual({ ok: true })
    expect(url).toBe('https://api.github.com/repos/JIC-TRIC/stash-inbox/contents/auftrag/2026-11-26-1432-0000.json')
    expect(init.method).toBe('PUT')
    expect(JSON.parse(init.body as string).message).toBe('umsetzen: Tick')
  })

  it('noch keine Rückmeldung (404): null, kein Fehler', async () => {
    const f = (async () => new Response('{}', { status: 404 })) as typeof fetch
    expect(await holeRueckmeldung(INBOX, 'x.json', f)).toEqual({ ok: true, rueckmeldung: null })
  })

  it('liest die Rückmeldung aus dem Base64 von GitHub, mit Umlauten', async () => {
    let url = ''
    const inhalt = JSON.stringify({ status: 'rueckfrage', text: 'Welche Seite ist gemeint – Heute oder Alle?', commits: [] })
    // GitHub bricht das Base64 alle 60 Zeichen um
    const content = base64(inhalt).replace(/(.{60})/g, '$1\n')
    const f = (async (u: string) => {
      url = u
      return new Response(JSON.stringify({ content, encoding: 'base64' }), { status: 200 })
    }) as typeof fetch
    const r = await holeRueckmeldung(INBOX, 'a.json', f)
    expect(url).toBe('https://api.github.com/repos/JIC-TRIC/stash-inbox/contents/ergebnis/a.json')
    expect(r).toEqual({
      ok: true,
      rueckmeldung: { status: 'rueckfrage', text: 'Welche Seite ist gemeint – Heute oder Alle?', commits: [], branch: null },
    })
  })

  it('kaputte Rückmeldung zählt als fertig mit Fehler, damit nichts ewig läuft', async () => {
    const f = (async () => new Response(JSON.stringify({ content: base64('kein json') }), { status: 200 })) as typeof fetch
    const r = await holeRueckmeldung(INBOX, 'a.json', f)
    expect(r.ok && r.rueckmeldung?.status).toBe('fehler')
  })

  it('andere Fehler: nicht ok, mit Meldung', async () => {
    const f = (async () => new Response('{}', { status: 401 })) as typeof fetch
    expect(await holeRueckmeldung(INBOX, 'a.json', f)).toEqual({ ok: false, meldung: fehlerText(401) })
  })
})
