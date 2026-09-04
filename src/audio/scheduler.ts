import type { GegriffeneNote } from '../core/solver';
import type { Sampler } from './samples';

/**
 * Lookahead-Scheduler nach "A Tale of Two Clocks".
 *
 * Ein setInterval alle 25 ms als Taktgeber, pro Durchlauf werden alle Noten
 * eingeplant, die in den naechsten 100 ms faellig sind. Jede Note wird mit
 * source.start(wann) gegen AudioContext.currentTime geplant und nie sofort
 * gestartet. Die Visualisierung laeuft getrennt in requestAnimationFrame und
 * liest hier nur die Position ab - sie loest niemals Toene aus.
 */
export interface SchedulerEreignisse {
  onGeplant?: (index: number, wann: number, dauer: number) => void;
  onEnde?: () => void;
  onSchleife?: () => void;
}

export interface Schleife {
  von: number;
  bis: number;
}

const TAKT_MS = 25;
const VORLAUF_S = 0.1;

export class Scheduler {
  private noten: GegriffeneNote[] = [];
  private zeiger = 0;
  private metronomZeiger = 0;
  private ankerAudio = 0;
  private ankerStueck = 0;
  /**
   * An der Schleifennaht wird der Anker gesetzt, bevor die Naht klingt - sonst
   * liesse sich ueber sie hinweg nichts mehr einplanen. Fuer die Anzeige gilt
   * bis dahin noch der vorige Anker, sonst springt der Zeiger zu frueh zurueck.
   */
  private nahtAb = -Infinity;
  private vorigerAnkerAudio = 0;
  private vorigerAnkerStueck = 0;
  private takt: ReturnType<typeof setInterval> | null = null;
  private worker: Worker | null = null;
  private laeuftFlagge = false;

  /** 0.2 .. 1.5 */
  tempo = 1;
  bpm = 120;
  metronom = false;
  schleife: Schleife | null = null;
  melodieLautstaerke = 0.85;
  begleitLautstaerke = 0.6;
  begleitungAn = true;

  /** protokolliert die geplanten Zeitpunkte - fuer die Timing-Pruefung */
  protokoll: Array<{ index: number; wann: number; soll: number }> = [];
  protokollAn = false;

  constructor(
    private readonly ctx: AudioContext,
    private readonly sampler: Sampler,
    private readonly ereignisse: SchedulerEreignisse = {},
  ) {}

  setStueck(noten: GegriffeneNote[]) {
    const lief = this.laeuft;
    this.stop();
    this.noten = [...noten].sort((a, b) => a.note.start - b.note.start);
    this.ankerStueck = 0;
    if (lief) this.start(0);
  }

  get laeuft(): boolean {
    return this.laeuftFlagge;
  }

  get dauer(): number {
    const letzte = this.noten[this.noten.length - 1];
    return letzte ? letzte.note.start + letzte.note.dur : 0;
  }

  /** Position in Stueck-Sekunden. */
  get position(): number {
    if (!this.laeuft) return this.ankerStueck;
    const jetzt = this.ctx.currentTime;
    if (jetzt < this.nahtAb) {
      return this.vorigerAnkerStueck + (jetzt - this.vorigerAnkerAudio) * this.tempo;
    }
    return this.ankerStueck + (jetzt - this.ankerAudio) * this.tempo;
  }

  /**
   * Position, die zur gehoerten Ausgabe passt: der Ton, der gerade den
   * Lautsprecher verlaesst, wurde um die Ausgabelatenz frueher geplant.
   */
  get anzeigePosition(): number {
    const latenz = (this.ctx as AudioContext & { outputLatency?: number }).outputLatency ?? 0;
    return Math.max(0, this.position - latenz * this.tempo);
  }

  /** Stueckzeit -> Audiouhr. */
  private audioZeit(stueckZeit: number): number {
    return this.ankerAudio + (stueckZeit - this.ankerStueck) / this.tempo;
  }

  start(abSekunde?: number) {
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    const von = abSekunde ?? this.ankerStueck;
    this.stop();
    this.protokoll = [];
    this.verankere(von, this.ctx.currentTime + 0.06);
    this.laeuftFlagge = true;
    this.takten();
    this.starteTaktgeber();
  }

