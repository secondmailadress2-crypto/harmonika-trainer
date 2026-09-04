import { describe, expect, it } from 'vitest';
import { ladeLayout } from './hilfe';
import { midiZuName, nameZuMidi, midiZuHz } from '../src/core/notes';
import { textZuNoten } from '../src/core/songs';

const layout = ladeLayout();

describe('Deutsche Tonnamen', () => {
  it('rechnet hin und zurueck', () => {
    for (const n of ['C3', 'Cis5', 'Es4', 'Fis3', 'As4', 'B3', 'H5', 'A6', 'G6']) {
      expect(midiZuName(nameZuMidi(n))).toBe(n);
    }
  });

  it('unterscheidet B und H', () => {
    expect(nameZuMidi('B4')).toBe(70);
    expect(nameZuMidi('H4')).toBe(71);
  });

  it('setzt C4 auf 60', () => {
    expect(nameZuMidi('C4')).toBe(60);
    expect(nameZuMidi('A4')).toBe(69);
    expect(midiZuHz(69)).toBeCloseTo(440, 6);
  });

  it('kennt enharmonische Schreibweisen', () => {
    expect(nameZuMidi('Des4')).toBe(nameZuMidi('Cis4'));
    expect(nameZuMidi('Ges4')).toBe(nameZuMidi('Fis4'));
    expect(nameZuMidi('Gis4')).toBe(nameZuMidi('As4'));
  });

  it('weist Unsinn zurueck', () => {
    expect(() => nameZuMidi('X4')).toThrow();
    expect(() => nameZuMidi('C')).toThrow();
  });
});

describe('Gemessene Belegung', () => {
  it('hat 46 Diskantknoepfe', () => {
    expect(layout.anzahlKnoepfe()).toBe(46);
    expect(layout.reihen.map((r) => r.knoepfe.length)).toEqual([13, 12, 11, 10]);
  });

  it('umfasst C3 bis B6 mit 39 Tonhoehen', () => {
    const u = layout.umfang();
    expect(midiZuName(u.tief)).toBe('C3');
    expect(midiZuName(u.hoch)).toBe('B6');
    expect(u.anzahl).toBe(39);
  });

  it('enthaelt alle zwoelf Tonklassen', () => {
    const klassen = new Set(layout.alleToene().map((m) => m % 12));
    expect(klassen.size).toBe(12);
  });

  it('berechnet die richtungsgebundenen Toene aus dem Layout', () => {
    const { nurDruck, nurZug } = layout.richtungsgebundeneToene();
    expect(nurDruck.map(midiZuName)).toEqual(['C3', 'D3', 'E3', 'F6', 'A6', 'B6']);
    expect(nurZug.map(midiZuName)).toEqual(['Fis3', 'Es4', 'Fis4', 'Es5', 'Fis5', 'Es6']);
  });

  it('kennt Reihe 1 Knopf 13 als auf Zug defekt', () => {
    const k = layout.knopfAt(1, 13)!;
    expect(midiZuName(k.druck!)).toBe('G6');
    expect(k.zug).toBeNull();
    expect(k.zugDefekt).toBe(true);
    expect(layout.griffeFuer(nameZuMidi('G6')).some((g) => g.richtung === 'zug' && g.reihe === 1))
      .toBe(false);
  });

  it('kennt die Gleichtoene', () => {
    for (const [reihe, knopf] of [[1, 1], [1, 2], [2, 6]] as const) {
      const k = layout.knopfAt(reihe, knopf)!;
      expect(k.druck).toBe(k.zug);
    }
  });

  it('hat kein A4 in Reihe 2', () => {
    expect(layout.griffeFuer(nameZuMidi('A4')).some((g) => g.reihe === 2)).toBe(false);
    expect(layout.griffeFuer(nameZuMidi('A4')).map((g) => g.reihe).sort()).toEqual([1, 3, 4]);
  });

  it('ueberlebt Export und erneuten Import', () => {
    const kopie = layout.kopie();
    expect(kopie.alleToene()).toEqual(layout.alleToene());
    expect(kopie.knopfAt(1, 13)!.zugDefekt).toBe(true);
  });

  it('rechnet nach einer Reihenverschiebung neu', () => {
    const k = layout.kopie();
    k.verschiebeReihe(4, 12);
    expect(midiZuName(k.knopfAt(4, 1)!.druck!)).toBe('B4');
  });
});

describe('Textnotation', () => {
  it('haelt die Dauer fest, bis sie neu gesetzt wird', () => {
    const n = textZuNoten('C4/8 D4 E4/4 F4', 120);
    expect(n.map((x) => Math.round(x.dur * 1000))).toEqual([245, 245, 490, 490]);
    expect(n.map((x) => Math.round(x.start * 1000))).toEqual([0, 250, 500, 1000]);
  });

  it('kennt Pausen und punktierte Werte', () => {
    const n = textZuNoten('C4/4. P/4 D4/4', 120);
    expect(n.length).toBe(2);
    expect(n[1].start).toBeCloseTo(0.75 + 0.5, 6);
  });

  it('kennt gleichzeitige Toene', () => {
    const n = textZuNoten('C4,E4/4', 120);
    expect(n.length).toBe(2);
    expect(n[0].start).toBe(n[1].start);
  });
});
