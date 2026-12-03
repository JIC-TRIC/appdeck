import { useMemo, useState } from 'react'
import EntryRow from './EntryRow'
import { Bars, LabelledBars, Line } from '../charts'
import {
  breakdown,
  entryFlow,
  noteGroups,
  projection,
  seriesForPeriod,
  spendFreeDays,
  totalsInRange,
  usualByBucket,
  wealthSeries,
  weekdayProfile,
  type SeriesPoint,
} from '../calc'
import { Empty, Money, PeriodBar, Screen, Segmented } from '../ui'
import { Glyph, IconRight } from '../icons'
import { COLOR_OTHER } from '../data'
import { WEEKDAYS, formatCent, formatDate, parseKey, periodRange, shiftPeriod, todayKey } from '../util'
import { betragOderMaske } from '../diskret'
import { sortedEntries } from '../kontorStore'
import type { CategoryKind, KontorCtx, PeriodKind, ViewProps } from '../types'

const ARTEN: { id: CategoryKind; label: string }[] = [
  { id: 'expense', label: 'Ausgaben' },
  { id: 'income', label: 'Einnahmen' },
]

const NOTIZ_SORT: { id: 'betrag' | 'anzahl'; label: string }[] = [
  { id: 'betrag', label: 'Betrag' },
  { id: 'anzahl', label: 'Anzahl' },
]

// "der letzten 3 Monate" - wofuer der Strich auf den Kategorienbalken steht.
const EINHEIT: Partial<Record<PeriodKind, [string, string]>> = {
  week: ['Woche', 'Wochen'],
  month: ['Monat', 'Monate'],
  year: ['Jahr', 'Jahre'],
}

// Wie viel mehr oder weniger als sonst. Solange der Zeitraum laeuft, waere
// ein Prozentvergleich mit ganzen Zeitraeumen schief (am 3. Dezember ist jede
// Kategorie "-90 %") - dann steht nur da, was sonst ueblich ist.
function vergleich(value: number, sonst: number | undefined, laufend: boolean, art: CategoryKind, diskret: KontorCtx['diskret']) {
  if (sonst === undefined) return { text: 'sonst nichts', tone: '' }
  if (laufend) return { text: `sonst Ø ${betragOderMaske(diskret, formatCent(sonst))} €`, tone: '' }
  const delta = (value - sonst) / Math.max(1, sonst)
  if (Math.abs(delta) < 0.1) return { text: 'wie sonst', tone: '' }
  const pct = Math.round(Math.abs(delta) * 100)
  const mehr = delta > 0
  // Mehr ausgeben ist die Warnung, mehr einnehmen die gute Nachricht.
  const schlecht = art === 'expense' ? mehr : !mehr
  return { text: `${mehr ? '+' : '−'}${pct} % ggü. sonst`, tone: schlecht ? 'exp' : 'inc' }
}

