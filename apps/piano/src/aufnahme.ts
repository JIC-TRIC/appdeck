// Aufnahme beim Ueben: was sich ohne Mikrofon rechnen laesst. Das Aufnehmen
// selbst steckt in useAufnahme.ts.

/** In dieser Reihenfolge: AAC im MP4 kann das iPhone, Opus/WebM die anderen. */
export const FORMATE = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus'] as const

/** Erstes Format, das der Browser aufnehmen kann - sonst entscheidet er selbst. */
export function waehleFormat(kann: (typ: string) => boolean): string | undefined {
  return FORMATE.find((t) => {
    try {
      return kann(t)
    } catch {
      return false
    }
  })
}

/** Grundtyp ohne Codec-Angabe: "audio/mp4;codecs=…" -> "audio/mp4" */
export function grundTyp(mime: string) {
  return mime.split(';')[0].trim().toLowerCase()
}

/** Dateiendung aus dem tatsaechlichen Format der Aufnahme. */
export function endung(mime: string) {
  const t = grundTyp(mime)
  if (t.includes('webm')) return 'webm'
  if (t.includes('ogg')) return 'ogg'
  if (t.includes('wav')) return 'wav'
  return 'm4a'
}

const zwei = (n: number) => String(n).padStart(2, '0')

/**
 * "<Stueck>_<JJJJ-MM-TT_HH-MM>.<endung>". Umlaute bleiben, raus muss nur, was
 * in Dateinamen nicht geht (/ \ : * ? " < > | und Steuerzeichen).
 */
export function dateiname(titel: string, ext: string, d: Date) {
  const name =
    titel
      .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^\.+/, '')
      .slice(0, 60)
      .trim() || 'Aufnahme'
  const stempel = `${d.getFullYear()}-${zwei(d.getMonth() + 1)}-${zwei(d.getDate())}_${zwei(d.getHours())}-${zwei(d.getMinutes())}`
  return `${name}_${stempel}.${ext}`
}

/** Meldung, wenn das Mikrofon nicht startet - auf Deutsch, mit dem Weg zur Freigabe. */
export function mikrofonFehler(err: unknown) {
  const name = err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Kein Zugriff aufs Mikrofon. Piano neu öffnen und bei der Frage „Erlauben“ tippen. Kommt keine Frage: iPhone-Einstellungen → Apps → Safari → Mikrofon → „Fragen“.'
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'Kein Mikrofon gefunden.'
  if (name === 'NotReadableError' || name === 'AbortError') {
    return 'Das Mikrofon ist gerade belegt, etwa durch einen Anruf oder eine andere App.'
  }
  return 'Das Mikrofon ließ sich nicht starten.'
}
