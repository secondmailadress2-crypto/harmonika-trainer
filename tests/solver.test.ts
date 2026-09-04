import { describe, expect, it } from 'vitest';
import { ladeLayout } from './hilfe';
import { loese, transpositionsTabelle, STANDARD_OPTIONEN } from '../src/core/solver';
import { textZuNoten, ALLE_MEINE_ENTCHEN } from '../src/core/songs';
import { nameZuMidi } from '../src/core/notes';
import type { Note } from '../src/core/harmony';

const layout = ladeLayout();

describe('Regressionsfall 1: Alle meine Entchen in C', () => {
  const ergebnis = loese(layout, textZuNoten(ALLE_MEINE_ENTCHEN, 120));

  it('loest vollstaendig', () => {
    expect(ergebnis.kennzahlen.spielbar).toBe(ergebnis.kennzahlen.gesamt);
  });

  it('spielt den C-Griff in Reihe 2 auf den Knoepfen 4-6', () => {
    // Ausnahme mit Ansage: A4 gibt es in Reihe 2 nicht (Gleichton auf Knopf 6
    // verdraengt es), also weichen die A-Phrasen und der Ton unmittelbar
    // dazwischen in die Nachbarreihe aus. Alles andere gehoert nach Reihe 2.
    const istA = (i: number) => ergebnis.noten[i]?.note.midi === 69;
    for (const n of ergebnis.noten) {
      expect(n.griff, `Note ${n.index} ohne Griff`).not.toBeNull();
      if (n.griff!.reihe === 2) {
        expect(n.griff!.knopf).toBeGreaterThanOrEqual(4);
        expect(n.griff!.knopf).toBeLessThanOrEqual(6);
      } else {
        const nachbarschaftA = istA(n.index) || istA(n.index - 1) || istA(n.index + 1);
        expect(nachbarschaftA, `Note ${n.index} verlaesst Reihe 2 ohne Grund`).toBe(true);
      }
    }
    const inReihe2 = ergebnis.noten.filter((n) => n.griff!.reihe === 2).length;
    expect(inReihe2 / ergebnis.noten.length).toBeGreaterThan(0.6);
  });

  it('legt C4 D4 E4 F4 auf die Knoepfe 4 und 5 der zweiten Reihe', () => {
    const erwartet: Record<number, [number, string]> = {
      60: [4, 'druck'],
      62: [4, 'zug'],
      64: [5, 'druck'],
      65: [5, 'zug'],
    };
    for (const n of ergebnis.noten) {
      const soll = erwartet[n.note.midi];
      if (!soll) continue;
      expect([n.griff!.reihe, n.griff!.knopf, n.griff!.richtung]).toEqual([2, soll[0], soll[1]]);
    }
  });

  it('haelt den Lehrbuch-Wechsel Druck/Zug ein', () => {
    const erwartet: Record<number, string> = { 60: 'druck', 62: 'zug', 64: 'druck', 65: 'zug' };
    for (const n of ergebnis.noten) {
      const soll = erwartet[n.note.midi];
      if (soll) expect(n.griff!.richtung).toBe(soll);
    }
  });

  it('holt A4 aus einer Nachbarreihe - in Reihe 2 gibt es kein A4', () => {
    const a4 = ergebnis.noten.filter((n) => n.note.midi === 69);
    expect(a4.length).toBe(8);
    // Belegt durch die Messung: Reihe 2 hat A4 weder auf Druck noch auf Zug.
    expect(layout.griffeFuer(69).some((g) => g.reihe === 2)).toBe(false);
    for (const n of a4) {
      expect(Math.abs(n.griff!.reihe - 2)).toBeLessThanOrEqual(1);
    }
  });

  it('springt nicht wild ueber die Reihen', () => {
    const reihen = new Set(ergebnis.noten.map((n) => n.griff!.reihe));
    expect(reihen.size).toBeLessThanOrEqual(2);
  });
});

describe('Regressionsfall 2: Lauf aus 32 Sechzehnteln', () => {
  // F4 G4 H4 D5 - liegt geschlossen auf Zug in Reihe 2, Knoepfe 5-8.
  const muster = ['F4', 'G4', 'H4', 'D5'];
  const laenge = 0.125; // Sechzehntel bei 120 bpm
  const noten: Note[] = Array.from({ length: 32 }, (_, i) => ({
    midi: nameZuMidi(muster[i % 4]),
    start: i * laenge,
    dur: laenge,
  }));

  const ergebnis = loese(layout, noten);

  it('bekommt keine kuenstlichen Balgwechsel', () => {
    expect(ergebnis.kennzahlen.balgwechsel).toBe(0);
  });

  it('bleibt in Reihe 2 auf Zug', () => {
    for (const n of ergebnis.noten) {
      expect(n.griff!.reihe).toBe(2);
      expect(n.griff!.richtung).toBe('zug');
    }
  });

  it('braucht keine Luftlockerung', () => {
    expect(ergebnis.kennzahlen.luftstellen).toEqual([]);
  });
});

