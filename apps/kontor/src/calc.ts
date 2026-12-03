// Auswertung: aus Buchungen werden Summen, Segmente und Reihen. Eine Stelle,
// damit Uebersicht, Statistik und Kategoriedetail nie unterschiedlich rechnen.

import { COLOR_OTHER, COLOR_TRANSFER, ID_OTHER, ID_TRANSFER, NOTE_ANFANGSSALDO } from './data'
import {
  MONTHS,
  MONTHS_SHORT,
  WEEKDAYS,
  addDays,
  dateKey,
  formatDate,
  inRange,
  parseKey,
  periodRange,
  shiftPeriod,
  todayKey,
} from './util'
import type { Account, Category, CategoryKind, Entry, PeriodKind, Range, Segment } from './types'

type AccById = Record<string, Account>
type CatById = Record<string, Category>
type RangeLike = Pick<Range, 'from' | 'to'>

// Ab wann ein Zeitraum zaehlt: sein erster Tag, aber nie vor der ersten
// Buchung. Wer im August mit Kontor anfaengt, hat Januar bis Juli nicht
// "nichts ausgegeben", sondern nichts erfasst - sonst drueckten diese Monate
// Durchschnitt und Hochrechnung und zaehlten als ausgabenfreie Tage.
export function zaehltAb(range: RangeLike, firstKey: string | null) {
  if (!range.from) return firstKey
  return firstKey && firstKey > range.from ? firstKey : range.from
}

export interface Flow {
  exp: number
  inc: number
  bucket: string | null
}

// Wie eine Buchung in die Statistik eingeht.
//
// Umbuchungen sind normalerweise neutral. Verlaesst das Geld aber die
// Gesamtbalance - von einem gezaehlten auf ein nicht gezaehltes Konto -, dann
// fehlt es dort genauso wie eine Ausgabe. Es bekommt trotzdem ein eigenes
// Segment und wird nie einer Ausgabenkategorie zugeschlagen.
export function entryFlow(entry: Entry, accById: AccById, countBoundary: boolean): Flow {
  const a = entry.amountCent
  if (entry.type === 'expense') return { exp: a, inc: 0, bucket: entry.categoryId }
  if (entry.type === 'income') return { exp: 0, inc: a, bucket: entry.categoryId }
  if (entry.type === 'transfer' && countBoundary) {
    const from = accById[entry.accountId]
    const to = entry.toAccountId ? accById[entry.toAccountId] : undefined
    if (from?.includeInTotal && to && !to.includeInTotal) {
      return { exp: a, inc: 0, bucket: ID_TRANSFER }
    }
    if (from && !from.includeInTotal && to?.includeInTotal) {
      return { exp: 0, inc: a, bucket: ID_TRANSFER }
    }
  }
  return { exp: 0, inc: 0, bucket: null }
}

export function entriesInRange(entries: Entry[], range: RangeLike) {
  return entries.filter((e) => inRange(e.date, range))
}

export function totalsInRange(entries: Entry[], range: RangeLike, accById: AccById, countBoundary: boolean) {
  let inc = 0
  let exp = 0
  let count = 0
  let biggest: Entry | null = null
  for (const e of entries) {
    if (!inRange(e.date, range)) continue
    if (e.type !== 'adjustment') count += 1
    const f = entryFlow(e, accById, countBoundary)
    inc += f.inc
    exp += f.exp
    if (f.exp > 0 && (!biggest || f.exp > biggest.amountCent)) {
      biggest = { ...e, amountCent: f.exp }
    }
  }
  return { inc, exp, diff: inc - exp, count, biggest }
}

