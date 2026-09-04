import type { Griff, Layout, Richtung } from './layout';
import { durTonleiter, midiZuName, tonklasseZuPc } from './notes';
import {
  findeBegleitung,
  tonleiterVon,
  STANDARD_HARMONIE,
  type Begleitung,
  type HarmonieOptionen,
  type Note,
} from './harmony';

export interface SolverOptionen {
  /** Balgwechsel - auf der Steirischen normal, darf nicht teuer sein */
  bellowsChange: number;
  /** ab dieser Pause (Sekunden) ist der Wechsel gratis und der Balg darf nachgesetzt werden */
  bellowsFreeGap: number;
  /** pro Reihe Abstand - das eigentlich Teure */
  rowJump: number;
  /** pro Knopf Abstand */
  fingerMove: number;
  /** leichte Vorliebe fuer die Stammreihe */
  homeRowBias: number;
  /** derselbe Knopf hintereinander ist bequem -> Bonus (negativ) */
  repeatSameButton: number;
  /** Stammreihe, 'auto' = die Reihe, die am meisten Toene des Stuecks kann */
  homeRow: number | 'auto';
  /** Sekunden Dauerspiel in eine Richtung, bis der Balg am Anschlag steht */
  bellowsCapacity: number;
  /** Diskretisierung des Balgwegs: 33 Stufen 0..32 */
  bellowsSteps: number;
  /** zweite Stimme mitoptimieren statt nachgelagert suchen */
  optimizeHarmony: boolean;
  /** Gewicht der Begleitkosten in der Melodieentscheidung */
  harmonyWeight: number;
  /** Aufschlag, wenn ein Melodiegriff gar keine Begleitung zulaesst */
  harmonyMissingPenalty: number;
  /** Strafe, wenn die Luftgrenze gelockert werden muss (Sackgasse) */
  airViolationPenalty: number;
  /**
   * Der Balgstand zu Beginn ist frei waehlbar - der Spieler setzt den Balg vor
   * dem ersten Ton. Dieser kleine Aufschlag pro Stufe Abstand zur Mitte sorgt
   * dafuer, dass ohne Not trotzdem neutral begonnen wird.
   */
  startLevelBias: number;
  harmonie: HarmonieOptionen;
}

export const STANDARD_OPTIONEN: SolverOptionen = {
  bellowsChange: 2.5,
  bellowsFreeGap: 0.25,
  rowJump: 5.0,
  fingerMove: 1.0,
  homeRowBias: 1.2,
  repeatSameButton: -0.6,
  homeRow: 'auto',
  bellowsCapacity: 4.5,
  bellowsSteps: 33,
  optimizeHarmony: true,
  harmonyWeight: 0.15,
  harmonyMissingPenalty: 4,
  airViolationPenalty: 500,
  startLevelBias: 0.01,
  harmonie: STANDARD_HARMONIE,
};

export interface GegriffeneNote {
  index: number;
  note: Note;
  /** null = auf diesem Instrument nicht spielbar */
  griff: Griff | null;
  begleitung: Begleitung | null;
  /** Balgstand nach der Note, 0 = ganz zu, bellowsSteps-1 = ganz offen */
  balgstand: number;
  /** true: hier musste die Luftgrenze gelockert werden -> Luftknopf noetig */
  luftwarnung: boolean;
  /** true: vor dieser Note wurde in einer Pause nachgesetzt */
  balgNachgesetzt: boolean;
}

export interface Kennzahlen {
  gesamt: number;
  spielbar: number;
  balgwechsel: number;
  /** laengste Strecke in einer Richtung, Sekunden - die wichtigste Warnung */
  laengsteStrecke: number;
  laengsteStreckeAbSekunde: number;
  nichtSpielbar: Array<{ midi: number; name: string; anzahl: number }>;
  /** Notenindizes, an denen der Luftknopf gebraucht wird */
  luftstellen: number[];
  begleitungGefunden: number;
  begleitungGleicheReihe: number;
  kosten: number;
  stammreihe: number;
}

export interface SolverErgebnis {
  noten: GegriffeneNote[];
  kennzahlen: Kennzahlen;
  tonleiter: Set<number>;
}

interface Kandidat {
  griff: Griff;
  emission: number;
  begleitung: Begleitung | null;
}