  /**
   * Der Taktgeber laeuft in einem Worker, weil der Browser setInterval im
   * Hauptfaden drosselt, sobald der Reiter im Hintergrund liegt. Ohne das
   * rennt der Scheduler bei verstecktem Fenster durch das Stueck.
   */
  private starteTaktgeber() {
    try {
      this.worker ??= new Worker(new URL('./takt.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = () => {
        if (this.laeuftFlagge) this.takten();
      };
      this.worker.postMessage({ befehl: 'start', ms: TAKT_MS });
      return;
    } catch {
      // kein Worker verfuegbar (z. B. im Test) - dann eben im Hauptfaden
    }
    this.takt = setInterval(() => this.takten(), TAKT_MS);
  }

  stop() {
    if (!this.laeuftFlagge) return;
    const jetzt = this.position;
    this.laeuftFlagge = false;
    if (this.takt !== null) {
      clearInterval(this.takt);
      this.takt = null;
    }
    this.worker?.postMessage({ befehl: 'stop' });
    this.ankerStueck = jetzt;
  }

  /** Worker abbauen - beim Verwerfen des Schedulers. */
  entsorge() {
    this.stop();
    this.worker?.terminate();
    this.worker = null;
  }

  /** Position setzen, ohne den Lauf zu unterbrechen. */
  springe(sekunde: number) {
    const lief = this.laeuft;
    this.stop();
    this.ankerStueck = Math.max(0, sekunde);
    if (lief) this.start(this.ankerStueck);
  }

  /** Tempo aendert sich ohne Sprung - der Anker wird neu gesetzt. */
  setTempo(prozent: number) {
    const neu = Math.max(0.2, Math.min(1.5, prozent / 100));
    if (this.laeuft) {
      this.verankere(this.position, this.ctx.currentTime);
      this.tempo = neu;
    } else {
      this.tempo = neu;
    }
  }

  setSchleife(s: Schleife | null) {
    this.schleife = s && s.bis - s.von > 0.05 ? s : null;
  }

  private verankere(stueckZeit: number, audioZeit: number) {
    this.nahtAb = -Infinity;
    this.ankerStueck = stueckZeit;
    this.ankerAudio = audioZeit;
    this.zeiger = this.ersterIndexAb(stueckZeit);
    this.metronomZeiger = Math.max(0, Math.ceil(stueckZeit / (60 / this.bpm)));
  }

  private ersterIndexAb(zeit: number): number {
    let lo = 0;
    let hi = this.noten.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (this.noten[m].note.start < zeit - 1e-6) lo = m + 1;
      else hi = m;
    }
    return lo;
  }

  /** Ein Taktgeber-Durchlauf. Oeffentlich, damit die Timing-Pruefung ihn treiben kann. */
  takten() {
    const grenze = this.ctx.currentTime + VORLAUF_S;
    let schutz = 0;
    while (schutz++ < 2000) {
      if (this.schleife && this.zeiger < this.noten.length) {
        if (this.noten[this.zeiger].note.start >= this.schleife.bis - 1e-9) {
          if (!this.naht()) break;
          continue;
        }
      }
      if (this.zeiger >= this.noten.length) {
        if (this.schleife) {
          if (!this.naht()) break;
          continue;
        }
        if (this.audioZeit(this.dauer) < this.ctx.currentTime) {
          this.stop();
          this.ankerStueck = this.dauer;
          this.ereignisse.onEnde?.();
        }
        break;
      }
      const g = this.noten[this.zeiger];
      const wann = this.audioZeit(g.note.start);
      if (wann >= grenze) break;
      this.plane(g, wann);
      this.zeiger++;
    }
    this.planeMetronom(grenze);
  }