// Segmente fuer den Donut. Ab mehr als maxSegments Posten wandert der
// Schwanz nach "Sonstiges" - sonst besteht der Ring aus Haarlinien. Die
// Grenze liegt hoeher als die Zahl der Beschriftungen: welche Segmente ein
// Icon bekommen, entscheidet der Donut selbst nach Platz (siehe charts.tsx).
// So sieht man die Verteilung, ohne dass ein dicker Sammelposten sie
// verdeckt.
export function breakdown({
  entries,
  range,
  kind,
  catById,
  accById,
  countBoundary,
  // 16 statt frueher 10: bei feiner aufgeteilten Kategorien hat ein Monat
  // leicht 15 davon, und dann waere das zweitgroesste Stueck im Ring ein
  // grauer Sammelposten. Kleine Segmente werden schmal, bleiben aber antippbar.
  maxSegments = 16,
}: {
  entries: Entry[]
  range: RangeLike
  kind: CategoryKind
  catById: CatById
  accById: AccById
  countBoundary: boolean
  maxSegments?: number
}) {
  const sums = new Map<string, number>()
  let total = 0
  for (const e of entries) {
    if (!inRange(e.date, range)) continue
    const f = entryFlow(e, accById, countBoundary)
    const value = kind === 'expense' ? f.exp : f.inc
    if (!value || !f.bucket) continue
    sums.set(f.bucket, (sums.get(f.bucket) ?? 0) + value)
    total += value
  }

  const all: Omit<Segment, 'share'>[] = [...sums.entries()]
    .map(([id, value]) => {
      if (id === ID_TRANSFER) {
        return { id, name: 'Umbuchung', color: COLOR_TRANSFER, icon: 'transfer', value }
      }
      const cat = catById[id]
      return {
        id,
        name: cat?.name ?? 'Gelöscht',
        color: cat?.color ?? COLOR_OTHER,
        icon: cat?.icon ?? 'dots',
        value,
      }
    })
    .sort((a, b) => b.value - a.value)

  let segments = all
  if (all.length > maxSegments) {
    const head = all.slice(0, maxSegments - 1)
    const tail = all.slice(maxSegments - 1)
    segments = [
      ...head,
      {
        id: ID_OTHER,
        name: 'Sonstiges',
        color: COLOR_OTHER,
        icon: 'dots',
        value: tail.reduce((s, x) => s + x.value, 0),
        members: tail.map((x) => x.id),
      },
    ]
  }

  return {
    total,
    segments: segments.map((s): Segment => ({ ...s, share: total ? s.value / total : 0 })),
    all,
  }
}

export interface SeriesPoint {
  key: string
  label: string
  full: string
  exp: number
  inc: number
}

// Balkenreihe passend zum Zeitraum: Monat und Woche pro Tag, Jahr und Gesamt
// pro Monat. Ein Tag hat genau einen Balken. Vor der ersten Buchung gibt es
// keine Balken, leere Monate davor wuerden den Durchschnitt druecken.
//
// Mit "bucket" zaehlt nur eine Kategorie (oder das Umbuchungs-Segment) - so
// zeigt der Verlauf in der Statistik auf Wunsch nur "Essen gehen".
export function seriesForPeriod({
  entries,
  kind,
  range,
  accById,
  countBoundary,
  firstKey,
  bucket = null,
}: {
  entries: Entry[]
  kind: PeriodKind
  range: RangeLike
  accById: AccById
  countBoundary: boolean
  firstKey: string | null
  bucket?: string | null
}) {
  const perMonth = kind === 'year' || kind === 'all'
  const map = new Map<string, Omit<SeriesPoint, 'key'>>()

  const from = zaehltAb(range, firstKey) ?? todayKey()
  const to = range.to ?? todayKey()

  if (perMonth) {
    const start = parseKey(from)
    const end = parseKey(to)
    const cur = new Date(start.getFullYear(), start.getMonth(), 1)
    while (cur <= end) {
      map.set(`${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, '0')}`, {
        label: MONTHS_SHORT[cur.getMonth()],
        full: `${MONTHS[cur.getMonth()]} ${cur.getFullYear()}`,
        exp: 0,
        inc: 0,
      })
      cur.setMonth(cur.getMonth() + 1)
    }
  } else {
    let key = from
    while (key <= to) {
      const d = parseKey(key)
      map.set(key, {
        label: String(d.getDate()),
        full: `${WEEKDAYS[d.getDay()]}, ${d.getDate()}. ${MONTHS[d.getMonth()]}`,
        exp: 0,
        inc: 0,
      })
      key = addDays(key, 1)
    }
  }

  for (const e of entries) {
    if (!inRange(e.date, range)) continue
    const slot = map.get(perMonth ? e.date.slice(0, 7) : e.date)
    if (!slot) continue
    const f = entryFlow(e, accById, countBoundary)
    if (bucket !== null && f.bucket !== bucket) continue
    slot.exp += f.exp
    slot.inc += f.inc
  }

  const points: SeriesPoint[] = [...map.entries()].map(([key, v]) => ({ key, ...v }))
  return { points, perMonth }
}

// ---------- Zeitfenster ----------