interface Zustand {
  kosten: number;
  /** exakter Balgstand als Gleitkomma, Bucket = Math.round(level) */
  level: number;
  kandidat: number;
  /** Slot in der vorigen Schicht, -1 am Anfang */
  vorher: number;
  nachgesetzt: boolean;
}

/**
 * Stammreihe = die Reihe, deren Tonart am besten zum Stueck passt.
 * Gewertet wird, wie viele Toene in der Dur-Tonleiter der Reihe liegen;
 * Grundton am Anfang und am Ende zaehlt extra. Erst danach entscheidet,
 * wie viele Toene die Reihe ueberhaupt greifen kann.
 */
export function stammreiheAuto(layout: Layout, noten: Note[]): number {
  if (noten.length === 0) return layout.reihen[0]?.nr ?? 1;
  const pcs = noten.map((n) => ((n.midi % 12) + 12) % 12);
  const ersterPc = pcs[0];
  const letzterPc = pcs[pcs.length - 1];

  let beste = layout.reihen[0]?.nr ?? 1;
  let bestePunkte = -Infinity;
  for (const r of layout.reihen) {
    let grundPc: number;
    try {
      grundPc = tonklasseZuPc(r.tonart);
    } catch {
      grundPc = -1;
    }
    let punkte = 0;
    if (grundPc >= 0) {
      const skala = durTonleiter(grundPc);
      for (const pc of pcs) {
        if (skala.has(pc)) punkte += 1;
        if (pc === grundPc) punkte += 0.5;
      }
      if (ersterPc === grundPc) punkte += 2;
      if (letzterPc === grundPc) punkte += 2;
    }
    let greifbar = 0;
    for (const n of noten) {
      if (layout.griffeFuer(n.midi).some((g) => g.reihe === r.nr)) greifbar++;
    }
    punkte += greifbar * 0.01;
    if (punkte > bestePunkte) {
      bestePunkte = punkte;
      beste = r.nr;
    }
  }
  return beste;
}

/**
 * Viterbi ueber die Notenfolge. Zustand = (Griffkandidat, Balgstand).
 * Der Balgweg ist eigene Zustandsdimension - ohne ihn liefert der Solver
 * rechnerisch optimale, praktisch unspielbare Loesungen (fast alles auf Zug).
 */
