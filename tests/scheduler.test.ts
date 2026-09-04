import { describe, expect, it, afterEach } from 'vitest';
import { Scheduler } from '../src/audio/scheduler';
import type { Sampler } from '../src/audio/samples';
import { loese, type GegriffeneNote } from '../src/core/solver';
import { ladeLayout } from './hilfe';
import { nameZuMidi } from '../src/core/notes';

const layout = ladeLayout();

/** Audiouhr, die wir selbst weiterdrehen - so wie der Browser sie fortschreibt. */
function uhr(startZeit = 1.0) {
  return {
    currentTime: startZeit,
    state: 'running' as AudioContextState,
    resume: async () => {},
    createOscillator: () => ({
      frequency: { value: 0 },
      connect() {},
      disconnect() {},
      start() {},
      stop() {},
      onended: null as unknown,
    }),
    createGain: () => ({
      gain: {
        value: 0,
        setValueAtTime() {},
        linearRampToValueAtTime() {},
        exponentialRampToValueAtTime() {},
      },
      connect() {},
      disconnect() {},
    }),
    destination: {},
  } as unknown as AudioContext & { currentTime: number };
}

function mitschnitt() {
  const toene: Array<{ wann: number; dauer: number; lautstaerke: number; reihe: number; knopf: number }> = [];
  const sampler = {
    spiele(griff: { reihe: number; knopf: number }, wann: number, dauer: number, lautstaerke = 0.85) {
      toene.push({ wann, dauer, lautstaerke, reihe: griff.reihe, knopf: griff.knopf });
      return null;
    },
    anspielen() {},
  } as unknown as Sampler;
  return { sampler, toene };
}

