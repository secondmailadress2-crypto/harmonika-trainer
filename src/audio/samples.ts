import type { Griff, Layout, Richtung } from '../core/layout';

/** Stationaerer Mittelteil, der fuer lange Toene geschleift wird. */
const LOOP_VON = 0.28;
const LOOP_BIS = 0.72;
const AUSKLANG = 0.06;

export interface LadeStand {
  geladen: number;
  gesamt: number;
  fehlend: string[];
}

/**
 * AAC statt WAV: 7,5 MB werden zu 1,5 MB, ohne dass sich an der Stimmung etwas
 * messbar aendert (mit derselben YIN-Schaetzung geprueft: Median 5,6 Cent wie
 * beim Original). Ueber Mobilfunk ist das der Unterschied zwischen benutzbar
 * und nicht benutzbar.
 */
export function sampleName(reihe: number, knopf: number, richtung: Richtung): string {
  return `${reihe}-${knopf}-${richtung}.m4a`;
}

/** Basispfad der Seite - unter GitHub Pages liegt die App in einem Unterordner. */
const BASIS = (() => {
  try {
    return `${import.meta.env.BASE_URL}samples/`;
  } catch {
    return 'samples/';
  }
})();

/**
 * Haelt die 91 Einzelaufnahmen als AudioBuffer im Speicher.
 * Der Klang kommt ausschliesslich aus diesen Dateien - kein Oszillator.
 */
export class Sampler {
  private puffer = new Map<string, AudioBuffer>();
  private readonly fehlend = new Set<string>();
  readonly ctx: AudioContext;
  readonly ausgang: GainNode;
  private basis: string;

  constructor(ctx: BaseAudioContext, basis = BASIS, geteiltePuffer?: Map<string, AudioBuffer>) {
    this.ctx = ctx as AudioContext;
    this.basis = basis;
    if (geteiltePuffer) this.puffer = geteiltePuffer;
    this.ausgang = ctx.createGain();
    this.ausgang.gain.value = 0.9;
    this.ausgang.connect(ctx.destination);
  }

  async ladeAlle(layout: Layout, fortschritt?: (s: LadeStand) => void): Promise<LadeStand> {
    const aufgaben: Array<{ schluessel: string; datei: string }> = [];
    for (const reihe of layout.reihen) {
      for (const k of reihe.knoepfe) {
        for (const richtung of ['druck', 'zug'] as const) {
          if (k[richtung] === null) continue;
          aufgaben.push({
            schluessel: schluesselVon(reihe.nr, k.knopf, richtung),
            datei: sampleName(reihe.nr, k.knopf, richtung),
          });
        }
      }
    }

    let geladen = 0;
    const stand = (): LadeStand => ({
      geladen,
      gesamt: aufgaben.length,
      fehlend: [...this.fehlend],
    });

    // in kleinen Gruppen, damit der Browser nicht 91 Anfragen gleichzeitig aufmacht
    const gruppe = 8;
    for (let i = 0; i < aufgaben.length; i += gruppe) {
      await Promise.all(
        aufgaben.slice(i, i + gruppe).map(async (a) => {
          if (this.puffer.has(a.schluessel)) return;
          try {
            const antwort = await fetch(this.basis + a.datei);
            if (!antwort.ok) throw new Error(String(antwort.status));
            const roh = await antwort.arrayBuffer();
            this.puffer.set(a.schluessel, await this.ctx.decodeAudioData(roh));
          } catch {
            this.fehlend.add(a.datei);
          } finally {
            geladen++;
          }
        }),
      );
      fortschritt?.(stand());
    }
    return stand();
  }

  /** Zweiter Sampler auf einem anderen Kontext, der dieselben Puffer nutzt. */
  fuerKontext(ctx: BaseAudioContext): Sampler {
    return new Sampler(ctx, this.basis, this.puffer);
  }

  hat(griff: Griff): boolean {
    return this.puffer.has(schluesselVon(griff.reihe, griff.knopf, griff.richtung));
  }

  bufferVon(griff: Griff): AudioBuffer | undefined {
    return this.puffer.get(schluesselVon(griff.reihe, griff.knopf, griff.richtung));
  }

  get anzahl(): number {
    return this.puffer.size;
  }

  get fehlendeDateien(): string[] {
    return [...this.fehlend];
  }

  /**
   * Plant einen Ton auf die Audiouhr. `wann` ist eine Zeit in
   * AudioContext.currentTime - nicht "jetzt sofort".
   */
  spiele(griff: Griff, wann: number, dauer: number, lautstaerke = 0.85): AudioBufferSourceNode | null {
    const puffer = this.bufferVon(griff);
    if (!puffer) return null;

    const quelle = this.ctx.createBufferSource();
    quelle.buffer = puffer;

    const huelle = this.ctx.createGain();
    const start = Math.max(wann, this.ctx.currentTime);
    const ende = start + Math.max(0.04, dauer);

    // Toene, die laenger sind als das Sample: stationaeren Mittelteil schleifen
    const nutzbar = puffer.duration - AUSKLANG;
    if (dauer > nutzbar && puffer.duration > LOOP_BIS) {
      quelle.loop = true;
      quelle.loopStart = LOOP_VON;
      quelle.loopEnd = LOOP_BIS;
    }

    huelle.gain.setValueAtTime(lautstaerke, start);
    huelle.gain.setValueAtTime(lautstaerke, Math.max(start, ende - AUSKLANG));
    huelle.gain.linearRampToValueAtTime(0.0001, ende);

    quelle.connect(huelle);
    huelle.connect(this.ausgang);
    quelle.start(start);
    quelle.stop(ende + 0.01);
    quelle.onended = () => {
      huelle.disconnect();
      quelle.disconnect();
    };
    return quelle;
  }

  /** Sofort anspielen - fuer das Kontrollhoeren im Editor. */
  anspielen(griff: Griff, dauer = 0.8, lautstaerke = 0.85): void {
    this.spiele(griff, this.ctx.currentTime + 0.01, dauer, lautstaerke);
  }
}

function schluesselVon(reihe: number, knopf: number, richtung: Richtung): string {
  return `${reihe}-${knopf}-${richtung}`;
}
