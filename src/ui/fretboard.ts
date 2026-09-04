import type { Griff, Layout, Richtung } from '../core/layout';
import { midiZuName } from '../core/notes';

export type Ausrichtung = 'hoch' | 'quer';
export type Beschriftung = 'druck' | 'zug' | 'nummer';
/** Welche Reihe liegt oben - 'eins' = G-Reihe, 'vier' = B-Reihe. */
export type Reihenfolge = 'eins' | 'vier';

export interface GriffbrettAnzeige {
  melodie: Griff | null;
  begleitung: Griff | null;
  naechste: Griff | null;
}

const NS = 'http://www.w3.org/2000/svg';
const RADIUS = 15;
const ABSTAND = 38;
const REIHEN_ABSTAND = 52;
const SCHRAEG = 5;
const RAND = 54;

interface KnopfKnoten {
  reihe: number;
  knopf: number;
  kreis: SVGCircleElement;
  ring: SVGCircleElement;
  text: SVGTextElement;
}

/**
 * Griffbrett mit allen vier Reihen in echter Staffelung:
 * die Reihen enden bassseitig buendig, kinnseitig treppt jede Reihe
 * um einen Knopf zurueck. Knopf 1 ist oben (kinnseitig).
 */
export class Griffbrett {
  private knoepfe: KnopfKnoten[] = [];
  private letzte: GriffbrettAnzeige = { melodie: null, begleitung: null, naechste: null };
  private beschriftung: Beschriftung = 'druck';
  private ausrichtung: Ausrichtung = 'quer';
  /**
   * Auf dem Instrument des Besitzers liegt die kurze B-Reihe oben und die
   * lange G-Reihe unten. Wer die Anzeige andersherum aufbaut, muss bei jedem
   * Griff umdenken - darum ist das die Voreinstellung.
   */
  private reihenfolge: Reihenfolge = 'vier';

  constructor(
    private readonly wirt: HTMLElement,
    private layout: Layout,
    private readonly onKnopf?: (reihe: number, knopf: number, richtung: Richtung) => void,
  ) {
    this.zeichne();
  }

  setLayout(layout: Layout) {
    this.layout = layout;
    this.zeichne();
  }

  setAusrichtung(a: Ausrichtung) {
    this.ausrichtung = a;
    this.zeichne();
  }

  setBeschriftung(b: Beschriftung) {
    this.beschriftung = b;
    this.beschrifte();
  }

  setReihenfolge(r: Reihenfolge) {
    this.reihenfolge = r;
    this.zeichne();
  }

  get aktuelleBeschriftung(): Beschriftung {
    return this.beschriftung;
  }

  /** Anzeigeplatz quer zu den Reihen - hier und nur hier wird gespiegelt. */
  private querPlatz(reiheIdx: number): number {
    return this.reihenfolge === 'vier' ? this.layout.reihen.length - 1 - reiheIdx : reiheIdx;
  }

  /**
   * `versatz` ist die kinnseitige Treppung und gehoert zur Reihe selbst
   * (Reihe 1 faengt ganz vorn an, Reihe 4 drei Knoepfe spaeter, bassseitig
   * enden alle buendig). `querPlatz` ist dagegen nur die Anzeigereihenfolge.
   * Die beiden duerfen nicht derselbe Wert sein, sonst kippt beim Spiegeln
   * auch die Treppung.
   */
  private position(versatz: number, querPlatz: number, knopf: number): { x: number; y: number } {
    const laengs = (knopf - 1 + versatz) * ABSTAND;
    const quer = querPlatz * REIHEN_ABSTAND + (knopf - 1) * -SCHRAEG * 0.18;
    return this.ausrichtung === 'hoch'
      ? { x: RAND + quer, y: RAND + laengs }
      : { x: RAND + laengs, y: RAND + quer };
  }