function tonleiter(schrittSekunden: number, anzahl: number): GegriffeneNote[] {
  const namen = ['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'H4', 'C5'];
  const noten = Array.from({ length: anzahl }, (_, i) => ({
    midi: nameZuMidi(namen[i % namen.length]),
    start: i * schrittSekunden,
    dur: schrittSekunden * 0.9,
  }));
  return loese(layout, noten).noten;
}

let laufender: Scheduler | null = null;
afterEach(() => laufender?.stop());

function laufenLassen(s: Scheduler, ctx: { currentTime: number }, sekunden: number) {
  const schritte = Math.ceil(sekunden / 0.025);
  for (let i = 0; i < schritte; i++) {
    ctx.currentTime += 0.025;
    s.takten();
  }
}

describe('Lookahead-Scheduler', () => {
  it('plant eine gleichmaessige Tonleiter exakt gleichmaessig', () => {
    const ctx = uhr();
    const { sampler, toene } = mitschnitt();
    const s = (laufender = new Scheduler(ctx, sampler));
    s.begleitungAn = false;
    s.setStueck(tonleiter(0.25, 32));
    s.start(0);
    laufenLassen(s, ctx, 9);

    expect(toene.length).toBe(32);
    const abstaende = toene.slice(1).map((t, i) => t.wann - toene[i].wann);
    const groessteAbweichung = Math.max(...abstaende.map((a) => Math.abs(a - 0.25)));
    // Abnahmekriterium: unter 10 ms. Der Scheduler plant sample-genau.
    expect(groessteAbweichung).toBeLessThan(0.0005);
  });

  it('plant nie in die Vergangenheit und nie weiter als der Vorlauf', () => {
    const ctx = uhr();
    const { sampler, toene } = mitschnitt();
    const s = (laufender = new Scheduler(ctx, sampler));
    s.begleitungAn = false;
    s.setStueck(tonleiter(0.12, 40));
    s.start(0);

    const abstandZurUhr: number[] = [];
    const schritte = Math.ceil(6 / 0.025);
    for (let i = 0; i < schritte; i++) {
      const vorher = toene.length;
      ctx.currentTime += 0.025;
      s.takten();
      for (const t of toene.slice(vorher)) abstandZurUhr.push(t.wann - ctx.currentTime);
    }
    expect(Math.min(...abstandZurUhr)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...abstandZurUhr)).toBeLessThanOrEqual(0.1 + 1e-9);
  });

  it('plant beide Stimmen auf denselben Zeitpunkt, die Begleitung leiser', () => {
    const ctx = uhr();
    const { sampler, toene } = mitschnitt();
    const s = (laufender = new Scheduler(ctx, sampler));
    s.setStueck(tonleiter(0.3, 8));
    s.start(0);
    laufenLassen(s, ctx, 3.5);

    const zeitpunkte = new Map<number, number[]>();
    for (const t of toene) {
      const k = Math.round(t.wann * 1e6);
      zeitpunkte.set(k, [...(zeitpunkte.get(k) ?? []), t.lautstaerke]);
    }
    const paare = [...zeitpunkte.values()].filter((v) => v.length === 2);
    expect(paare.length).toBeGreaterThan(4);
    for (const p of paare) expect(Math.min(...p)).toBeLessThan(Math.max(...p));
  });

  it('aendert das Tempo ohne Sprung und mit sofortiger Wirkung', () => {
    const ctx = uhr();
    const { sampler, toene } = mitschnitt();
    const s = (laufender = new Scheduler(ctx, sampler));
    s.begleitungAn = false;
    s.setStueck(tonleiter(0.25, 40));
    s.start(0);
    laufenLassen(s, ctx, 2);

    const vorPosition = s.position;
    s.setTempo(50);
    expect(s.position).toBeCloseTo(vorPosition, 9);

    const vorher = toene.length;
    laufenLassen(s, ctx, 4);
    const nachher = toene.slice(vorher + 4); // die im Vorlauf bereits geplanten ueberspringen
    const abstaende = nachher.slice(1).map((t, i) => t.wann - nachher[i].wann);
    for (const a of abstaende) expect(a).toBeCloseTo(0.5, 3);
  });

  it('haelt die Position im Gleichlauf mit der Audiouhr', () => {
    const ctx = uhr();
    const { sampler } = mitschnitt();
    const s = (laufender = new Scheduler(ctx, sampler));
    s.setStueck(tonleiter(0.25, 40));
    s.start(0);
    laufenLassen(s, ctx, 3);
    // Start setzt den Anker 60 ms in die Zukunft
    expect(s.position).toBeCloseTo(3 - 0.06, 6);
  });

  it('schleift einen Abschnitt luecklos', () => {
    const ctx = uhr();
    const { sampler, toene } = mitschnitt();
    const s = (laufender = new Scheduler(ctx, sampler));
    s.begleitungAn = false;
    s.setStueck(tonleiter(0.25, 32));
    s.setSchleife({ von: 0, bis: 1.0 });
    s.start(0);
    laufenLassen(s, ctx, 5);

    const abstaende = toene.slice(1).map((t, i) => t.wann - toene[i].wann);
    const groessteAbweichung = Math.max(...abstaende.map((a) => Math.abs(a - 0.25)));
    expect(groessteAbweichung).toBeLessThan(0.0005);
    expect(toene.length).toBeGreaterThan(16);
  });

  it('laeuft an der Schleifennaht ohne Sprung in der Anzeige', () => {
    const ctx = uhr();
    const { sampler } = mitschnitt();
    const s = (laufender = new Scheduler(ctx, sampler));
    s.begleitungAn = false;
    s.setStueck(tonleiter(0.25, 32));
    s.setSchleife({ von: 0.5, bis: 2.0 });
    s.start(0.5);

    // die ersten Takte ueberspringen: der Anker liegt 60 ms in der Zukunft,
    // bis dahin steht die Position noch knapp vor dem Schleifenanfang
    laufenLassen(s, ctx, 0.2);

    let vorige = s.position;
    let groessterFehlsprung = 0;
    for (let i = 0; i < 200; i++) {
      ctx.currentTime += 0.025;
      s.takten();
      const jetzt = s.position;
      // zurueck darf es nur an der Naht gehen, und dann genau um die Schleifenlaenge
      const diff = jetzt - vorige;
      if (diff < 0) groessterFehlsprung = Math.max(groessterFehlsprung, Math.abs(diff + 1.5));
      expect(jetzt).toBeGreaterThanOrEqual(0.5 - 1e-9);
      expect(jetzt).toBeLessThanOrEqual(2.0 + 1e-9);
      vorige = jetzt;
    }
    expect(groessterFehlsprung).toBeLessThan(0.03);
  });

  it('springt Ton fuer Ton vor und zurueck', () => {
    const ctx = uhr();
    const { sampler, toene } = mitschnitt();
    const s = (laufender = new Scheduler(ctx, sampler));
    s.begleitungAn = false;
    s.setStueck(tonleiter(0.25, 8));
    expect(s.schritt(1)).toBe(1);
    expect(s.schritt(1)).toBe(2);
    expect(s.schritt(-1)).toBe(1);
    // jeder Schritt klingt - aus denselben Samples
    expect(toene.length).toBe(3);
    expect(s.position).toBeCloseTo(0.25, 6);
  });
});
