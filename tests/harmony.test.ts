import { describe, expect, it } from 'vitest';
import { ladeLayout } from './hilfe';
import { findeBegleitung, tonleiterVon } from '../src/core/harmony';
import { loese } from '../src/core/solver';
import { textZuNoten, ALLE_MEINE_ENTCHEN } from '../src/core/songs';
import { nameZuMidi } from '../src/core/notes';

const layout = ladeLayout();

describe('Zweite Stimme', () => {
  const noten = textZuNoten(ALLE_MEINE_ENTCHEN, 120);
  const ergebnis = loese(layout, noten);

  it('benutzt ausschliesslich Terzen und Sexten', () => {
    for (const n of ergebnis.noten) {
      if (!n.begleitung) continue;
      expect([3, 4, 8, 9]).toContain(n.begleitung.intervall);
    }
  });

  it('haelt immer dieselbe Balgrichtung', () => {
    for (const n of ergebnis.noten) {
      if (!n.begleitung || !n.griff) continue;
      expect(n.begleitung.griff.richtung).toBe(n.griff.richtung);
    }
  });

  it('bleibt in Reichweite derselben Hand', () => {
    for (const n of ergebnis.noten) {
      if (!n.begleitung || !n.griff) continue;
      expect(Math.abs(n.begleitung.griff.reihe - n.griff.reihe)).toBeLessThanOrEqual(1);
      expect(Math.abs(n.begleitung.griff.knopf - n.griff.knopf)).toBeLessThanOrEqual(3);
    }
  });

  it('findet fuer den Grossteil der Toene eine Begleitung, meist in derselben Reihe', () => {
    const k = ergebnis.kennzahlen;
    expect(k.begleitungGefunden / k.spielbar).toBeGreaterThan(0.8);
    expect(k.begleitungGleicheReihe / Math.max(1, k.begleitungGefunden)).toBeGreaterThan(0.8);
  });

  it('bleibt in der Tonleiter des Stuecks', () => {
    const tonleiter = tonleiterVon(noten);
    for (const n of ergebnis.noten) {
      if (!n.begleitung) continue;
      expect(tonleiter.has(((n.begleitung.griff.midi % 12) + 12) % 12)).toBe(true);
    }
  });

  it('liefert keine Quarten oder Quinten', () => {
    const tonleiter = new Set([0, 2, 4, 5, 7, 9, 11]);
    for (const griff of layout.griffeFuer(nameZuMidi('G4'))) {
      const b = findeBegleitung(layout, griff, tonleiter);
      if (b) expect([5, 7]).not.toContain(b.intervall);
    }
  });
});
