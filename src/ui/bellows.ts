import type { GegriffeneNote } from '../core/solver';
import { midiZuName } from '../core/notes';

/** Balganzeige: Richtung gross, Fuellstand daneben - man muss sehen, wann es eng wird. */
export class Balganzeige {
  private richtungEl!: HTMLElement;
  private fuellungEl!: HTMLElement;
  private restEl!: HTMLElement;

  constructor(
    private readonly wirt: HTMLElement,
    private readonly stufen = 33,
  ) {
    this.baue();
  }

  private baue() {
    this.wirt.replaceChildren();
    const kopf = el('div', 'karte-kopf', [el('h2', '', 'Balg')]);
    this.richtungEl = el('div', 'balg-richtung', '—');
    const balken = el('div', 'balg-balken');
    this.fuellungEl = el('div', 'balg-fuellung');
    this.fuellungEl.style.width = '50%';
    balken.appendChild(this.fuellungEl);
    const marken = el('div', 'balg-marken', [
      el('span', '', 'zu'),
      (this.restEl = el('span', '', '')),
      el('span', '', 'offen'),
    ]);
    this.wirt.append(kopf, this.richtungEl, balken, marken);
  }

  zeige(g: GegriffeneNote | null, kapazitaetSekunden: number) {
    const richtung = g?.griff?.richtung ?? null;
    this.richtungEl.textContent = richtung === 'druck' ? 'Druck' : richtung === 'zug' ? 'Zug' : '—';
    this.richtungEl.className = `balg-richtung ${richtung ?? ''}`;

    const stand = g?.balgstand ?? (this.stufen - 1) / 2;
    const anteil = stand / (this.stufen - 1);
    this.fuellungEl.style.width = `${(anteil * 100).toFixed(1)}%`;

    // Wie viel Spiel bleibt in der gerade laufenden Richtung?
    const restStufen = richtung === 'zug' ? this.stufen - 1 - stand : stand;
    const restSekunden = (restStufen / (this.stufen - 1)) * kapazitaetSekunden;
    this.restEl.textContent = richtung ? `noch ${restSekunden.toFixed(1)} s` : '';
    this.restEl.style.color = restSekunden < 0.8 ? 'var(--warnung)' : '';
  }
}

/** Ableser: aktueller Ton mit Reihe, Knopf und Richtung, naechster blass davor. */
export class Ableser {
  private tonEl!: HTMLElement;
  private griffEl!: HTMLElement;
  private naechsteEl!: HTMLElement;

  constructor(private readonly wirt: HTMLElement) {
    this.baue();
  }

  private baue() {
    this.wirt.replaceChildren();
    this.tonEl = el('div', 'ableser-jetzt', '—');
    this.griffEl = el('div', 'ableser-griff', 'kein Stück geladen');
    this.naechsteEl = el('div', 'ableser-naechste', '');
    this.wirt.append(el('div', 'karte-kopf', [el('h2', '', 'Ableser')]), this.tonEl, this.griffEl, this.naechsteEl);
  }

  zeige(jetzt: GegriffeneNote | null, naechste: GegriffeneNote | null) {
    this.tonEl.textContent = jetzt ? midiZuName(jetzt.note.midi) : '—';
    // Vor dem ersten Ton ist sehr wohl ein Stueck geladen - es hat nur einen Auftakt.
    this.griffEl.textContent = jetzt
      ? griffText(jetzt)
      : naechste
        ? 'gleich geht es los'
        : 'kein Stück geladen';
    this.griffEl.style.color = jetzt && !jetzt.griff ? 'var(--warnung)' : '';
    this.naechsteEl.textContent = naechste
      ? `nächster  ${midiZuName(naechste.note.midi)}   ${griffText(naechste)}`
      : '';
  }
}

export function griffText(g: GegriffeneNote): string {
  if (!g.griff) return 'nicht greifbar';
  const b = g.begleitung ? `  +  ${midiZuName(g.begleitung.griff.midi)} (R${g.begleitung.griff.reihe}/${g.begleitung.griff.knopf})` : '';
  const luft = g.luftwarnung ? '  ⚠ Luft' : '';
  return `Reihe ${g.griff.reihe} · Knopf ${g.griff.knopf} · ${g.griff.richtung === 'druck' ? 'Druck' : 'Zug'}${b}${luft}`;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  klasse = '',
  inhalt?: string | Node[],
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (klasse) e.className = klasse;
  if (typeof inhalt === 'string') e.textContent = inhalt;
  else if (Array.isArray(inhalt)) e.append(...inhalt);
  return e;
}
