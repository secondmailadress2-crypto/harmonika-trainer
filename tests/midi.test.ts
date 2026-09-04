import { describe, expect, it } from 'vitest';
import { einstimmig, leseMidi } from '../src/core/midi';

/* Kleiner SMF-Schreiber, nur fuer den Test. */

function varlen(n: number): number[] {
  const aus = [n & 0x7f];
  n >>= 7;
  while (n > 0) {
    aus.unshift((n & 0x7f) | 0x80);
    n >>= 7;
  }
  return aus;
}

function kennung(s: string): number[] {
  return [...s].map((c) => c.charCodeAt(0));
}

function u32(n: number): number[] {
  return [(n >> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
}

interface TestEreignis {
  tick: number;
  bytes: number[];
}

function spur(ereignisse: TestEreignis[]): number[] {
  const daten: number[] = [];
  let letzter = 0;
  for (const e of [...ereignisse].sort((a, b) => a.tick - b.tick)) {
    daten.push(...varlen(e.tick - letzter), ...e.bytes);
    letzter = e.tick;
  }
  daten.push(...varlen(0), 0xff, 0x2f, 0x00);
  return [...kennung('MTrk'), ...u32(daten.length), ...daten];
}

function baueMidi(spuren: number[][][], teilung = 480, usProViertel = 500000): ArrayBuffer {
  const kopf = [...kennung('MThd'), ...u32(6), 0x00, 0x01, 0x00, spuren.length + 1, (teilung >> 8) & 255, teilung & 255];
  const tempoSpur = spur([
    { tick: 0, bytes: [0xff, 0x03, 5, ...kennung('Tempo')] },
    { tick: 0, bytes: [0xff, 0x51, 3, (usProViertel >> 16) & 255, (usProViertel >> 8) & 255, usProViertel & 255] },
  ]);
  const alles = [...kopf, ...tempoSpur, ...spuren.flatMap((s) => spur(s as unknown as TestEreignis[]))];
  return new Uint8Array(alles).buffer;
}

function note(kanal: number, midi: number, vonTick: number, bisTick: number, vel = 100): TestEreignis[] {
  return [
    { tick: vonTick, bytes: [0x90 | kanal, midi, vel] },
    { tick: bisTick, bytes: [0x80 | kanal, midi, 0] },
  ];
}

describe('MIDI-Import', () => {
  it('liest Noten mit Zeiten in Sekunden', () => {
    // 480 Ticks je Viertel, 500000 us je Viertel -> 120 bpm, Viertel = 0.5 s
    const roh = baueMidi([
      [
        ...note(0, 60, 0, 480),
        ...note(0, 62, 480, 960),
        ...note(0, 64, 960, 1920),
      ] as unknown as number[][],
    ]);
    const midi = leseMidi(roh);
    expect(midi.bpm).toBe(120);
    expect(midi.spuren.length).toBe(1);
    const noten = midi.spuren[0].noten;
    expect(noten.map((n) => n.midi)).toEqual([60, 62, 64]);
    expect(noten.map((n) => Math.round(n.start * 1000))).toEqual([0, 500, 1000]);
    expect(noten.map((n) => Math.round(n.dur * 1000))).toEqual([500, 500, 1000]);
    expect(midi.dauer).toBeCloseTo(2.0, 6);
  });

  it('haelt mehrere Spuren auseinander und misst ihre Dichte', () => {
    const roh = baueMidi([
      [...note(0, 60, 0, 480), ...note(0, 62, 480, 960)] as unknown as number[][],
      [
        ...note(1, 48, 0, 960),
        ...note(1, 52, 0, 960),
        ...note(1, 55, 0, 960),
      ] as unknown as number[][],
    ]);
    const midi = leseMidi(roh);
    expect(midi.spuren.length).toBe(2);
    expect(midi.spuren[0].dichte).toBeCloseTo(1, 2);
    expect(midi.spuren[1].dichte).toBeCloseTo(3, 2); // Akkord aus drei Toenen
  });

  it('kennt den laufenden Status', () => {
    // zweite Note ohne Statusbyte
    const daten: TestEreignis[] = [
      { tick: 0, bytes: [0x90, 60, 100] },
      { tick: 240, bytes: [60, 0] }, // laufender Status: Note aus per Velocity 0
      { tick: 240, bytes: [62, 100] },
      { tick: 480, bytes: [62, 0] },
    ];
    const roh = baueMidi([daten as unknown as number[][]]);
    const midi = leseMidi(roh);
    expect(midi.spuren[0].noten.map((n) => n.midi)).toEqual([60, 62]);
  });

  it('weist Dateien ohne MThd zurueck', () => {
    expect(() => leseMidi(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer)).toThrow();
  });
});

describe('Mehrstimmig zu einstimmig', () => {
  it('laesst bei gleichem Einsatz den lauteren gewinnen', () => {
    const aus = einstimmig([
      { midi: 60, start: 0, dur: 1, vel: 0.4 },
      { midi: 64, start: 0, dur: 1, vel: 0.9 },
    ]);
    expect(aus.map((n) => n.midi)).toEqual([64]);
  });

  it('nimmt bei gleicher Lautstaerke den hoeheren', () => {
    const aus = einstimmig([
      { midi: 60, start: 0, dur: 1, vel: 0.7 },
      { midi: 67, start: 0, dur: 1, vel: 0.7 },
    ]);
    expect(aus.map((n) => n.midi)).toEqual([67]);
  });

  it('schneidet den vorigen Ton am spaeteren Einsatz ab', () => {
    const aus = einstimmig([
      { midi: 60, start: 0, dur: 1.0, vel: 0.8 },
      { midi: 62, start: 0.6, dur: 0.5, vel: 0.8 },
    ]);
    expect(aus.map((n) => n.midi)).toEqual([60, 62]);
    expect(aus[0].dur).toBeCloseTo(0.6, 6);
  });

  it('laesst getrennte Toene unangetastet', () => {
    const noten = [
      { midi: 60, start: 0, dur: 0.4, vel: 0.8 },
      { midi: 62, start: 0.5, dur: 0.4, vel: 0.8 },
      { midi: 64, start: 1.0, dur: 0.4, vel: 0.8 },
    ];
    expect(einstimmig(noten)).toEqual(noten);
  });

  it('laesst nach dem Reduzieren keine Ueberlappung uebrig', () => {
    const noten = Array.from({ length: 40 }, (_, i) => ({
      midi: 55 + (i % 12),
      start: i * 0.1,
      dur: 0.45,
      vel: 0.3 + ((i * 7) % 10) / 20,
    }));
    const aus = einstimmig(noten);
    for (let i = 0; i < aus.length - 1; i++) {
      expect(aus[i].start + aus[i].dur).toBeLessThanOrEqual(aus[i + 1].start + 1e-6);
    }
  });
});
