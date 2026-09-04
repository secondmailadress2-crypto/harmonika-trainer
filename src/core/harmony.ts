import type { Griff, Layout } from './layout';

export interface Note {
  midi: number;
  /** Sekunden ab Stueckbeginn */
  start: number;
  /** Sekunden */
  dur: number;
  /** 0..1, optional */
  vel?: number;
}

export interface HarmonieOptionen {
  /** erlaubte Intervalle nach unten in Halbtoenen: nur Terzen und Sexten */
  intervalle: number[];
  maxReihenAbstand: number;
  maxKnopfAbstand: number;
  reihenKosten: number;
  sexteKosten: number;
}

export const STANDARD_HARMONIE: HarmonieOptionen = {
  intervalle: [3, 4, 8, 9],
  maxReihenAbstand: 1,
  maxKnopfAbstand: 3,
  reihenKosten: 5,
  sexteKosten: 2,
};

export interface Begleitung {
  griff: Griff;
  intervall: number;
  kosten: number;
}

/** Die sieben haeufigsten Tonklassen der Melodie = Tonleiter des Stuecks. */
export function tonleiterVon(noten: Note[], anzahl = 7): Set<number> {
  const zaehler = new Map<number, number>();
  for (const n of noten) {
    const pc = ((n.midi % 12) + 12) % 12;
    zaehler.set(pc, (zaehler.get(pc) ?? 0) + (n.dur > 0 ? 1 : 1));
  }
  return new Set(
    [...zaehler.entries()]
      .sort((a, b) => b[1] - a[1] || a[0] - b[0])
      .slice(0, anzahl)
      .map((e) => e[0]),
  );
}

/**
 * Bester Begleitton zu einem Melodiegriff.
 * Harte Bedingung: gleiche Balgrichtung. Nur Terz oder Sexte darunter.
 * Ergebnis null, wenn nichts Erreichbares in der Tonleiter liegt.
 */
export function findeBegleitung(
  layout: Layout,
  melodie: Griff,
  tonleiter: Set<number>,
  opt: HarmonieOptionen = STANDARD_HARMONIE,
): Begleitung | null {
  let beste: Begleitung | null = null;
  for (const iv of opt.intervalle) {
    const ziel = melodie.midi - iv;
    const pc = ((ziel % 12) + 12) % 12;
    if (!tonleiter.has(pc)) continue;
    for (const g of layout.griffeFuer(ziel)) {
      if (g.richtung !== melodie.richtung) continue; // physikalisch zwingend
      const dr = Math.abs(g.reihe - melodie.reihe);
      const dk = Math.abs(g.knopf - melodie.knopf);
      if (dr > opt.maxReihenAbstand || dk > opt.maxKnopfAbstand) continue;
      const kosten = dr * opt.reihenKosten + dk + (iv <= 4 ? 0 : opt.sexteKosten);
      if (!beste || kosten < beste.kosten) beste = { griff: g, intervall: iv, kosten };
    }
  }
  return beste;
}
