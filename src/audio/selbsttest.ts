import type { Layout } from '../core/layout';
import { loese } from '../core/solver';
import { nameZuMidi } from '../core/notes';
import { Sampler } from './samples';
import { Scheduler } from './scheduler';

export interface TimingErgebnis {
  toene: number;
  erkannt: number;
  maxAbweichungMs: number;
  mittlereAbweichungMs: number;
  abweichungenMs: number[];
  bestanden: boolean;
}

/**
 * Timing-Pruefung ohne Ohr: eine gleichmaessige Tonleiter wird vom echten
 * Scheduler geplant, in einen OfflineAudioContext gerendert und im gerenderten
 * Signal wieder ausgemessen. Geprueft wird also die ganze Kette - Planung,
 * Sample-Wiedergabe, Huellkurve - und nicht bloss die Rechnung.
 */
export async function timingSelbsttest(
  layout: Layout,
  sampler: Sampler,
  schrittSekunden = 0.25,
  anzahl = 24,
  /** true: immer derselbe Ton. Dann misst die Pruefung nur die Planung und
   *  nicht zusaetzlich die unterschiedlichen Ansprachen der Stimmzungen. */
  einTon = false,
): Promise<TimingErgebnis> {
  const namen = einTon ? ['C4'] : ['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'H4', 'C5'];
  const noten = Array.from({ length: anzahl }, (_, i) => ({
    midi: nameZuMidi(namen[i % namen.length]),
    start: i * schrittSekunden,
    dur: schrittSekunden * 0.55,
  }));
  const griffe = loese(layout, noten).noten;

  const rate = 44100;
  const dauer = anzahl * schrittSekunden + 1.5;
  const offline = new OfflineAudioContext(1, Math.ceil(dauer * rate), rate);
  const offSampler = sampler.fuerKontext(offline);

  // Der echte Scheduler, angetrieben von einer Uhr, die wir selbst weiterdrehen.
  const uhr = { t: 0 };
  const proxy = {
    get currentTime() {
      return uhr.t;
    },
    state: 'running' as AudioContextState,
    resume: async () => {},
    createOscillator: () => offline.createOscillator(),
    createGain: () => offline.createGain(),
    destination: offline.destination,
  } as unknown as AudioContext;

  const scheduler = new Scheduler(proxy, offSampler);
  scheduler.begleitungAn = false;
  scheduler.setStueck(griffe);
  scheduler.start(0);
  const schritte = Math.ceil((dauer + 0.5) / 0.025);
  for (let i = 0; i < schritte; i++) {
    uhr.t += 0.025;
    scheduler.takten();
  }
  scheduler.stop();

  const gerendert = await offline.startRendering();
  const einsaetze = findeEinsaetze(gerendert.getChannelData(0), rate);

  // Soll-Zeitpunkte: der Scheduler setzt den Anker 60 ms in die Zukunft
  const versatz = einsaetze.length ? einsaetze[0] - 0 : 0;
  const abweichungen: number[] = [];
  for (let i = 0; i < Math.min(einsaetze.length, anzahl); i++) {
    const soll = versatz + i * schrittSekunden;
    abweichungen.push((einsaetze[i] - soll) * 1000);
  }

  const maximum = abweichungen.length ? Math.max(...abweichungen.map(Math.abs)) : Infinity;
  const mittel = abweichungen.length
    ? abweichungen.reduce((s, a) => s + Math.abs(a), 0) / abweichungen.length
    : Infinity;

  return {
    toene: anzahl,
    erkannt: einsaetze.length,
    maxAbweichungMs: maximum,
    mittlereAbweichungMs: mittel,
    abweichungenMs: abweichungen,
    bestanden: einsaetze.length === anzahl && maximum < 10,
  };
}

/**
 * Einsatzerkennung ueber die Kurzzeitenergie mit Schmitt-Trigger.
 *
 * Eine einfache Schwelle reicht hier nicht: die Stimmzungen sind
 * schwebend gestimmt, die Huellkurve atmet im Ton und kreuzt eine feste
 * Schwelle mehrfach. Ein Einsatz zaehlt darum erst, wenn der Pegel vorher
 * wirklich in der Stille war.
 */
function findeEinsaetze(daten: Float32Array, rate: number): number[] {
  const fenster = Math.round(0.002 * rate);
  const n = Math.floor(daten.length / fenster);
  const energie = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = i * fenster; j < (i + 1) * fenster; j++) s += daten[j] * daten[j];
    energie[i] = Math.sqrt(s / fenster);
  }
  const spitze = Math.max(...energie);
  const unten = spitze * 0.02;
  const oben = spitze * 0.1;

  const einsaetze: number[] = [];
  let inStille = true;
  for (let i = 1; i < n; i++) {
    if (inStille && energie[i] > oben) {
      // auf Sample-Genauigkeit zurueckverfolgen: der letzte Nulldurchgang davor
      let j = i * fenster;
      while (j > 0 && Math.abs(daten[j]) > unten * 0.5) j--;
      einsaetze.push(j / rate);
      inStille = false;
    } else if (!inStille && energie[i] < unten) {
      inStille = true;
    }
  }
  return einsaetze;
}
