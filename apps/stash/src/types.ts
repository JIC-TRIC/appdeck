// Datenmodell von Stash. Regeln und Gruende: konzept.md.

/** Ein abgelegter Gedanke. Titel oder Text darf leer sein, aber nicht beides. */
export interface Notiz {
  id: string
  /** Eine Zeile, getrimmt - meist der Projektname. */
  titel: string
  /** Beliebig viele Zeilen, vorn und hinten getrimmt. */
  text: string
  /** Zeitpunkt des Ablegens (ms) */
  erstellt: number
}

/** Was gerade im Formular steht - uebersteht das Schliessen der App. */
export interface Entwurf {
  titel: string
  text: string
}

/** Der zuletzt geleerte Stapel, damit er sich einmal zurueckholen laesst. */
export interface Geleert {
  /** Zeitpunkt des Leerens (ms) */
  am: number
  notizen: Notiz[]
}

/** Wohin „Senden“ geht: ein privates GitHub-Repo und ein Token, der nur dort schreiben darf. */
export interface Inbox {
  /** „besitzer/name“ */
  repo: string
  token: string
}

/**
 * Was die Routine zu einem Auftrag zurueckmeldet (ergebnis/<name> im Inbox-Repo):
 * umgesetzt und veroeffentlicht, eine Rueckfrage statt einer Aenderung, nur auf
 * einem Branch (braucht den Laptop), fehlgeschlagen oder - beim Zuruecknehmen -
 * zurueckgenommen.
 */
export type Status = 'umgesetzt' | 'rueckfrage' | 'branch' | 'fehler' | 'zurueckgenommen'

export interface Rueckmeldung {
  status: Status
  /** Ein bis drei Saetze: was sich aendert, oder die Rueckfrage */
  text: string
  /** Commits in appdeck, die zum Zuruecknehmen gebraucht werden */
  commits: string[]
  branch: string | null
}

/** Eine Notiz, die per „Direkt umsetzen“ als Auftrag rausging. */
export interface Auftrag {
  /** Dateiname in auftrag/ und ergebnis/, z. B. „2026-11-26-1432-x7k2.json“ */
  name: string
  titel: string
  text: string
  /** Zeitpunkt des Sendens (ms) */
  gesendet: number
  rueckmeldung: Rueckmeldung | null
  /** Zuruecknehmen ist ein eigener Auftrag mit eigener Rueckmeldung. */
  zurueck: { name: string; gesendet: number; rueckmeldung: Rueckmeldung | null } | null
}

/** Seiten ueber der Startseite (Schreiben). */
export type View = { name: 'stapel' }