  private zeichne() {
    this.wirt.replaceChildren();
    this.knoepfe = [];

    const maxLaengs = Math.max(
      ...this.layout.reihen.map((r, i) => (r.knoepfe.length - 1 + i) * ABSTAND),
    );
    const maxQuer = (this.layout.reihen.length - 1) * REIHEN_ABSTAND;
    const breite = this.ausrichtung === 'hoch' ? maxQuer + 2 * RAND : maxLaengs + 2 * RAND;
    const hoehe = this.ausrichtung === 'hoch' ? maxLaengs + 2 * RAND + 16 : maxQuer + 2 * RAND + 16;

    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${breite} ${hoehe}`);
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    svg.setAttribute('width', String(breite));
    svg.setAttribute('height', String(hoehe));

    this.layout.reihen.forEach((reihe, i) => {
      const platz = this.querPlatz(i);

      // Reihentitel kinnseitig vor dem ersten Knopf
      const kopf = this.position(i, platz, 1);
      const abstand = 32;
      const titel = document.createElementNS(NS, 'text');
      titel.setAttribute('class', 'gb-reihe-titel');
      titel.setAttribute('x', String(this.ausrichtung === 'hoch' ? kopf.x : kopf.x - abstand));
      titel.setAttribute('y', String((this.ausrichtung === 'hoch' ? kopf.y - abstand : kopf.y) + 4));
      titel.textContent = `${reihe.nr} · ${reihe.tonart}`;
      svg.appendChild(titel);

      for (const k of reihe.knoepfe) {
        const p = this.position(i, platz, k.knopf);
        const gruppe = document.createElementNS(NS, 'g');

        const kreis = document.createElementNS(NS, 'circle');
        kreis.setAttribute('cx', String(p.x));
        kreis.setAttribute('cy', String(p.y));
        kreis.setAttribute('r', String(RADIUS));
        kreis.setAttribute('class', 'gb-knopf');
        if (k.druckDefekt || k.zugDefekt) kreis.classList.add('defekt');
        kreis.addEventListener('click', () => {
          const richtung: Richtung = this.beschriftung === 'zug' ? 'zug' : 'druck';
          this.onKnopf?.(reihe.nr, k.knopf, richtung);
        });
        const titelEl = document.createElementNS(NS, 'title');
        titelEl.textContent = beschreibung(reihe.nr, k.knopf, k.druck, k.zug, k.zugDefekt);
        kreis.appendChild(titelEl);

        const ring = document.createElementNS(NS, 'circle');
        ring.setAttribute('cx', String(p.x));
        ring.setAttribute('cy', String(p.y));
        ring.setAttribute('r', String(RADIUS + 4));
        ring.setAttribute('class', 'gb-ring');
        ring.setAttribute('visibility', 'hidden');

        const text = document.createElementNS(NS, 'text');
        text.setAttribute('x', String(p.x));
        text.setAttribute('y', String(p.y + 3.2));
        text.setAttribute('class', 'gb-text');

        gruppe.append(kreis, ring, text);
        svg.appendChild(gruppe);
        this.knoepfe.push({ reihe: reihe.nr, knopf: k.knopf, kreis, ring, text });
      }
    });

    this.wirt.appendChild(svg);
    this.beschrifte();
    this.zeige(this.letzte);
  }

  private beschrifte() {
    for (const kn of this.knoepfe) {
      const k = this.layout.knopfAt(kn.reihe, kn.knopf)!;
      if (this.beschriftung === 'nummer') {
        kn.text.textContent = String(kn.knopf);
      } else if (this.beschriftung === 'zug') {
        kn.text.textContent = k.zugDefekt ? 'Luft' : k.zug === null ? '–' : midiZuName(k.zug);
      } else {
        kn.text.textContent = k.druckDefekt ? 'Luft' : k.druck === null ? '–' : midiZuName(k.druck);
      }
    }
  }

  zeige(anzeige: GriffbrettAnzeige) {
    this.letzte = anzeige;
    for (const kn of this.knoepfe) {
      const istMelodie = passt(anzeige.melodie, kn);
      const istBegleitung = passt(anzeige.begleitung, kn);
      const istNaechste = !istMelodie && passt(anzeige.naechste, kn);

      const k = this.layout.knopfAt(kn.reihe, kn.knopf)!;
      const defekt = k.druckDefekt || k.zugDefekt;
      kn.kreis.setAttribute(
        'class',
        [
          'gb-knopf',
          defekt ? 'defekt' : '',
          istMelodie ? `melodie-${anzeige.melodie!.richtung}` : '',
          istNaechste ? 'nächste' : '',
        ]
          .filter(Boolean)
          .join(' '),
      );
      kn.text.setAttribute('class', istMelodie ? 'gb-text hell' : 'gb-text');

      if (istBegleitung) {
        kn.ring.setAttribute('visibility', 'visible');
        kn.ring.setAttribute('class', `gb-ring ${anzeige.begleitung!.richtung}`);
      } else {
        kn.ring.setAttribute('visibility', 'hidden');
      }
    }
  }
}

function passt(g: Griff | null, kn: KnopfKnoten): boolean {
  return !!g && g.reihe === kn.reihe && g.knopf === kn.knopf;
}

function beschreibung(
  reihe: number,
  knopf: number,
  druck: number | null,
  zug: number | null,
  zugDefekt: boolean,
): string {
  const d = druck === null ? '–' : midiZuName(druck);
  const z = zugDefekt ? 'defekt (nur Luft)' : zug === null ? '–' : midiZuName(zug);
  return `Reihe ${reihe}, Knopf ${knopf}\nDruck: ${d}\nZug: ${z}`;
}