function Stats({ ctx }: ViewProps) {
  const { entries, accounts, accById, catById, settings, period, setPeriod, back, push, firstKey, diskret } = ctx
  const countBoundary = settings.countBoundaryTransfers

  const range = useMemo(
    () => periodRange(period.kind, period.anchor, settings.weekStart, firstKey),
    [period, settings.weekStart, firstKey],
  )
  const totals = totalsInRange(entries, range, accById, countBoundary)

  // Der Zeitraum ist derselbe wie in der Uebersicht - hier blaettert man ihn
  // genauso, statt zurueckgehen und dort wechseln zu muessen.
  const move = (dir: number) =>
    setPeriod({ ...period, anchor: shiftPeriod(period.kind, period.anchor, dir, settings.weekStart) })

  const ausgaben = useMemo(
    () => breakdown({ entries, range, kind: 'expense', catById, accById, countBoundary, maxSegments: 99 }),
    [entries, range, catById, accById, countBoundary],
  )

  // Verlauf: auf Wunsch nur eine Kategorie. Gibt es sie im Zeitraum nicht
  // (mehr), zeigt er wieder alles.
  const [filterId, setFilterId] = useState<string | null>(null)
  const filter = filterId ? ausgaben.all.find((s) => s.id === filterId) ?? null : null

  const series = useMemo(
    () =>
      seriesForPeriod({
        entries,
        kind: period.kind,
        range,
        accById,
        countBoundary,
        firstKey,
        bucket: filter?.id ?? null,
      }),
    [entries, period.kind, range, accById, countBoundary, firstKey, filter],
  )

  // Angetippter Balken; was dahinter steckt, steht direkt darunter.
  const [gewaehlt, setGewaehlt] = useState<string | null>(null)
  const punkt = gewaehlt ? series.points.find((p) => p.key === gewaehlt) ?? null : null

  const free = spendFreeDays(entries, range, accById, countBoundary, firstKey)
  const proj = projection(totals.exp, range, firstKey)
  const savings = totals.inc > 0 ? totals.diff / totals.inc : null
  const avgPerDay = free.total ? Math.round(totals.exp / free.total) : 0
  const reiheSumme = series.points.reduce((s, p) => s + p.exp, 0)
  const spitze = series.points.reduce((m, p) => Math.max(m, p.exp), 0)
  const incomeDays = new Set(
    entries
      .filter((e) => e.type === 'income' && (!range.from || (e.date >= range.from && e.date <= (range.to as string))))
      .map((e) => e.date),
  ).size

  // Laeuft der Zeitraum noch? Dann sind Durchschnitt und ausgabenfreie Tage
  // "bis heute" gezaehlt.
  const laufend = !range.to || range.to >= todayKey()
  const ganz = period.kind === 'week' ? 'die ganze Woche' : period.kind === 'year' ? 'das ganze Jahr' : 'den ganzen Monat'
  // Durchschnitt fuer die gestrichelte Linie: pro Tag, in Jahr und Gesamt pro
  // Monat (ohne die kommenden).
  const vergangen = series.points.filter((p) =>
    series.perMonth ? p.key <= todayKey().slice(0, 7) : p.key <= todayKey(),
  )
  const avgBalken = vergangen.length ? Math.round(vergangen.reduce((sum, p) => sum + p.exp, 0) / vergangen.length) : null

  // ---------- Kategorien ----------
  const [art, setArt] = useState<CategoryKind>('expense')
  const kats = useMemo(
    () =>
      art === 'expense'
        ? ausgaben
        : breakdown({ entries, range, kind: 'income', catById, accById, countBoundary, maxSegments: 99 }),
    [art, ausgaben, entries, range, catById, accById, countBoundary],
  )
  const sonst = useMemo(
    () =>
      usualByBucket({
        entries,
        kind: period.kind,
        anchor: period.anchor,
        weekStart: settings.weekStart,
        firstKey,
        accById,
        countBoundary,
        flowKind: art,
      }),
    [entries, period, settings.weekStart, firstKey, accById, countBoundary, art],
  )
  const [alleKategorien, setAlleKategorien] = useState(false)
  const kategorien = alleKategorien ? kats.all : kats.all.slice(0, 6)
  // Die Skala reicht auch fuer den Strich "sonst", sonst ragt er hinaus.
  const maxTop = Math.max(
    kats.all[0]?.value ?? 0,
    ...kategorien.map((s) => sonst?.avg.get(s.id) ?? 0),
  )
  const mitBudget = period.kind === 'month' && art === 'expense'

  // ---------- Wofuer genau ----------
  const notizen = useMemo(
    () => noteGroups({ entries, range, flowKind: 'expense', accById, countBoundary }),
    [entries, range, accById, countBoundary],
  )
  // Nach Betrag stehen oben die grossen Einzelposten, nach Anzahl das, was
  // sich laeppert - der Doener, der Baecker.
  const [notizSort, setNotizSort] = useState<'betrag' | 'anzahl'>('betrag')
  const notizenSortiert = useMemo(
    () => (notizSort === 'betrag' ? notizen : [...notizen].sort((a, b) => b.count - a.count || b.value - a.value)),
    [notizen, notizSort],
  )
  const [alleNotizen, setAlleNotizen] = useState(false)
  const notizenGezeigt = alleNotizen ? notizenSortiert.slice(0, 20) : notizenSortiert.slice(0, 5)

  // Wochentage erst ab Monat: in einer Woche ist jeder Tag nur einmal da -
  // das zeigt schon "Ausgaben pro Tag".
  const profil = useMemo(
    () =>
      period.kind === 'day' || period.kind === 'week'
        ? null
        : weekdayProfile(entries, range, accById, countBoundary, firstKey, settings.weekStart),
    [period.kind, entries, range, accById, countBoundary, firstKey, settings.weekStart],
  )
  const profilMax = profil ? profil.reduce((m, t, i) => (t.value > profil[m].value ? i : m), 0) : -1
  const profilTop = profil && profil[profilMax].value > 0 ? profil[profilMax] : null

  const vermoegen = useMemo(() => wealthSeries(entries, accounts, range, firstKey), [entries, accounts, range, firstKey])
  const ausserhalb = accounts.filter((a) => !a.includeInTotal && !a.archived).map((a) => a.name)

  const firstDay = series.points[0]
  const lastDay = series.points[series.points.length - 1]
  // "heute" steht unter seinem Balken, nicht einfach in der Mitte. Liegt der
  // Tag am Rand, ersetzt er die Beschriftung dort, statt sie zu ueberdecken.
  const heuteIndex = series.perMonth ? -1 : series.points.findIndex((p) => p.key === todayKey())
  const heuteAnteil = heuteIndex < 0 ? null : ((heuteIndex + 0.5) / series.points.length) * 100
  const heuteLinks = heuteAnteil !== null && heuteAnteil < 16
  const heuteRechts = heuteAnteil !== null && heuteAnteil > 84

  const tage = (n: number) => `${n} ${n === 1 ? 'Tag' : 'Tage'}`
  const einheit = EINHEIT[period.kind]

  return (
    <Screen
      title="Statistik"
      onBack={back}
      // Der Zeitraum steht fest unter dem Titel - wer unten bei den
      // Kategorien ist, soll nicht erst hochscrollen muessen, um zu blaettern.
      kopf={
        <PeriodBar
          range={range}
          gesamt={period.kind === 'all'}
          onPrev={() => move(-1)}
          onNext={() => move(1)}
          onOpen={() => push({ name: 'period', sheet: true })}
        />
      }
    >
      {totals.count === 0 ? (
        <Empty title="Keine Buchungen in diesem Zeitraum" />
      ) : (
        <>
          {/* Auf einen Blick: die vier Zahlen, die man meistens sucht. */}
          <div className="k-kpi4">
            <div className="k-card k-kpi4-tile">
              <div className="k-kpi4-l">Sparquote</div>
              <div className={`k-kpi4-v${savings === null ? '' : savings >= 0 ? ' inc' : ' exp'}`}>
                {savings === null ? '–' : `${(savings * 100).toFixed(1).replace('-', '−').replace('.', ',')} %`}
              </div>
              <span className="k-track mini">
                <span
                  className="k-track-fill"
                  style={{ width: `${Math.max(0, Math.min(100, (savings ?? 0) * 100))}%`, background: 'var(--inc)' }}
                />
              </span>
              <div className="k-kpi4-s">
                <Money cent={Math.abs(totals.diff)} /> € {totals.diff < 0 ? 'mehr ausgegeben' : 'übrig'}
              </div>
            </div>
            <div className="k-card k-kpi4-tile">
              <div className="k-kpi4-l">Ø pro Tag</div>
              <div className="k-kpi4-v"><Money cent={avgPerDay} /> <span className="k-cur">€</span></div>
              <div className="k-kpi4-s">{tage(free.total)}{laufend ? ' bis heute' : ''}</div>
            </div>
            <div className="k-card k-kpi4-tile">
              <div className="k-kpi4-l">Hochrechnung</div>
              <div className="k-kpi4-v">
                {proj === null
                  ? '–'
                  : `~${betragOderMaske(diskret, Math.round(proj / 100).toLocaleString('de-DE'))} €`}
              </div>
              <div className="k-kpi4-s">{proj === null ? '' : `für ${ganz}`}</div>
            </div>
            <div className="k-card k-kpi4-tile">
              <div className="k-kpi4-l">Ohne Ausgaben</div>
              <div className="k-kpi4-v">{tage(free.free)}</div>
              <div className="k-kpi4-s">von {free.total}{laufend ? ' bisher' : ''}</div>
            </div>
          </div>

          {/* Verlauf: wann das Geld wegging. Antippen zeigt, wofuer. */}
          <div className="k-card k-pad16">
            <div className="k-row-base">
              <span className="k-label grow">
                {filter ? filter.name : 'Ausgaben'} pro {series.perMonth ? 'Monat' : 'Tag'}
              </span>
              <span className="k-small-num muted">
                {filter ? <><Money cent={reiheSumme} /> € · </> : null}Spitze {betragOderMaske(diskret, formatCent(spitze))} €
              </span>
            </div>
            {ausgaben.all.length > 1 ? (
              <div className="k-chips k-verlauf-filter" role="group" aria-label="Verlauf zeigen">
                <button
                  type="button"
                  className={`k-chip small${filter ? '' : ' on'}`}
                  aria-pressed={!filter}
                  onClick={() => setFilterId(null)}
                >
                  Alle
                </button>
                {ausgaben.all.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className={`k-chip small${filter?.id === s.id ? ' on' : ''}`}
                    aria-pressed={filter?.id === s.id}
                    style={filter?.id === s.id ? { background: s.color, borderColor: s.color } : undefined}
                    onClick={() => setFilterId(filter?.id === s.id ? null : s.id)}
                  >
                    <span className="k-chip-dot" style={{ background: filter?.id === s.id ? '#fff' : s.color }} />
                    {s.name}
                  </button>
                ))}
              </div>
            ) : null}
            <Bars
              points={series.points}
              avg={avgBalken}
              color={filter?.color}
              selected={punkt?.key ?? null}
              onSelect={setGewaehlt}
            />
            <div className="k-axis">
              <span style={heuteLinks ? { visibility: 'hidden' } : undefined}>
                {series.perMonth ? firstDay?.label : `${firstDay?.label}.`}
              </span>
              {heuteAnteil !== null ? (
                <span
                  className={`strong k-axis-heute${heuteLinks ? ' links' : heuteRechts ? ' rechts' : ''}`}
                  style={heuteLinks || heuteRechts ? undefined : { left: `${heuteAnteil}%` }}
                >
                  heute, {parseKey(todayKey()).getDate()}.
                </span>
              ) : null}
              <span style={heuteRechts ? { visibility: 'hidden' } : undefined}>
                {series.perMonth ? lastDay?.label : `${lastDay?.label}.`}
              </span>
            </div>
            {punkt ? (
              <VerlaufDetail
                ctx={ctx}
                punkt={punkt}
                perMonth={series.perMonth}
                bucket={filter?.id ?? null}
                onClose={() => setGewaehlt(null)}
              />
            ) : (
              <div className="k-chart-hint">Balken antippen zeigt, was dahinter steckt</div>
            )}
            {filter ? null : (
              <div className="k-inc-row">
                <span className="k-dot" style={{ background: 'var(--inc)' }} />
                <span className="grow">
                  Einnahmen {incomeDays > 0 ? `an ${incomeDays} ${incomeDays === 1 ? 'Tag' : 'Tagen'}` : 'keine'}
                </span>
                <span className="k-small-num strong inc"><Money cent={totals.inc} /> €</span>
              </div>
            )}
          </div>

          {/* Kategorien: wohin es ging, und ob das mehr ist als sonst. */}
          <div className="k-card k-pad16">
            <div className="k-row-base k-kat-head">
              <span className="k-label grow">Kategorien</span>
              <span className="k-mini-seg-wrap">
                <Segmented options={ARTEN} value={art} onChange={(a) => { setArt(a); setAlleKategorien(false) }} />
              </span>
            </div>
            {kats.all.length === 0 ? (
              <div className="k-list-empty flush">
                {art === 'expense' ? 'Keine Ausgaben' : 'Keine Einnahmen'} in diesem Zeitraum.
              </div>
            ) : (
              <>
                <div className="k-catstat-list">
                  {kategorien.map((s) => {
                    const budget = mitBudget ? catById[s.id]?.budgetCent ?? null : null
                    const anteil = kats.total ? s.value / kats.total : 0
                    const quote = budget ? Math.round((s.value / budget) * 100) : null
                    const ueblich = sonst?.avg.get(s.id)
                    const v = sonst ? vergleich(s.value, ueblich, laufend, art, diskret) : null
                    return (
                      <button
                        key={s.id}
                        type="button"
                        className="k-catstat"
                        onClick={() => push({ name: 'categoryDetail', segment: { ...s, share: anteil }, kind: art })}
                      >
                        <span className="k-cat-row-av" style={{ color: s.color, background: `${s.color}1F` }}>
                          <Glyph name={s.icon} />
                        </span>
                        <span className="k-catstat-mid">
                          <span className="k-catstat-top">
                            <span className="k-catstat-name">{s.name}</span>
                            <span className="k-catstat-val"><Money cent={s.value} /></span>
                          </span>
                          <span className="k-catstat-bar">
                            <span style={{ width: `${maxTop ? (s.value / maxTop) * 100 : 0}%`, background: s.color }} />
                            {/* Strich = was sonst ueblich ist (oder das Budget). */}
                            {quote === null && ueblich ? (
                              <i className="sonst" style={{ left: `${Math.min(100, (ueblich / maxTop) * 100)}%` }} />
                            ) : null}
                            {budget ? <i style={{ left: `${Math.min(100, (budget / maxTop) * 100)}%` }} /> : null}
                          </span>
                          <span className="k-catstat-note">
                            <span className={quote !== null && quote > 100 ? 'exp' : undefined}>
                              {quote !== null ? `${quote} % vom Budget` : `${Math.max(1, Math.round(anteil * 100))} %`}
                            </span>
                            {v && quote === null ? <span className={v.tone}> · {v.text}</span> : null}
                          </span>
                        </span>
                      </button>
                    )
                  })}
                </div>
                <div className="k-row-base k-kat-foot">
                  {kats.all.length > 6 ? (
                    <button type="button" className="k-textlink left" onClick={() => setAlleKategorien((a) => !a)}>
                      {alleKategorien ? 'Weniger zeigen' : `Alle ${kats.all.length} Kategorien`}
                      {alleKategorien ? null : <span className="k-textlink-ic"><IconRight /></span>}
                    </button>
                  ) : <span />}
                  {sonst && einheit ? (
                    <span className="k-kat-legende">
                      <i /> Ø {sonst.periods === 1 ? `letzter ${einheit[0]}` : `letzte ${sonst.periods} ${einheit[1]}`}
                    </span>
                  ) : null}
                </div>
              </>
            )}
          </div>

          {/* Wofuer genau: dieselbe Notiz zusammengezaehlt. Die Kategorie sagt
              "Essen gehen", hier steht, dass es sechsmal Bizim war. */}
          {notizen.length > 1 ? (
            <div className="k-card k-pad16">
              <div className="k-row-base k-kat-head">
                <span className="k-label grow">Wofür genau</span>
                <span className="k-mini-seg-wrap">
                  <Segmented options={NOTIZ_SORT} value={notizSort} onChange={setNotizSort} />
                </span>
              </div>
              <div className="k-catstat-list">
                {notizenGezeigt.map((g) => {
                  const cat = g.bucket ? catById[g.bucket] : undefined
                  const farbe = cat?.color ?? COLOR_OTHER
                  return (
                    <button
                      key={g.key}
                      type="button"
                      className="k-catstat k-note-row"
                      onClick={() => push({ name: 'entries', query: g.label })}
                    >
                      <span className="k-cat-row-av" style={{ color: farbe, background: `${farbe}1F` }}>
                        <Glyph name={cat?.icon ?? 'dots'} />
                      </span>
                      <span className="k-catstat-mid">
                        <span className="k-catstat-top">
                          <span className="k-catstat-name">{g.label}</span>
                          <span className="k-catstat-val"><Money cent={g.value} /></span>
                        </span>
                        <span className="k-catstat-note">
                          {g.count}× {g.count > 1 ? <>· Ø <Money cent={Math.round(g.value / g.count)} /> €</> : null}
                          {cat ? ` · ${cat.name}` : ''}
                        </span>
                      </span>
                    </button>
                  )
                })}
              </div>
              {notizen.length > 5 ? (
                <button type="button" className="k-textlink left" onClick={() => setAlleNotizen((a) => !a)}>
                  {alleNotizen ? 'Weniger zeigen' : `Mehr zeigen (${Math.min(20, notizen.length)})`}
                  {alleNotizen ? null : <span className="k-textlink-ic"><IconRight /></span>}
                </button>
              ) : null}
            </div>
          ) : null}

          {profil ? (
            <div className="k-card k-pad16">
              <div className="k-row-base">
                <span className="k-label grow">Typischer Tag (in €)</span>
                <span className="k-small-num muted">
                  {profilTop ? `am meisten ${WEEKDAYS[profilTop.weekday].toLowerCase()}s` : 'kein Muster'}
                </span>
              </div>
              <LabelledBars
                points={profil}
                color="var(--exp)"
                highlight={profilTop ? profilMax : -1}
                detail={(i) => {
                  const t = profil[i]
                  const name = WEEKDAYS[t.weekday]
                  return (
                    <>
                      <strong>Typischer {name}: <Money cent={t.value} /> €</strong>
                      <span>
                        an {t.spendDays} von {t.days} {t.days === 1 ? name : `${name}en`} etwas ausgegeben · zusammen{' '}
                        <Money cent={t.sum} /> €
                      </span>
                    </>
                  )
                }}
              />
            </div>
          ) : null}

          {vermoegen && vermoegen.points.length > 1 ? (
            <div className="k-card k-pad16">
              <div className="k-row-base">
                <span className="k-label grow">Vermögen · alle Konten</span>
                <span className={`k-small-num strong ${vermoegen.end - vermoegen.start >= 0 ? 'inc' : 'exp'}`}>
                  <Money cent={vermoegen.end - vermoegen.start} sign="auto" />
                </span>
              </div>
              <div className="k-big-num">
                <Money cent={vermoegen.end} /> <span className="k-cur">€</span>
              </div>
              <Line points={vermoegen.points} color="var(--neutral)" />
              <div className="k-meta tight">
                Stand {formatDate(vermoegen.points[vermoegen.points.length - 1].label)}
                {ausserhalb.length
                  ? ` · inklusive ${ausserhalb.join(', ')} (nicht in der Gesamtbalance)`
                  : ''}
              </div>
            </div>
          ) : null}
        </>
      )}
    </Screen>
  )
}