export function loese(
  layout: Layout,
  notenRoh: Note[],
  optionen: Partial<SolverOptionen> = {},
): SolverErgebnis {
  const opt: SolverOptionen = { ...STANDARD_OPTIONEN, ...optionen };
  const noten = [...notenRoh].sort((a, b) => a.start - b.start || a.midi - b.midi);
  const stufen = opt.bellowsSteps;
  const maxLevel = stufen - 1;
  const startLevel = maxLevel / 2;
  const tonleiter = tonleiterVon(noten);
  const stammreihe = opt.homeRow === 'auto' ? stammreiheAuto(layout, noten) : opt.homeRow;

  const ergebnis: GegriffeneNote[] = noten.map((note, index) => ({
    index,
    note,
    griff: null,
    begleitung: null,
    balgstand: startLevel,
    luftwarnung: false,
    balgNachgesetzt: false,
  }));

  // Kandidaten je Note; Noten ohne Kandidat fallen aus der Kette
  const spielbar: number[] = [];
  const kandidaten: Kandidat[][] = [];
  for (let i = 0; i < noten.length; i++) {
    const griffe = layout.griffeFuer(noten[i].midi);
    if (griffe.length === 0) continue;
    const liste: Kandidat[] = griffe.map((griff) => {
      const begleitung = opt.optimizeHarmony
        ? findeBegleitung(layout, griff, tonleiter, opt.harmonie)
        : null;
      let emission = griff.reihe === stammreihe ? 0 : opt.homeRowBias;
      if (opt.optimizeHarmony) {
        emission += opt.harmonyWeight * (begleitung ? begleitung.kosten : opt.harmonyMissingPenalty);
      }
      return { griff, emission, begleitung };
    });
    spielbar.push(i);
    kandidaten.push(liste);
  }

  if (spielbar.length === 0) {
    return { noten: ergebnis, kennzahlen: kennzahlenVon(ergebnis, opt, stammreihe, 0), tonleiter };
  }

  const schichten: Zustand[][] = [];
  const luftGelockert = new Set<number>();

  for (let s = 0; s < spielbar.length; s++) {
    const noteIdx = spielbar[s];
    const note = noten[noteIdx];
    const kand = kandidaten[s];
    const delta = (note.dur / opt.bellowsCapacity) * maxLevel;

    let gap = Infinity;
    if (s > 0) {
      const vor = noten[spielbar[s - 1]];
      gap = note.start - (vor.start + vor.dur);
    }
    const freieLuft = gap >= opt.bellowsFreeGap;

    const versuch = (locker: boolean): Zustand[] => {
      const slots: Zustand[] = [];
      const schluessel = new Map<number, number>();

      const setze = (z: Zustand) => {
        const bucket = Math.max(0, Math.min(maxLevel, Math.round(z.level)));
        const k = z.kandidat * stufen + bucket;
        const vorhanden = schluessel.get(k);
        if (vorhanden === undefined) {
          schluessel.set(k, slots.length);
          slots.push(z);
        } else if (z.kosten < slots[vorhanden].kosten) {
          slots[vorhanden] = z;
        }
      };

      for (let c = 0; c < kand.length; c++) {
        const g = kand[c].griff;
        const richtungsDelta = g.richtung === 'zug' ? delta : -delta;

        if (s === 0) {
          // Startstand frei waehlbar: der Spieler setzt den Balg vor dem ersten Ton.
          for (let b = 0; b <= maxLevel; b++) {
            const level = b + richtungsDelta;
            const grund = kand[c].emission + opt.startLevelBias * Math.abs(b - startLevel);
            if (level >= 0 && level <= maxLevel) {
              setze({ kosten: grund, level, kandidat: c, vorher: -1, nachgesetzt: false });
            } else if (locker) {
              setze({
                kosten: grund + opt.airViolationPenalty,
                level: Math.max(0, Math.min(maxLevel, level)),
                kandidat: c,
                vorher: -1,
                nachgesetzt: false,
              });
            }
          }
          continue;
        }

        const vorSchicht = schichten[schichten.length - 1];
        const vorKand = kandidaten[s - 1];
        for (let p = 0; p < vorSchicht.length; p++) {
          const zv = vorSchicht[p];
          const gp = vorKand[zv.kandidat].griff;
          let uebergang = 0;
          if (gp.reihe === g.reihe) {
            uebergang += opt.fingerMove * Math.abs(gp.knopf - g.knopf);
            if (gp.knopf === g.knopf) uebergang += opt.repeatSameButton;
          } else {
            uebergang += opt.rowJump * Math.abs(gp.reihe - g.reihe);
            uebergang += opt.fingerMove * Math.abs(gp.knopf - g.knopf);
          }
          if (gp.richtung !== g.richtung && !freieLuft) uebergang += opt.bellowsChange;

          const startStaende: Array<[number, boolean]> = [[zv.level, false]];
          if (freieLuft) startStaende.push([startLevel, true]);

          for (const [vorLevel, nachgesetzt] of startStaende) {
            const level = vorLevel + richtungsDelta;
            const kosten = zv.kosten + uebergang + kand[c].emission;
            if (level >= 0 && level <= maxLevel) {
              setze({ kosten, level, kandidat: c, vorher: p, nachgesetzt });
            } else if (locker) {
              setze({
                kosten: kosten + opt.airViolationPenalty,
                level: Math.max(0, Math.min(maxLevel, level)),
                kandidat: c,
                vorher: p,
                nachgesetzt,
              });
            }
          }
        }
      }
      return slots;
    };

    let schicht = versuch(false);
    if (schicht.length === 0) {
      // Sackgasse: Luftgrenze fuer genau diesen Schritt lockern statt abbrechen
      schicht = versuch(true);
      luftGelockert.add(noteIdx);
    }
    schichten.push(schicht);
  }

  // Rueckverfolgung
  const letzte = schichten[schichten.length - 1];
  let besterSlot = 0;
  for (let i = 1; i < letzte.length; i++) {
    if (letzte[i].kosten < letzte[besterSlot].kosten) besterSlot = i;
  }
  const gesamtKosten = letzte[besterSlot].kosten;

  let slot = besterSlot;
  for (let s = schichten.length - 1; s >= 0; s--) {
    const z = schichten[s][slot];
    const noteIdx = spielbar[s];
    const k = kandidaten[s][z.kandidat];
    const ziel = ergebnis[noteIdx];
    ziel.griff = k.griff;
    ziel.begleitung = k.begleitung;
    ziel.balgstand = z.level;
    ziel.luftwarnung = luftGelockert.has(noteIdx);
    ziel.balgNachgesetzt = z.nachgesetzt;
    slot = z.vorher;
  }

  // Begleitung nachtragen, falls nicht mitoptimiert wurde
  if (!opt.optimizeHarmony) {
    for (const g of ergebnis) {
      if (g.griff) g.begleitung = findeBegleitung(layout, g.griff, tonleiter, opt.harmonie);
    }
  }

  return {
    noten: ergebnis,
    kennzahlen: kennzahlenVon(ergebnis, opt, stammreihe, gesamtKosten),
    tonleiter,
  };
}

