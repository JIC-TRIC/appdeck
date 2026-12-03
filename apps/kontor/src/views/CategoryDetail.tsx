import { useMemo, useState } from 'react'
import EntryRow from './EntryRow'
import { LabelledBars } from '../charts'
import { categoryTimeline, entryFlow, noteGroups, timelineAverage, totalsInRange } from '../calc'
import { Glyph, IconPencil, IconRight } from '../icons'
import { Money, PeriodBar, Screen } from '../ui'
import { ID_OTHER, ID_TRANSFER } from '../data'
import { formatCent, formatDate, inRange, periodRange, shiftPeriod } from '../util'
import { betragOderMaske } from '../diskret'
import { sortedEntries } from '../kontorStore'
import type { CategoryKind, KontorCtx, PeriodKind, Segment, ViewProps } from '../types'

// "pro Monat" - wie der Durchschnitt im Verlauf heisst - und "aus 3 ganz
// erfassten Monaten".
const PRO: Record<PeriodKind, string> = { day: 'Tag', week: 'Woche', month: 'Monat', year: 'Jahr', all: 'Monat' }
const AUS: Record<PeriodKind, string> = { day: 'Tagen', week: 'Wochen', month: 'Monaten', year: 'Jahren', all: 'Monaten' }
const WECHSEL: Record<PeriodKind, string> = {
  day: 'Antippen wechselt den Tag',
  week: 'Antippen wechselt die Woche',
  month: 'Antippen wechselt den Monat',
  year: 'Antippen wechselt das Jahr',
  all: 'Antippen öffnet den Monat',
}

// Ohne Segment gibt es nichts zu zeigen - aussen nur die Pruefung, damit die
// Hooks innen nicht bedingt laufen.
function CategoryDetail({ ctx, view }: ViewProps) {
  if (!view.segment) {
    return (
      <Screen title="Kategorie" onBack={ctx.back}>
        <div className="k-meta">Diese Kategorie gibt es nicht mehr.</div>
      </Screen>
    )
  }
  return <CategoryDetailInner ctx={ctx} seg={view.segment} kind={view.kind ?? 'expense'} />
}