// Was hinter einem Balken steckt: an einem Tag die Buchungen selbst, in einem
// Monat die Kategorien - und ein Weg, den Monat ganz anzusehen.
function VerlaufDetail({
  ctx,
  punkt,
  perMonth,
  bucket,
  onClose,
}: {
  ctx: KontorCtx
  punkt: SeriesPoint
  perMonth: boolean
  bucket: string | null
  onClose: () => void
}) {
  const { entries, accById, catById, settings, setPeriod, push } = ctx
  const countBoundary = settings.countBoundaryTransfers
  const monat = perMonth ? { from: `${punkt.key}-01`, to: periodRange('month', `${punkt.key}-01`).to as string } : null

  // Im Monat ohne Filter: die Kategorien. Sonst (Tag, oder Monat einer
  // Kategorie): die Buchungen selbst.
  const kategorien = useMemo(
    () =>
      monat && !bucket
        ? breakdown({ entries, range: monat, kind: 'expense', catById, accById, countBoundary, maxSegments: 99 })
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entries, punkt.key, bucket, catById, accById, countBoundary],
  )
  const buchungen = useMemo(() => {
    if (kategorien) return []
    return sortedEntries(entries).filter((e) => {
      if (monat ? e.date < monat.from || e.date > monat.to : e.date !== punkt.key) return false
      const f = entryFlow(e, accById, countBoundary)
      if (bucket) return f.bucket === bucket && f.exp > 0
      return f.exp > 0 || f.inc > 0
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kategorien, entries, punkt.key, bucket, accById, countBoundary])
  const [alle, setAlle] = useState(false)
  const gezeigt = alle ? buchungen : buchungen.slice(0, 8)

  const monatAnsehen = () => setPeriod({ kind: 'month', anchor: `${punkt.key}-01` })

  return (
    <div className="k-verlauf-detail">
      <div className="k-verlauf-detail-head">
        <span className="grow">
          <span className="k-verlauf-detail-t">{punkt.full}</span>
          <span className="k-verlauf-detail-s">
            {punkt.exp ? <><Money cent={punkt.exp} /> € ausgegeben</> : 'nichts ausgegeben'}
            {!bucket && punkt.inc ? <> · <span className="inc">+<Money cent={punkt.inc} /> €</span></> : null}
          </span>
        </span>
        <button type="button" className="k-chip small solid" onClick={onClose}>
          Schließen
        </button>
      </div>

      {kategorien ? (
        kategorien.all.length ? (
          <div className="k-mini-rows">
            {kategorien.all.slice(0, 6).map((s) => (
              <button
                key={s.id}
                type="button"
                className="k-mini-row"
                onClick={() => {
                  monatAnsehen()
                  push({ name: 'categoryDetail', segment: { ...s, share: s.value / kategorien.total }, kind: 'expense' })
                }}
              >
                <span className="k-mini-row-ic" style={{ color: s.color }}><Glyph name={s.icon} /></span>
                <span className="grow k-mini-row-name">{s.name}</span>
                <span className="k-mini-row-pct">{Math.max(1, Math.round((s.value / kategorien.total) * 100))} %</span>
                <span className="k-mini-row-val"><Money cent={s.value} /></span>
              </button>
            ))}
          </div>
        ) : null
      ) : gezeigt.length ? (
        <div className="k-list k-verlauf-list">
          {gezeigt.map((e) => (
            <EntryRow
              key={e.id}
              entry={e}
              catById={catById}
              accById={accById}
              showDate={perMonth}
              onClick={() => push({ name: 'entry', entryId: e.id })}
            />
          ))}
        </div>
      ) : null}

      {buchungen.length > 8 ? (
        <button type="button" className="k-textlink left" onClick={() => setAlle((a) => !a)}>
          {alle ? 'Weniger zeigen' : `Alle ${buchungen.length} Buchungen`}
        </button>
      ) : null}
      {perMonth ? (
        <button type="button" className="k-textlink left" onClick={monatAnsehen}>
          {formatMonat(punkt.key)} ansehen <span className="k-textlink-ic"><IconRight /></span>
        </button>
      ) : null}
    </div>
  )
}

function formatMonat(key: string) {
  const d = parseKey(`${key}-01`)
  return d.toLocaleDateString('de-DE', { month: 'long' })
}

export default Stats