describe('Regressionsfall 3: viele lange Toene', () => {
  const folge = ['C4', 'E4', 'G4', 'E4', 'F4', 'A4', 'C5', 'A4', 'G4', 'H4', 'D5', 'H4'];
  const laenge = 1.0;
  const noten: Note[] = folge.map((n, i) => ({
    midi: nameZuMidi(n),
    start: i * laenge,
    dur: laenge,
  }));
  const ergebnis = loese(layout, noten);

  it('wird nicht komplett auf Zug geloest', () => {
    const zug = ergebnis.noten.filter((n) => n.griff?.richtung === 'zug').length;
    expect(zug).toBeLessThan(ergebnis.noten.length);
    expect(ergebnis.kennzahlen.balgwechsel).toBeGreaterThan(0);
  });

  it('haelt die laengste Strecke unter der Balgkapazitaet', () => {
    expect(ergebnis.kennzahlen.laengsteStrecke).toBeLessThanOrEqual(
      STANDARD_OPTIONEN.bellowsCapacity + 1e-9,
    );
  });

  it('laeuft nie ueber den Balgweg hinaus', () => {
    for (const n of ergebnis.noten) {
      expect(n.balgstand).toBeGreaterThanOrEqual(0);
      expect(n.balgstand).toBeLessThanOrEqual(STANDARD_OPTIONEN.bellowsSteps - 1);
    }
  });
});

describe('Instrumentgrenzen', () => {
  it('schlaegt Reihe 1 Knopf 13 nie auf Zug vor', () => {
    const alle = layout.alleToene();
    const noten: Note[] = alle.map((midi, i) => ({ midi, start: i * 0.3, dur: 0.28 }));
    const ergebnis = loese(layout, noten);
    for (const n of ergebnis.noten) {
      if (!n.griff) continue;
      const verboten = n.griff.reihe === 1 && n.griff.knopf === 13 && n.griff.richtung === 'zug';
      expect(verboten).toBe(false);
    }
  });

  it('spielt richtungsgebundene Toene in der einzig moeglichen Richtung', () => {
    const { nurDruck, nurZug } = layout.richtungsgebundeneToene();
    const noten: Note[] = [...nurDruck, ...nurZug].map((midi, i) => ({
      midi,
      start: i * 0.5,
      dur: 0.4,
    }));
    const ergebnis = loese(layout, noten);
    for (const n of ergebnis.noten) {
      if (nurDruck.includes(n.note.midi)) expect(n.griff!.richtung).toBe('druck');
      if (nurZug.includes(n.note.midi)) expect(n.griff!.richtung).toBe('zug');
    }
  });

  it('meldet nicht spielbare Toene', () => {
    const noten: Note[] = [
      { midi: nameZuMidi('C2'), start: 0, dur: 0.5 },
      { midi: nameZuMidi('C4'), start: 0.5, dur: 0.5 },
      { midi: nameZuMidi('C2'), start: 1, dur: 0.5 },
    ];
    const ergebnis = loese(layout, noten);
    expect(ergebnis.kennzahlen.spielbar).toBe(1);
    expect(ergebnis.kennzahlen.nichtSpielbar[0]).toMatchObject({ name: 'C2', anzahl: 2 });
  });
});

describe('Transposition', () => {
  it('sortiert nach spielbaren Toenen, dann Balgwechseln, dann Abstand', () => {
    // Ein Stueck in Des, das auf dieser Harmonika kaum geht.
    const folge = ['Cis4', 'Es4', 'F4', 'Fis4', 'As4', 'B4', 'C5'];
    const noten: Note[] = folge.map((n, i) => ({ midi: nameZuMidi(n), start: i * 0.5, dur: 0.45 }));
    const tabelle = transpositionsTabelle(layout, noten);
    expect(tabelle.length).toBe(25);
    expect(tabelle[0].spielbar).toBeGreaterThanOrEqual(
      tabelle[tabelle.length - 1].spielbar,
    );
    const original = tabelle.find((z) => z.halbtoene === 0)!;
    expect(tabelle[0].spielbar).toBeGreaterThanOrEqual(original.spielbar);
  });
});

describe('Regler bellowsChange', () => {
  const folge = ['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'H4', 'C5'];
  const noten: Note[] = folge.map((n, i) => ({ midi: nameZuMidi(n), start: i * 0.4, dur: 0.38 }));

  it('weniger Balgwechsel, wenn der Wechsel teurer wird', () => {
    const billig = loese(layout, noten, { bellowsChange: 0.2 });
    const teuer = loese(layout, noten, { bellowsChange: 25 });
    expect(teuer.kennzahlen.balgwechsel).toBeLessThanOrEqual(billig.kennzahlen.balgwechsel);
  });
});
