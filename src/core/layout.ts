import { nameZuMidi, midiZuName } from './notes';

export type Richtung = 'druck' | 'zug';

/** Rohformat der gemessenen Belegung (data/layout.json). */
export interface LayoutRoh {
  instrument: string;
  stimmung_hz: number;
  diskant_knoepfe: number;
  hinweis?: string;
  reihen: Array<{
    nr: number;
    tonart: string;
    knoepfe: number;
    druck: string[];
    zug: string[];
  }>;
  /** Bass-Seite (Helikonbass) - noch nicht vermessen, Struktur steht bereit. */
  bass?: Array<{
    nr: number;
    knoepfe: number;
    /** je Knopf ein Akkord/Ton als Liste von Tonnamen, [] = unbelegt. */
    druck: string[][];
    zug: string[][];
  }>;
}

export interface Knopf {
  reihe: number;
  knopf: number;
  /** MIDI-Nummer oder null, wenn in dieser Richtung kein Ton kommt (defekt/leer). */
  druck: number | null;
  zug: number | null;
  druckDefekt: boolean;
  zugDefekt: boolean;
}

export interface Griff {
  reihe: number;
  knopf: number;
  richtung: Richtung;
  midi: number;
}

export interface BassKnopf {
  reihe: number;
  knopf: number;
  druck: number[];
  zug: number[];
}

export class Layout {
  readonly instrument: string;
  readonly stimmungHz: number;
  readonly reihen: Array<{ nr: number; tonart: string; knoepfe: Knopf[] }>;
  readonly bass: Array<{ nr: number; knoepfe: BassKnopf[] }>;

  /** midi -> alle Griffe, die diesen Ton erzeugen */
  private readonly index = new Map<number, Griff[]>();

  constructor(roh: LayoutRoh) {
    this.instrument = roh.instrument;
    this.stimmungHz = roh.stimmung_hz ?? 440;
    this.reihen = roh.reihen.map((r) => ({
      nr: r.nr,
      tonart: r.tonart,
      knoepfe: Array.from({ length: r.knoepfe }, (_, i) => {
        const d = parseZelle(r.druck[i]);
        const z = parseZelle(r.zug[i]);
        return {
          reihe: r.nr,
          knopf: i + 1,
          druck: d.midi,
          zug: z.midi,
          druckDefekt: d.defekt,
          zugDefekt: z.defekt,
        };
      }),
    }));
    this.bass = (roh.bass ?? []).map((b) => ({
      nr: b.nr,
      knoepfe: Array.from({ length: b.knoepfe }, (_, i) => ({
        reihe: b.nr,
        knopf: i + 1,
        druck: (b.druck[i] ?? []).map(nameZuMidi),
        zug: (b.zug[i] ?? []).map(nameZuMidi),
      })),
    }));
    this.baueIndex();
  }

  static ausJson(text: string): Layout {
    return new Layout(JSON.parse(text) as LayoutRoh);
  }

  private baueIndex() {
    this.index.clear();
    for (const reihe of this.reihen) {
      for (const k of reihe.knoepfe) {
        for (const richtung of ['druck', 'zug'] as const) {
          const midi = k[richtung];
          if (midi === null) continue;
          const liste = this.index.get(midi) ?? [];
          liste.push({ reihe: reihe.nr, knopf: k.knopf, richtung, midi });
          this.index.set(midi, liste);
        }
      }
    }
  }

  /** Alle Griffe fuer eine MIDI-Note. Leeres Array = nicht spielbar. */
  griffeFuer(midi: number): Griff[] {
    return this.index.get(midi) ?? [];
  }

  knopfAt(reihe: number, knopf: number): Knopf | undefined {
    return this.reihen.find((r) => r.nr === reihe)?.knoepfe[knopf - 1];
  }

  /** Alle vorhandenen Tonhoehen, aufsteigend. */
  alleToene(): number[] {
    return [...this.index.keys()].sort((a, b) => a - b);
  }

  /**
   * Toene, die es nur in einer Balgrichtung gibt - wird berechnet, nie hart kodiert,
   * damit der Instrument-Editor durchschlaegt.
   */
  richtungsgebundeneToene(): { nurDruck: number[]; nurZug: number[] } {
    const nurDruck: number[] = [];
    const nurZug: number[] = [];
    for (const midi of this.alleToene()) {
      const g = this.griffeFuer(midi);
      const hatDruck = g.some((x) => x.richtung === 'druck');
      const hatZug = g.some((x) => x.richtung === 'zug');
      if (hatDruck && !hatZug) nurDruck.push(midi);
      if (hatZug && !hatDruck) nurZug.push(midi);
    }
    return { nurDruck, nurZug };
  }

  umfang(): { tief: number; hoch: number; anzahl: number } {
    const t = this.alleToene();
    return { tief: t[0], hoch: t[t.length - 1], anzahl: t.length };
  }

  anzahlKnoepfe(): number {
    return this.reihen.reduce((s, r) => s + r.knoepfe.length, 0);
  }

  /** Zurueck ins Rohformat - fuer Export aus dem Instrument-Editor. */
  zuRoh(): LayoutRoh {
    return {
      instrument: this.instrument,
      stimmung_hz: this.stimmungHz,
      diskant_knoepfe: this.anzahlKnoepfe(),
      reihen: this.reihen.map((r) => ({
        nr: r.nr,
        tonart: r.tonart,
        knoepfe: r.knoepfe.length,
        druck: r.knoepfe.map((k) => zelleZuText(k.druck, k.druckDefekt)),
        zug: r.knoepfe.map((k) => zelleZuText(k.zug, k.zugDefekt)),
      })),
      bass: this.bass.length
        ? this.bass.map((b) => ({
            nr: b.nr,
            knoepfe: b.knoepfe.length,
            druck: b.knoepfe.map((k) => k.druck.map(midiZuName)),
            zug: b.knoepfe.map((k) => k.zug.map(midiZuName)),
          }))
        : undefined,
    };
  }

  /** Einzelnen Knopf umbelegen (Instrument-Editor). midi=null -> defekt/stumm. */
  setzeKnopf(reihe: number, knopf: number, richtung: Richtung, midi: number | null, defekt = false) {
    const k = this.knopfAt(reihe, knopf);
    if (!k) throw new Error(`Knopf ${reihe}/${knopf} gibt es nicht`);
    k[richtung] = defekt ? null : midi;
    if (richtung === 'druck') k.druckDefekt = defekt;
    else k.zugDefekt = defekt;
    this.baueIndex();
  }

  /** Ganze Reihe um n Halbtoene verschieben (Instrument-Editor). */
  verschiebeReihe(reihe: number, halbtoene: number) {
    const r = this.reihen.find((x) => x.nr === reihe);
    if (!r) throw new Error(`Reihe ${reihe} gibt es nicht`);
    for (const k of r.knoepfe) {
      if (k.druck !== null) k.druck += halbtoene;
      if (k.zug !== null) k.zug += halbtoene;
    }
    this.baueIndex();
  }

  kopie(): Layout {
    return new Layout(this.zuRoh());
  }
}

function parseZelle(zelle: string | undefined): { midi: number | null; defekt: boolean } {
  if (!zelle || zelle.trim() === '' || zelle.trim() === '-') return { midi: null, defekt: false };
  const t = zelle.trim().toLowerCase();
  if (t === 'defekt' || t === 'luft') return { midi: null, defekt: true };
  return { midi: nameZuMidi(zelle), defekt: false };
}

function zelleZuText(midi: number | null, defekt: boolean): string {
  if (defekt) return 'defekt';
  if (midi === null) return '-';
  return midiZuName(midi);
}
