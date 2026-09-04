import { nameZuMidi, midiZuName } from './notes';
import type { Note } from './harmony';

export interface Stueck {
  titel: string;
  bpm: number;
  noten: Note[];
  /** optionale Guete-Angabe aus der Transkription */
  guete?: Guete;
  /** Pfad zur Originalaufnahme, falls vorhanden */
  audio?: string;
}

export interface Guete {
  /** Anteil der Toene mit lokalem Maximum im CQT-Spektrum */
  lokaleMaxima: number;
  /** Median-Rang der Tonhoehe unter allen Tonhoehen des Moments */
  medianRang: number;
  /** Anteil Sekundschritte - echte Melodie ~0.6, Textur <0.1 */
  sekundAnteil: number;
  /** mittlerer Rasterfehler in Sekunden */
  rasterfehler: number;
  hinweise?: string[];
}

const DAUER_RE = /^([A-H](?:is|es|s|)-?\d+|P|-)(?:\/(\d+)(\.?))?$/i;

/**
 * Kompakte Textnotation -> Notenliste.
 *
 *   "C4/8 D4 E4 F4 G4/4 G4 | P/8 A4/8 ..."
 *
 * Dauer ist klebrig (gilt bis zur naechsten Angabe), Punkt = punktiert,
 * P oder - ist eine Pause, Taktstriche werden ignoriert.
 * Gleichzeitige Toene mit Komma: "C4,E4/4".
 */
export function textZuNoten(text: string, bpm = 120): Note[] {
  const viertel = 60 / bpm;
  const noten: Note[] = [];
  let t = 0;
  let dauerWert = 4;
  let punktiert = false;

  for (const roh of text.split(/[\s|]+/)) {
    const token = roh.trim();
    if (!token) continue;
    const teile = token.split(',');
    let laenge = 0;
    const gleichzeitig: number[] = [];

    for (const teil of teile) {
      const m = DAUER_RE.exec(teil);
      if (!m) throw new Error(`Unlesbarer Notentext: "${teil}"`);
      if (m[2]) {
        dauerWert = parseInt(m[2], 10);
        punktiert = m[3] === '.';
      }
      laenge = viertel * (4 / dauerWert) * (punktiert ? 1.5 : 1);
      const name = m[1];
      if (name !== 'P' && name !== '-') gleichzeitig.push(nameZuMidi(name));
    }

    for (const midi of gleichzeitig) noten.push({ midi, start: t, dur: laenge * 0.98 });
    t += laenge;
  }
  return noten;
}

/** Notenliste -> Textnotation (fuer die Anzeige und zum Weiterbearbeiten). */
export function notenZuText(noten: Note[], bpm = 120): string {
  const viertel = 60 / bpm;
  return noten
    .map((n) => {
      const wert = Math.round(4 / (n.dur / viertel));
      return `${midiZuName(n.midi)}/${Math.max(1, wert)}`;
    })
    .join(' ');
}

/** Lehrbuchbeispiel - dient zugleich als Regressionsfall. */
export const ALLE_MEINE_ENTCHEN = `
  C4/8 D4 E4 F4 G4/4 G4
  A4/8 A4 A4 A4 G4/2
  A4/8 A4 A4 A4 G4/2
  F4/8 F4 F4 F4 E4/4 E4
  G4/8 G4 G4 G4 C4/2
`;

export const STEIRISCHE_TONLEITER_C = `
  C4/8 D4 E4 F4 G4 A4 H4 C5 H4 A4 G4 F4 E4 D4 C4/4
`;

export function beispielStuecke(): Stueck[] {
  return [
    { titel: 'Alle meine Entchen (C)', bpm: 120, noten: textZuNoten(ALLE_MEINE_ENTCHEN, 120) },
    { titel: 'C-Dur-Tonleiter', bpm: 120, noten: textZuNoten(STEIRISCHE_TONLEITER_C, 120) },
  ];
}