// Ein Zeitraum in einer Reihe gleichartiger Zeitraeume (Verlauf einer
// Kategorie): wo er liegt, wie er heisst, ob er gewaehlt ist.
export interface Slot {
  /** Erster Tag - zugleich der Anker, um diesen Zeitraum aufzurufen. */
  key: string
  from: string
  to: string
  label: string
  full: string
  selected: boolean
  /** Enthaelt heute: laeuft noch. */
  current: boolean
}

const FENSTER: Record<Exclude<PeriodKind, 'all'>, number> = { day: 14, week: 12, month: 12, year: 6 }

function slotOf(kind: Exclude<PeriodKind, 'all'>, anchor: string, weekStart: number) {
  const r = periodRange(kind, anchor, weekStart)
  const d = parseKey(r.from as string)
  const label =
    kind === 'day'
      ? `${d.getDate()}.`
      : kind === 'week'
        ? `${d.getDate()}.${d.getMonth() + 1}.`
        : kind === 'year'
          ? String(d.getFullYear())
          : MONTHS_SHORT[d.getMonth()]
  const full =
    kind === 'day'
      ? `${WEEKDAYS[d.getDay()]}, ${formatDate(r.from as string)}`
      : kind === 'week'
        ? `${r.sub} · ${r.label}`
        : kind === 'year'
          ? String(d.getFullYear())
          : `${MONTHS[d.getMonth()]} ${d.getFullYear()}`
  return { key: r.from as string, from: r.from as string, to: r.to as string, label, full }
}

// Gleichartige Zeitraeume rund um den gewaehlten - fuer den Verlauf im
// Kategoriedetail. Das Fenster endet beim laufenden Zeitraum, auch wenn ein
// frueherer gewaehlt ist: wer im September steht, sieht trotzdem, was im
// Oktober und November dafuer draufging. Es beginnt nie vor der ersten
// Buchung - davor war nichts erfasst, nicht nichts ausgegeben. Liegt der
// gewaehlte Zeitraum weiter zurueck, als das Fenster reicht, rutscht es mit.
// "Gesamt" laeuft in Monaten.
export function periodWindow({
  kind,
  anchor,
  weekStart,
  firstKey,
}: {
  kind: PeriodKind
  anchor: string
  weekStart: number
  firstKey: string | null
}): Slot[] {
  const k = kind === 'all' ? 'month' : kind
  const max = FENSTER[k]
  const today = todayKey()
  const gewaehlt = slotOf(k, kind === 'all' ? today : anchor, weekStart).key
  const heute = slotOf(k, today, weekStart).key
  const erster = firstKey ? slotOf(k, firstKey, weekStart).key : gewaehlt

  let ende = gewaehlt > heute ? gewaehlt : heute
  let start = shiftPeriod(k, ende, -(max - 1), weekStart)
  start = slotOf(k, start, weekStart).key
  if (erster > start) start = erster
  if (gewaehlt < start) {
    start = gewaehlt
    const spaetestens = slotOf(k, shiftPeriod(k, start, max - 1, weekStart), weekStart).key
    if (spaetestens < ende) ende = spaetestens
  }

  const out: Slot[] = []
  let key = start
  for (let i = 0; i < 60 && key <= ende; i += 1) {
    const s = slotOf(k, key, weekStart)
    out.push({ ...s, selected: s.key === gewaehlt, current: today >= s.from && today <= s.to })
    key = slotOf(k, shiftPeriod(k, key, 1, weekStart), weekStart).key
  }
  if (!out.length) {
    const s = slotOf(k, gewaehlt, weekStart)
    out.push({ ...s, selected: true, current: today >= s.from && today <= s.to })
  }
  return out
}

// Was eine Kategorie (oder ein Sammel-Segment wie "Umbuchung") in jedem
// Zeitraum des Fensters ausmacht.
export function categoryTimeline({
  entries,
  bucket,
  flowKind,
  kind,
  anchor,
  weekStart,
  firstKey,
  accById,
  countBoundary,
}: {
  entries: Entry[]
  bucket: string
  flowKind: CategoryKind
  kind: PeriodKind
  anchor: string
  weekStart: number
  firstKey: string | null
  accById: AccById
  countBoundary: boolean
}) {
  const slots = periodWindow({ kind, anchor, weekStart, firstKey })
  const werte = slots.map(() => 0)
  for (const e of entries) {
    const i = slots.findIndex((s) => e.date >= s.from && e.date <= s.to)
    if (i < 0) continue
    const f = entryFlow(e, accById, countBoundary)
    if (f.bucket !== bucket) continue
    werte[i] += flowKind === 'expense' ? f.exp : f.inc
  }
  return slots.map((s, i) => ({ ...s, value: werte[i] }))
}