function CategoryDetailInner({ ctx, seg, kind }: { ctx: KontorCtx; seg: Segment; kind: CategoryKind }) {
  const { entries, accById, catById, categories, settings, period, setPeriod, back, push, firstKey, diskret } = ctx
  const countBoundary = settings.countBoundaryTransfers
  const isGroup = seg.id === ID_OTHER
  const isTransfer = seg.id === ID_TRANSFER
  const category = categories.find((c) => c.id === seg.id) ?? null
  // Name, Farbe und Symbol aus der Kategorie selbst - das Segment ist ein
  // Abzug vom Moment des Antippens und kennt eine Umbenennung nicht.
  const look = category ?? seg

  const range = useMemo(
    () => periodRange(period.kind, period.anchor, settings.weekStart, firstKey),
    [period, settings.weekStart, firstKey],
  )
  const move = (dir: number) =>
    setPeriod({ ...period, anchor: shiftPeriod(period.kind, period.anchor, dir, settings.weekStart) })

  const members = useMemo(() => (isGroup ? new Set(seg.members ?? []) : null), [isGroup, seg.members])

  const matching = useMemo(
    () =>
      sortedEntries(entries).filter((e) => {
        if (!inRange(e.date, range)) return false
        const f = entryFlow(e, accById, countBoundary)
        if (!f.bucket) return false
        if (kind === 'expense' ? !f.exp : !f.inc) return false
        return members ? members.has(f.bucket) : f.bucket === seg.id
      }),
    [entries, range, accById, countBoundary, seg.id, kind, members],
  )

  // Betrag und Anteil frisch aus den Buchungen: nach dem Bearbeiten einer
  // Buchung aus der Liste unten stimmt der Kopf sonst nicht mehr, und beim
  // Blaettern muss er ohnehin neu gerechnet werden.
  const flow = (e: (typeof matching)[number]) => {
    const f = entryFlow(e, accById, countBoundary)
    return kind === 'expense' ? f.exp : f.inc
  }
  const value = matching.reduce((s, e) => s + flow(e), 0)
  const totals = totalsInRange(entries, range, accById, countBoundary)
  const gesamt = kind === 'expense' ? totals.exp : totals.inc
  const share = gesamt ? value / gesamt : 0

  const timeline = useMemo(() => {
    if (isGroup) return null
    return categoryTimeline({
      entries,
      bucket: seg.id,
      flowKind: kind,
      kind: period.kind,
      anchor: period.anchor,
      weekStart: settings.weekStart,
      firstKey,
      accById,
      countBoundary,
    })
  }, [entries, seg.id, kind, period, settings.weekStart, firstKey, accById, countBoundary, isGroup])
  const avg = timeline ? timelineAverage(timeline, firstKey) : null
  const gewaehlt = timeline ? timeline.findIndex((s) => s.selected) : -1

  // Einen Balken antippen heisst: diesen Zeitraum ansehen. "Gesamt" hat keine
  // Teilzeitraeume - dort fuehrt der Balken in den Monat.
  const pick = (i: number) => {
    const s = timeline?.[i]
    if (!s) return
    setPeriod(period.kind === 'all' ? { kind: 'month', anchor: s.key } : { ...period, anchor: s.key })
  }

  const notizen = useMemo(
    () =>
      isGroup
        ? []
        : noteGroups({ entries, range, flowKind: kind, accById, countBoundary, bucket: seg.id }),
    [isGroup, entries, range, kind, accById, countBoundary, seg.id],
  )
  const [alleNotizen, setAlleNotizen] = useState(false)

  const biggest = matching.reduce((m, e) => Math.max(m, flow(e)), 0)
  const perBuchung = matching.length ? Math.round(value / matching.length) : 0

  const budget = category?.budgetCent ?? null
  const showBudget = !!budget && kind === 'expense' && period.kind === 'month'
  const pct = showBudget ? Math.min(999, Math.round((value / budget) * 100)) : 0

  return (
    <Screen
      title={
        <div className="k-head-with-icon">
          <span style={{ color: look.color }}><Glyph name={look.icon} /></span>
          <span className="k-head-title">{look.name}</span>
        </div>
      }
      onBack={back}
      right={
        category ? (
          <button
            type="button"
            className="k-ic"
            onClick={() => push({ name: 'categoryForm', categoryId: category.id })}
            aria-label="Kategorie bearbeiten"
          >
            <IconPencil />
          </button>
        ) : undefined
      }
      // Blaettern wie in der Statistik - derselbe Zeitraum fuer alle Ansichten.
      // Ein Sammelposten gilt nur fuer den Zeitraum, in dem er entstand.
      kopf={
        isGroup ? undefined : (
          <PeriodBar
            range={range}
            gesamt={period.kind === 'all'}
            onPrev={() => move(-1)}
            onNext={() => move(1)}
            onOpen={() => push({ name: 'period', sheet: true })}
          />
        )
      }
    >
      <div className="k-hero" style={{ color: look.color }}>
        <Money cent={value} />
        <span className="k-hero-cur"> €</span>
      </div>
      <div className="k-hero-sub">
        {Math.round(share * 100)} % {kind === 'expense' ? 'der Ausgaben' : 'der Einnahmen'}
        {isGroup ? ` · ${range.label}` : ''}
      </div>

      {showBudget ? (
        <div className="k-card k-pad16">
          <div className="k-row-base">
            <span className="k-label grow">Monatsbudget</span>
            <span className="k-small-num">
              <Money cent={value} /> / <Money cent={budget} /> €
            </span>
          </div>
          <div className="k-track">
            <span
              className="k-track-fill"
              style={{ width: `${Math.min(100, pct)}%`, background: pct > 100 ? 'var(--exp)' : look.color }}
            />
          </div>
          <div className="k-row-base spread">
            <span className="k-small-num strong">{pct} % genutzt</span>
            <span className="k-small-num muted">
              {budget - value >= 0 ? (
                <><Money cent={budget - value} /> € übrig</>
              ) : (
                <><Money cent={value - budget} /> € über Budget</>
              )}
            </span>
          </div>
        </div>
      ) : null}

      {timeline && timeline.length > 1 ? (
        <div className="k-card k-pad16">
          <div className="k-row-base">
            <span className="k-label grow">Verlauf (in €)</span>
            {avg ? (
              <span className="k-small-num muted">
                Ø {betragOderMaske(diskret, formatCent(avg.avg))} € pro {PRO[period.kind]}
              </span>
            ) : null}
          </div>
          <LabelledBars
            points={timeline}
            color={look.color}
            highlight={gewaehlt}
            avg={avg?.avg ?? null}
            onPick={pick}
          />
          <div className="k-chart-hint">
            {avg && !avg.vorlaeufig ? `Ø aus ${avg.count} ganzen ${avg.count === 1 ? PRO[period.kind] : AUS[period.kind]} · ` : ''}
            {WECHSEL[period.kind]}
          </div>
        </div>
      ) : null}

      <div className="k-kpis">
        <div className="k-card k-kpi">
          <div className="k-kpi-num">{matching.length}</div>
          <div className="k-kpi-lbl">{matching.length === 1 ? 'Buchung' : 'Buchungen'}</div>
        </div>
        <div className="k-card k-kpi">
          <div className="k-kpi-num">{matching.length ? <Money cent={perBuchung} /> : '–'}</div>
          <div className="k-kpi-lbl">Ø pro Buchung</div>
        </div>
        <div className="k-card k-kpi">
          <div className="k-kpi-num">{matching.length ? <Money cent={biggest} einzel /> : '–'}</div>
          <div className="k-kpi-lbl">größte Buchung</div>
        </div>
      </div>

      {/* Wofuer genau, innerhalb der Kategorie: bei "Essen gehen" steht hier,
          dass es sechsmal Bizim war und viermal Fives. Lauter Einzelstuecke
          wiederholten nur die Liste darunter - dann bleibt die Karte weg. */}
      {notizen.length > 1 && notizen.some((g) => g.count > 1) ? (
        <div className="k-card k-pad16">
          <div className="k-row-base">
            <span className="k-label grow">Wofür genau</span>
            <span className="k-small-num muted">nach Notiz</span>
          </div>
          <div className="k-mini-rows">
            {(alleNotizen ? notizen : notizen.slice(0, 5)).map((g) => (
              <button
                key={g.key}
                type="button"
                className="k-mini-row"
                onClick={() => push({ name: 'entries', query: g.label })}
              >
                <span className="grow k-mini-row-name">{g.label}</span>
                <span className="k-mini-row-pct">{g.count}×</span>
                <span className="k-mini-row-val"><Money cent={g.value} /></span>
                <span className="k-mini-row-chev"><IconRight /></span>
              </button>
            ))}
          </div>
          {notizen.length > 5 ? (
            <button type="button" className="k-textlink left" onClick={() => setAlleNotizen((a) => !a)}>
              {alleNotizen ? 'Weniger zeigen' : `Alle ${notizen.length} zeigen`}
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="k-card k-list-card">
        <div className="k-label k-list-label">Buchungen · {range.label}</div>
        {matching.length === 0 ? (
          <div className="k-list-empty">Keine Buchungen in diesem Zeitraum.</div>
        ) : (
          <div className="k-list">
            {matching.map((e) => (
              <EntryRow
                key={e.id}
                entry={e}
                catById={catById}
                accById={accById}
                showDate
                onClick={() => push({ name: 'entry', entryId: e.id })}
              />
            ))}
          </div>
        )}
      </div>

      {range.from && range.to ? <div className="k-meta">Zeitraum {formatDate(range.from)} – {formatDate(range.to)}</div> : null}
      {isTransfer ? (
        <div className="k-meta">
          Umbuchungen auf Konten außerhalb der Gesamtbalance – sie zählen hier, weil die Einstellung
          „Umbuchungen über die Grenze zählen“ an ist.
        </div>
      ) : null}
    </Screen>
  )
}

export default CategoryDetail