  /** Sprung ans Schleifenende zurueck auf den Schleifenanfang, luecklos. */
  private naht(): boolean {
    if (!this.schleife) return false;
    const nahtAudio = this.audioZeit(this.schleife.bis);
    if (nahtAudio > this.ctx.currentTime + 4 * VORLAUF_S) return false;
    this.vorigerAnkerStueck = this.ankerStueck;
    this.vorigerAnkerAudio = this.ankerAudio;
    this.nahtAb = nahtAudio;
    this.ankerStueck = this.schleife.von;
    this.ankerAudio = nahtAudio;
    this.zeiger = this.ersterIndexAb(this.schleife.von);
    this.metronomZeiger = Math.ceil(this.schleife.von / (60 / this.bpm));
    this.ereignisse.onSchleife?.();
    return true;
  }

  private plane(g: GegriffeneNote, wann: number) {
    const dauer = g.note.dur / this.tempo;
    if (g.griff) {
      this.sampler.spiele(g.griff, wann, dauer, this.melodieLautstaerke * (g.note.vel ?? 1));
      // beide Stimmen auf denselben Zeitpunkt
      if (this.begleitungAn && g.begleitung) {
        this.sampler.spiele(g.begleitung.griff, wann, dauer, this.begleitLautstaerke);
      }
    }
    if (this.protokollAn) {
      this.protokoll.push({ index: g.index, wann, soll: this.audioZeit(g.note.start) });
    }
    this.ereignisse.onGeplant?.(g.index, wann, dauer);
  }

  private planeMetronom(grenze: number) {
    if (!this.metronom) return;
    const schlag = 60 / this.bpm;
    let schutz = 0;
    while (schutz++ < 200) {
      const stueckZeit = this.metronomZeiger * schlag;
      if (this.schleife && stueckZeit >= this.schleife.bis) return;
      const wann = this.audioZeit(stueckZeit);
      if (wann >= grenze) return;
      if (wann > this.ctx.currentTime) this.klick(wann, this.metronomZeiger % 4 === 0);
      this.metronomZeiger++;
    }
  }

  private klick(wann: number, betont: boolean) {
    const osz = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osz.frequency.value = betont ? 1600 : 1100;
    g.gain.setValueAtTime(0.0001, wann);
    g.gain.exponentialRampToValueAtTime(betont ? 0.25 : 0.15, wann + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, wann + 0.05);
    osz.connect(g);
    g.connect(this.ctx.destination);
    osz.start(wann);
    osz.stop(wann + 0.06);
    osz.onended = () => {
      osz.disconnect();
      g.disconnect();
    };
  }

  /** Ton fuer Ton vor und zurueck - der Klang kommt aus denselben Samples. */
  schritt(richtung: 1 | -1): number {
    this.stop();
    const jetzt = this.position;
    let ziel = -1;
    if (richtung > 0) {
      ziel = this.noten.findIndex((n) => n.note.start > jetzt + 1e-4);
    } else {
      for (let i = this.noten.length - 1; i >= 0; i--) {
        if (this.noten[i].note.start < jetzt - 1e-4) {
          ziel = i;
          break;
        }
      }
    }
    if (ziel < 0) return -1;
    const g = this.noten[ziel];
    this.ankerStueck = g.note.start;
    this.spieleEinzeln(g);
    return ziel;
  }

  spieleEinzeln(g: GegriffeneNote) {
    if (!g.griff) return;
    const wann = this.ctx.currentTime + 0.02;
    const dauer = Math.max(0.35, g.note.dur / this.tempo);
    this.sampler.spiele(g.griff, wann, dauer, this.melodieLautstaerke);
    if (this.begleitungAn && g.begleitung) {
      this.sampler.spiele(g.begleitung.griff, wann, dauer, this.begleitLautstaerke);
    }
  }

  /** Alle Noten, die zur Stueckzeit t klingen. */
  aktiveIndizes(t: number): number[] {
    const aus: number[] = [];
    for (let i = 0; i < this.noten.length; i++) {
      const n = this.noten[i].note;
      if (n.start <= t && t < n.start + n.dur) aus.push(i);
      else if (n.start > t) break;
    }
    return aus;
  }

  /** Index der Note, die zur Zeit t gilt (auch in Pausen: die letzte davor). */
  indexBei(t: number): number {
    const i = this.ersterIndexAb(t + 1e-6);
    return Math.max(0, Math.min(this.noten.length - 1, i - 1));
  }
}