// Durchschnitt ueber die Zeitraeume, die ganz erfasst sind: abgeschlossen und
// erst nach der ersten Buchung begonnen. Ein halber erster Monat oder der
// laufende wuerden ihn nach unten ziehen. Gibt es keinen solchen, zaehlen alle
// bis heute - besser ein vorlaeufiger Wert als keiner.
export function timelineAverage(points: (Slot & { value: number })[], firstKey: string | null) {
  const today = todayKey()
  const ganz = points.filter((p) => p.to < today && (!firstKey || p.from >= firstKey))
  const basis = ganz.length ? ganz : points.filter((p) => p.from <= today)
  if (!basis.length) return null
  return {
    avg: Math.round(basis.reduce((s, p) => s + p.value, 0) / basis.length),
    count: basis.length,
    vorlaeufig: !ganz.length,
  }
}

// Was in einer Kategorie "sonst" ausgegeben wird: Durchschnitt der
// vorangegangenen Zeitraeume gleicher Art, nur ganz erfasste (siehe oben).
// Fuer den Vergleich in der Statistik ("+40 % ggü. sonst"). Null, wenn es
// keinen solchen Zeitraum gibt - dann gibt es nichts zu vergleichen.
export function usualByBucket({
  entries,
  kind,
  anchor,
  weekStart,
  firstKey,
  accById,
  countBoundary,
  flowKind,
  count = 3,
}: {
  entries: Entry[]
  kind: PeriodKind
  anchor: string
  weekStart: number
  firstKey: string | null
  accById: AccById
  countBoundary: boolean
  flowKind: CategoryKind
  count?: number
}) {
  if (kind === 'all' || kind === 'day') return null
  const ranges: { from: string; to: string }[] = []
  let cursor = anchor
  for (let i = 0; i < 24 && ranges.length < count; i += 1) {
    cursor = shiftPeriod(kind, cursor, -1, weekStart)
    const r = periodRange(kind, cursor, weekStart)
    if (firstKey && (r.from as string) < firstKey) break
    if (!firstKey) break
    ranges.push({ from: r.from as string, to: r.to as string })
  }
  if (!ranges.length) return null
  const sums = new Map<string, number>()
  for (const e of entries) {
    if (!ranges.some((r) => e.date >= r.from && e.date <= r.to)) continue
    const f = entryFlow(e, accById, countBoundary)
    const v = flowKind === 'expense' ? f.exp : f.inc
    if (!v || !f.bucket) continue
    sums.set(f.bucket, (sums.get(f.bucket) ?? 0) + v)
  }
  const avg = new Map<string, number>()
  for (const [id, v] of sums) avg.set(id, Math.round(v / ranges.length))
  return { avg, periods: ranges.length }
}

// ---------- Notizen ----------

export interface NoteGroup {
  key: string
  /** Die haeufigste Schreibweise - so, wie man sie selbst tippt. */
  label: string
  value: number
  count: number
  /** Kategorie, in der die Notiz am oefteten steht. */
  bucket: string | null
}

// Wofuer genau: Buchungen mit gleicher Notiz zusammengefasst. Gleich heisst:
// dieselben Woerter, egal in welcher Reihenfolge und Schreibung - "Döner
// Bizim", "Bizim Döner" und "bizim döner" sind ein Laden. Ohne Notiz faellt
// eine Buchung heraus; ihre Kategorie sagt dann schon alles, was es gibt.
export function noteGroups({
  entries,
  range,
  flowKind,
  accById,
  countBoundary,
  bucket = null,
}: {
  entries: Entry[]
  range: RangeLike
  flowKind: CategoryKind
  accById: AccById
  countBoundary: boolean
  bucket?: string | null
}): NoteGroup[] {
  const groups = new Map<string, { value: number; count: number; namen: Map<string, number>; kats: Map<string, number> }>()
  for (const e of entries) {
    if (!inRange(e.date, range)) continue
    const note = e.note?.trim()
    if (!note) continue
    const f = entryFlow(e, accById, countBoundary)
    const v = flowKind === 'expense' ? f.exp : f.inc
    if (!v || !f.bucket) continue
    if (bucket !== null && f.bucket !== bucket) continue
    const key = noteKey(note)
    const g = groups.get(key) ?? { value: 0, count: 0, namen: new Map(), kats: new Map() }
    g.value += v
    g.count += 1
    g.namen.set(note, (g.namen.get(note) ?? 0) + 1)
    g.kats.set(f.bucket, (g.kats.get(f.bucket) ?? 0) + 1)
    groups.set(key, g)
  }
  const meiste = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
  return [...groups.entries()]
    .map(([key, g]) => ({ key, label: meiste(g.namen) ?? key, value: g.value, count: g.count, bucket: meiste(g.kats) }))
    .sort((a, b) => b.value - a.value || b.count - a.count)
}

