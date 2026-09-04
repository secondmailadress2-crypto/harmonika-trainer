/**
 * Deutsche Tonnamen <-> MIDI.
 * B = B-Dur-B (englisch Bb), H = englisch B.
 * Oktavzaehlung wissenschaftlich: C4 = MIDI 60 (eingestrichenes C).
 */

/** Bevorzugte Schreibweise pro Tonklasse - passt zur gemessenen Belegung. */
export const TONKLASSEN = ['C', 'Cis', 'D', 'Es', 'E', 'F', 'Fis', 'G', 'As', 'A', 'B', 'H'] as const;

const NAME_ZU_PC: Record<string, number> = {
  C: 0, His: 0,
  Cis: 1, Des: 1,
  D: 2,
  Dis: 3, Es: 3,
  E: 4, Fes: 4,
  F: 5, Eis: 5,
  Fis: 6, Ges: 6,
  G: 7,
  Gis: 8, As: 8,
  A: 9,
  Ais: 10, B: 10,
  Ces: 11, H: 11,
};

const NOTEN_RE = /^([A-H])(is|es|s|)(-?\d+)$/;

/** "As4" -> 68, "H3" -> 59, "C3" -> 48. Wirft bei ungueltigem Namen. */
export function nameZuMidi(name: string): number {
  const m = NOTEN_RE.exec(name.trim());
  if (!m) throw new Error(`Unbekannter Tonname: ${name}`);
  const basis = m[1] + m[2];
  const pc = NAME_ZU_PC[basis];
  if (pc === undefined) throw new Error(`Unbekannter Tonname: ${name}`);
  const oktave = parseInt(m[3], 10);
  return (oktave + 1) * 12 + pc;
}

/** 68 -> "As4" */
export function midiZuName(midi: number): string {
  const pc = ((midi % 12) + 12) % 12;
  const oktave = Math.floor(midi / 12) - 1;
  return `${TONKLASSEN[pc]}${oktave}`;
}

/** 68 -> "As" (ohne Oktave) */
export function midiZuTonklasse(midi: number): string {
  return TONKLASSEN[((midi % 12) + 12) % 12];
}

export function istGueltigerName(name: string): boolean {
  try { nameZuMidi(name); return true; } catch { return false; }
}

/** Frequenz in Hz bei gegebener Stimmung (Standard 440 Hz). */
export function midiZuHz(midi: number, kammerton = 440): number {
  return kammerton * Math.pow(2, (midi - 69) / 12);
}

/** "B" -> 10, "Fis" -> 6. Tonklasse ohne Oktave. */
export function tonklasseZuPc(name: string): number {
  const pc = NAME_ZU_PC[name.trim()];
  if (pc === undefined) throw new Error(`Unbekannte Tonklasse: ${name}`);
  return pc;
}

/** Tonklassen einer Dur-Tonleiter. */
export function durTonleiter(grundPc: number): Set<number> {
  return new Set([0, 2, 4, 5, 7, 9, 11].map((i) => (grundPc + i) % 12));
}
