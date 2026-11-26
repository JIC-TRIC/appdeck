/*
 * Direkt umsetzen: Eine einzelne Notiz geht als Auftrag in den Ordner auftrag/
 * des Inbox-Repos. Dort startet eine GitHub Action eine Claude-Code-Routine,
 * die den Auftrag in appdeck umsetzt, testet und veroeffentlicht und das
 * Ergebnis unter ergebnis/<derselbe Name> ablegt. Stash fragt es dort ab.
 * Zuruecknehmen ist ein zweiter Auftrag derselben Art.
 *
 *   auftrag/2026-11-26-1432-x7k2.json
 *     { "gesendet", "art": "umsetzen", "notiz": { "id", "titel", "text", "erstellt" } }
 *     { "gesendet", "art": "rueckgaengig", "bezug": "<name>", "commits": ["<sha>", ...] }
 *   ergebnis/2026-11-26-1432-x7k2.json
 *     { "status", "text", "commits": [...], "branch": null, "fertig" }
 *
 * Ablauf und Regeln der Routine: UMSETZEN.md im Inbox-Repo. Getestet in umsetzen.test.ts.
 */
import { anfrage, ausBase64, dateiName, isoLokal, legeAn, type Ergebnis, type Fetch } from './senden'
import type { Inbox, Notiz, Rueckmeldung, Status } from './types'

const STATUS: readonly Status[] = ['umgesetzt', 'rueckfrage', 'branch', 'fehler', 'zurueckgenommen']

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {})

/** Name und Inhalt eines Auftrags, eine Notiz umzusetzen. */
export function umsetzenDatei(notiz: Notiz, jetzt = Date.now(), zufall = Math.random) {
  const name = dateiName(jetzt, zufall)
  const inhalt = {
    gesendet: isoLokal(jetzt),
    art: 'umsetzen',
    notiz: { id: notiz.id, titel: notiz.titel, text: notiz.text, erstellt: isoLokal(notiz.erstellt) },
  }
  return { name, inhalt: `${JSON.stringify(inhalt, null, 2)}\n` }
}

/** Name und Inhalt eines Auftrags, einen umgesetzten wieder zurueckzunehmen. */
export function rueckgaengigDatei(bezug: string, commits: string[], jetzt = Date.now(), zufall = Math.random) {
  const name = dateiName(jetzt, zufall)
  const inhalt = { gesendet: isoLokal(jetzt), art: 'rueckgaengig', bezug, commits }
  return { name, inhalt: `${JSON.stringify(inhalt, null, 2)}\n` }
}

/** Was die Routine zurueckschreibt - geprueft, Unbekanntes faellt weg. */
export function normalisiereRueckmeldung(raw: unknown): Rueckmeldung | null {
  const r = obj(raw)
  const status = STATUS.find((s) => s === r.status)
  if (!status) return null
  const commits = Array.isArray(r.commits)
    ? r.commits
        // auch { sha, zeile } statt nur der sha
        .map((c) => (typeof c === 'string' ? c : obj(c).sha))
        .filter((c): c is string => typeof c === 'string' && /^[0-9a-f]{7,40}$/i.test(c))
    : []
  return {
    status,
    text: typeof r.text === 'string' ? r.text.trim() : '',
    commits,
    branch: typeof r.branch === 'string' && r.branch.trim() ? r.branch.trim() : null,
  }
}

// Die Datei ist da, aber kaputt: dann ist die Routine fertig, nur nicht lesbar -
// sonst stuende der Auftrag fuer immer auf „laeuft“.
const UNLESBAR: Rueckmeldung = { status: 'fehler', text: 'Die Rückmeldung ist nicht lesbar.', commits: [], branch: null }

export async function beauftrage(
  inbox: Inbox,
  datei: { name: string; inhalt: string },
  message: string,
  f: Fetch = fetch,
): Promise<Ergebnis> {
  return legeAn(inbox, `auftrag/${datei.name}`, datei.inhalt, message, f)
}

/**
 * Liegt die Rueckmeldung schon da? null, solange die Routine noch arbeitet
 * (oder noch gar nicht lief). Bei einem Fehler: nicht ok mit Meldung.
 */
export async function holeRueckmeldung(
  inbox: Inbox,
  name: string,
  f: Fetch = fetch,
): Promise<{ ok: true; rueckmeldung: Rueckmeldung | null } | { ok: false; meldung: string }> {
  const r = await anfrage(inbox, `/contents/ergebnis/${name}`, { method: 'GET' }, f)
  if (!r.ok) return r.status === 404 ? { ok: true, rueckmeldung: null } : { ok: false, meldung: r.meldung }
  try {
    const datei = obj(await r.antwort.json())
    const json = JSON.parse(ausBase64(typeof datei.content === 'string' ? datei.content : ''))
    return { ok: true, rueckmeldung: normalisiereRueckmeldung(json) ?? UNLESBAR }
  } catch {
    return { ok: true, rueckmeldung: UNLESBAR }
  }
}