export function noteKey(note: string) {
  return [...new Set(note.toLowerCase().split(/\s+/).filter(Boolean))].sort().join(' ')
}

// Tage im Zeitraum ohne einzige Ausgabe - aber nur bis heute, sonst zaehlt der
// halbe Monat, der noch kommt, als Erfolg.
export function spendFreeDays(
  entries: Entry[],
  range: RangeLike,
  accById: AccById,
  countBoundary: boolean,
  firstKey: string | null,
) {
  const from = zaehltAb(range, firstKey)
  if (!from) return { free: 0, total: 0 }
  const today = todayKey()
  const to = range.to && range.to < today ? range.to : today
  if (to < from) return { free: 0, total: 0 }

  const spent = new Set<string>()
  for (const e of entries) {
    if (e.date < from || e.date > to) continue
    if (entryFlow(e, accById, countBoundary).exp > 0) spent.add(e.date)
  }

  let total = 0
  let key = from
  while (key <= to) {
    total += 1
    key = addDays(key, 1)
  }
  return { free: total - spent.size, total }
}

// Hochrechnung: Tempo bis heute auf den ganzen Zeitraum. Nur sinnvoll, solange
// der Zeitraum laeuft.
export function projection(exp: number, range: RangeLike, firstKey: string | null) {
  const today = todayKey()
  const from = zaehltAb(range, firstKey)
  if (!from || !range.to || range.to <= today) return null
  const daysSoFar = Math.max(1, Math.round((parseKey(today).getTime() - parseKey(from).getTime()) / 86400000) + 1)
  const daysTotal = Math.round((parseKey(range.to).getTime() - parseKey(from).getTime()) / 86400000) + 1
  if (daysSoFar >= daysTotal) return null
  return Math.round((exp / daysSoFar) * daysTotal)
}

// Budgets sind Monatsbudgets. In jedem anderen Zeitraum ist der Vergleich
// schief, darum zeigt die App sie nur im Monat.
export function budgetUsage(
  entries: Entry[],
  range: RangeLike,
  categoryId: string,
  accById: AccById,
  countBoundary: boolean,
) {
  let used = 0
  for (const e of entries) {
    if (!inRange(e.date, range)) continue
    const f = entryFlow(e, accById, countBoundary)
    if (f.bucket === categoryId) used += f.exp
  }
  return used
}

export function monthRangeOf(key: string) {
  const d = parseKey(key)
  return {
    from: dateKey(new Date(d.getFullYear(), d.getMonth(), 1)),
    to: dateKey(new Date(d.getFullYear(), d.getMonth() + 1, 0)),
  }
}

// ---------- Kategorien nach Gebrauch ----------

// Wie oft jede Kategorie seit "since" gebucht wurde. Grundlage fuer die
// Reihenfolge im Erfassen-Formular: was man staendig braucht, steht oben.
export function categoryUsage(entries: Entry[], since: string) {
  const usage = new Map<string, number>()
  for (const e of entries) {
    if (!e.categoryId || e.date < since) continue
    usage.set(e.categoryId, (usage.get(e.categoryId) ?? 0) + 1)
  }
  return usage
}

// Haeufigste zuerst; Gleichstand und nie genutzte behalten ihre eigene
// Reihenfolge - so springt nichts, solange sich am Gebrauch nichts aendert.
export function byUsage(categories: Category[], usage: Map<string, number>) {
  return [...categories].sort((a, b) => (usage.get(b.id) ?? 0) - (usage.get(a.id) ?? 0) || a.order - b.order)
}

// ---------- Wochentage ----------

const TAGE_KURZ = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa']

function median(values: number[]) {
  if (!values.length) return 0
  const s = [...values].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2)
}

