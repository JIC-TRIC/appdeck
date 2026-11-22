import { describe, expect, it } from 'vitest'
import { dateiname, endung, grundTyp, mikrofonFehler, waehleFormat } from './aufnahme'

describe('waehleFormat', () => {
  it('nimmt das erste Format, das der Browser kann', () => {
    expect(waehleFormat(() => true)).toBe('audio/mp4;codecs=mp4a.40.2')
    expect(waehleFormat((t) => t === 'audio/mp4')).toBe('audio/mp4')
    expect(waehleFormat((t) => t.startsWith('audio/webm'))).toBe('audio/webm;codecs=opus')
  })

  it('ueberlaesst die Wahl dem Browser, wenn keins passt oder die Frage scheitert', () => {
    expect(waehleFormat(() => false)).toBeUndefined()
    expect(
      waehleFormat(() => {
        throw new Error('kaputt')
      }),
    ).toBeUndefined()
  })
})

describe('endung', () => {
  it('folgt dem tatsaechlichen Format', () => {
    expect(endung('audio/mp4;codecs=mp4a.40.2')).toBe('m4a')
    expect(endung('audio/mp4')).toBe('m4a')
    expect(endung('audio/webm;codecs=opus')).toBe('webm')
    expect(endung('audio/ogg; codecs=opus')).toBe('ogg')
    expect(endung('')).toBe('m4a')
  })

  it('grundTyp laesst den Codec weg', () => {
    expect(grundTyp('audio/MP4; codecs=mp4a.40.2')).toBe('audio/mp4')
  })
})

describe('dateiname', () => {
  const d = new Date(2026, 10, 22, 9, 5)

  it('Stueck, Datum und Uhrzeit', () => {
    expect(dateiname('Clair de Lune', 'm4a', d)).toBe('Clair de Lune_2026-11-22_09-05.m4a')
  })

  it('Umlaute bleiben, verbotene Zeichen fliegen raus', () => {
    expect(dateiname('Für Elise / Beethoven: "Bagatelle"?', 'm4a', d)).toBe('Für Elise Beethoven Bagatelle_2026-11-22_09-05.m4a')
  })

  it('ohne brauchbaren Titel heisst sie Aufnahme', () => {
    expect(dateiname('  ', 'webm', d)).toBe('Aufnahme_2026-11-22_09-05.webm')
    expect(dateiname('...', 'm4a', d)).toBe('Aufnahme_2026-11-22_09-05.m4a')
  })

  it('kuerzt sehr lange Titel', () => {
    const name = dateiname('a'.repeat(200), 'm4a', d)
    expect(name).toBe(`${'a'.repeat(60)}_2026-11-22_09-05.m4a`)
  })
})

describe('mikrofonFehler', () => {
  it('erklaert eine verweigerte Freigabe mit dem Weg in die Einstellungen', () => {
    expect(mikrofonFehler({ name: 'NotAllowedError' })).toContain('Einstellungen')
  })

  it('unterscheidet fehlendes und belegtes Mikrofon', () => {
    expect(mikrofonFehler({ name: 'NotFoundError' })).toBe('Kein Mikrofon gefunden.')
    expect(mikrofonFehler({ name: 'NotReadableError' })).toContain('belegt')
    expect(mikrofonFehler(new Error('x'))).toBe('Das Mikrofon ließ sich nicht starten.')
    expect(mikrofonFehler(null)).toBe('Das Mikrofon ließ sich nicht starten.')
  })
})