function kennzahlenVon(
  noten: GegriffeneNote[],
  opt: SolverOptionen,
  stammreihe: number,
  kosten: number,
): Kennzahlen {
  let balgwechsel = 0;
  let laengste = 0;
  let laengsteAb = 0;
  let laufDauer = 0;
  let laufStart = 0;
  let letzteRichtung: Richtung | null = null;
  let letztesEnde = -Infinity;
  const fehlend = new Map<number, number>();
  const luftstellen: number[] = [];
  let begleitung = 0;
  let gleicheReihe = 0;
  let spielbar = 0;

  for (const g of noten) {
    if (!g.griff) {
      fehlend.set(g.note.midi, (fehlend.get(g.note.midi) ?? 0) + 1);
      continue;
    }
    spielbar++;
    if (g.luftwarnung) luftstellen.push(g.index);
    if (g.begleitung) {
      begleitung++;
      if (g.begleitung.griff.reihe === g.griff.reihe) gleicheReihe++;
    }
    const pause = g.note.start - letztesEnde;
    const wechsel = letzteRichtung !== null && letzteRichtung !== g.griff.richtung;
    if (wechsel) balgwechsel++;
    if (wechsel || pause >= opt.bellowsFreeGap || letzteRichtung === null) {
      laufDauer = 0;
      laufStart = g.note.start;
    }
    laufDauer += g.note.dur;
    if (laufDauer > laengste) {
      laengste = laufDauer;
      laengsteAb = laufStart;
    }
    letzteRichtung = g.griff.richtung;
    letztesEnde = g.note.start + g.note.dur;
  }

  return {
    gesamt: noten.length,
    spielbar,
    balgwechsel,
    laengsteStrecke: laengste,
    laengsteStreckeAbSekunde: laengsteAb,
    nichtSpielbar: [...fehlend.entries()]
      .map(([midi, anzahl]) => ({ midi, name: midiZuName(midi), anzahl }))
      .sort((a, b) => b.anzahl - a.anzahl || a.midi - b.midi),
    luftstellen,
    begleitungGefunden: begleitung,
    begleitungGleicheReihe: gleicheReihe,
    kosten,
    stammreihe,
  };
}

export interface TranspositionsZeile {
  halbtoene: number;
  spielbar: number;
  gesamt: number;
  balgwechsel: number;
  laengsteStrecke: number;
}

/** Alle Verschiebungen von -12 bis +12 durchrechnen. */
export function transpositionsTabelle(
  layout: Layout,
  noten: Note[],
  optionen: Partial<SolverOptionen> = {},
  bereich = 12,
): TranspositionsZeile[] {
  const zeilen: TranspositionsZeile[] = [];
  for (let t = -bereich; t <= bereich; t++) {
    const verschoben = noten.map((n) => ({ ...n, midi: n.midi + t }));
    const r = loese(layout, verschoben, { ...optionen, optimizeHarmony: false });
    zeilen.push({
      halbtoene: t,
      spielbar: r.kennzahlen.spielbar,
      gesamt: r.kennzahlen.gesamt,
      balgwechsel: r.kennzahlen.balgwechsel,
      laengsteStrecke: r.kennzahlen.laengsteStrecke,
    });
  }
  zeilen.sort(
    (a, b) =>
      b.spielbar - a.spielbar ||
      a.balgwechsel - b.balgwechsel ||
      Math.abs(a.halbtoene) - Math.abs(b.halbtoene),
  );
  return zeilen;
}