// Der typische Montag, Dienstag, ... im Zeitraum: Median der Tagesausgaben
// je Wochentag, nur bis heute. Median statt Summe oder Durchschnitt, weil
// einzelne grosse Posten sonst das Bild bestimmen - faellt die Miete auf
// einen Dienstag, waere sonst "der Dienstag" der teuerste Tag. So zeigt es,
// wann im Alltag Geld weggeht. Tage ohne Ausgabe zaehlen mit null.
export function weekdayProfile(
  entries: Entry[],
  range: RangeLike,
  accById: AccById,
  countBoundary: boolean,
  firstKey: string | null,
  weekStart = 1,
) {
  // Vor der ersten Buchung war nichts erfasst - diese Tage wuerden als
  // "nichts ausgegeben" zaehlen und jeden Median auf null druecken.
  const from = zaehltAb(range, firstKey)
  const today = todayKey()
  const to = range.to && range.to < today ? range.to : today
  if (!from || to < from) return null

  const proTag = new Map<string, number>()
  for (const e of entries) {
    if (e.date < from || e.date > to) continue
    const exp = entryFlow(e, accById, countBoundary).exp
    if (exp) proTag.set(e.date, (proTag.get(e.date) ?? 0) + exp)
  }

  const tage: number[][] = [[], [], [], [], [], [], []]
  for (let key = from; key <= to; key = addDays(key, 1)) {
    tage[parseKey(key).getDay()].push(proTag.get(key) ?? 0)
  }

  const reihe = [0, 1, 2, 3, 4, 5, 6].map((i) => (weekStart + i) % 7)
  return reihe.map((wd) => ({
    weekday: wd,
    label: TAGE_KURZ[wd],
    value: median(tage[wd]),
    days: tage[wd].length,
    /** An wie vielen dieser Tage ueberhaupt etwas ausgegeben wurde. */
    spendDays: tage[wd].filter((v) => v > 0).length,
    sum: tage[wd].reduce((s, v) => s + v, 0),
  }))
}

// ---------- Vermoegen ----------

// Was eine Buchung am Vermoegen ueber ALLE Konten aendert - auch die
// ausserhalb der Gesamtbalance. Umbuchungen verschieben nur, Korrekturen
// (z. B. Kursgewinne im Depot) zaehlen mit. Der Anfangssaldo eines Kontos
// nicht: das Geld war schon da, es wurde nur erstmals erfasst - sonst saehe
// jedes neu angelegte Konto aus wie ein Gewinn.
export function wealthDelta(entry: Entry) {
  if (entry.type === 'adjustment' && entry.note === NOTE_ANFANGSSALDO) return 0
  if (entry.type === 'expense') return -entry.amountCent
  if (entry.type === 'income' || entry.type === 'adjustment') return entry.amountCent
  return 0
}

// Vermoegensverlauf im Zeitraum, rueckwaerts vom heutigen Stand gerechnet:
// die gespeicherten Salden sind "jetzt", alles davor ergibt sich aus den
// Buchungen danach. Hoechstens ~40 Punkte, damit die Linie ruhig bleibt.
export function wealthSeries(entries: Entry[], accounts: Account[], range: RangeLike, firstKey: string | null) {
  // Erst ab der ersten Buchung - davor waere die Linie nur eine flache Gerade.
  const from = zaehltAb(range, firstKey)
  const today = todayKey()
  const to = range.to && range.to < today ? range.to : today
  if (!from || to < from) return null

  const jetzt = accounts.reduce((s, a) => s + a.balanceCent, 0)
  // Stand am Ende eines Tages = heute minus alles, was danach gebucht wurde.
  const nachher = [...entries].sort((a, b) => (a.date < b.date ? 1 : -1))
  const standAm = (key: string) => {
    let s = jetzt
    for (const e of nachher) {
      if (e.date <= key) break
      s -= wealthDelta(e)
    }
    return s
  }

  const tage = Math.round((parseKey(to).getTime() - parseKey(from).getTime()) / 86400000)
  const schritt = Math.max(1, Math.ceil(tage / 40))
  const points: { label: string; value: number }[] = []
  // Startpunkt ist der Stand VOR dem ersten Tag, damit Buchungen am ersten
  // Tag des Zeitraums als Veraenderung sichtbar werden.
  points.push({ label: addDays(from, -1), value: standAm(addDays(from, -1)) })
  for (let key = from; key < to; key = addDays(key, schritt)) {
    points.push({ label: key, value: standAm(key) })
  }
  points.push({ label: to, value: standAm(to) })
  return { points, start: points[0].value, end: points[points.length - 1].value }
}
