import type { Scheduler } from '../audio/scheduler';
import type { GegriffeneNote } from '../core/solver';
import { el } from './bellows';
import { zaehle } from '../zaehler';

const FARBE = {
  druck: '#e0a458',
  zug: '#7b86ff',
  fehlt: '#d2504a',
  luft: '#f7f8f8',
  grund: '#010102',
  raster: '#23252a',
  schleife: 'rgba(94, 106, 210, 0.22)',
};

export interface TransportEreignisse {
  onAenderung?: () => void;
}

export class Transport {
  private noten: GegriffeneNote[] = [];
  private dauer = 0;
  private leinwand!: HTMLCanvasElement;
  private zeiger!: HTMLElement;
  private zeitEl!: HTMLElement;
  private startKnopf!: HTMLButtonElement;
  private schleifeKnopf!: HTMLButtonElement;
  private metronomKnopf!: HTMLButtonElement;
  private tempoEl!: HTMLElement;
  private balken!: HTMLElement;

  constructor(
    private readonly wirt: HTMLElement,
    private readonly scheduler: Scheduler,
    private readonly ereignisse: TransportEreignisse = {},
  ) {
    this.baue();
  }

  private baue() {
    this.wirt.replaceChildren();

    this.startKnopf = el('button', 'knopf knopf-primaer knopf-gross', 'Start');
    this.startKnopf.onclick = () => this.umschalten();

    const zurueck = el('button', 'knopf', '◂ Ton');
    zurueck.onclick = () => {
      this.scheduler.schritt(-1);
      this.aktualisiereKnoepfe();
      this.ereignisse.onAenderung?.();
    };
    const vor = el('button', 'knopf', 'Ton ▸');
    vor.onclick = () => {
      this.scheduler.schritt(1);
      this.aktualisiereKnoepfe();
      this.ereignisse.onAenderung?.();
    };
    const anfang = el('button', 'knopf', '⏮');
    anfang.onclick = () => {
      this.scheduler.springe(0);
      this.ereignisse.onAenderung?.();
    };

    const tempoRegler = document.createElement('input');
    tempoRegler.type = 'range';
    tempoRegler.min = '20';
    tempoRegler.max = '150';
    tempoRegler.step = '1';
    tempoRegler.value = '100';
    this.tempoEl = el('span', '', '100 %');
    tempoRegler.oninput = () => {
      this.scheduler.setTempo(Number(tempoRegler.value));
      this.tempoEl.textContent = `${tempoRegler.value} %`;
    };

    this.metronomKnopf = el('button', 'knopf', 'Metronom');
    this.metronomKnopf.onclick = () => {
      this.scheduler.metronom = !this.scheduler.metronom;
      this.metronomKnopf.classList.toggle('aktiv', this.scheduler.metronom);
    };

    const begleitung = el('button', 'knopf aktiv', 'Begleitung');
    begleitung.onclick = () => {
      this.scheduler.begleitungAn = !this.scheduler.begleitungAn;
      begleitung.classList.toggle('aktiv', this.scheduler.begleitungAn);
    };

    this.schleifeKnopf = el('button', 'knopf', 'Schleife löschen');
    this.schleifeKnopf.disabled = true;
    this.schleifeKnopf.onclick = () => {
      this.scheduler.setSchleife(null);
      this.schleifeKnopf.disabled = true;
      this.zeichne();
    };

    this.zeitEl = el('div', 'zeitanzeige', '0:00.0 / 0:00.0');

    const reihe1 = el('div', 'transport-reihe', [
      anfang,
      zurueck,
      this.startKnopf,
      vor,
      el('div', 'transport-regler', [el('span', '', 'Tempo'), tempoRegler, this.tempoEl]),
      this.metronomKnopf,
      begleitung,
      this.schleifeKnopf,
      this.zeitEl,
    ]);
    this.zeitEl.style.marginLeft = 'auto';

    this.balken = el('div', 'fortschritt');
    this.leinwand = document.createElement('canvas');
    this.zeiger = el('div', 'fortschritt-zeiger');
    this.zeiger.style.left = '0';
    this.balken.append(this.leinwand, this.zeiger);
    this.verdrahteBalken();

    const legende = el('div', 'zeile', [
      pille('Druck', FARBE.druck),
      pille('Zug', FARBE.zug),
      pille('nicht greifbar', FARBE.fehlt),
      el('span', 'tertiaer', 'ziehen markiert eine Schleife, klicken springt'),
    ]);
    legende.style.fontSize = '11px';

    this.wirt.append(reihe1, this.balken, legende);
    new ResizeObserver(() => this.zeichne()).observe(this.balken);
  }

  private verdrahteBalken() {
    let von: number | null = null;
    const zeit = (ev: MouseEvent) => {
      const r = this.balken.getBoundingClientRect();
      return Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)) * this.dauer;
    };
    this.balken.addEventListener('mousedown', (ev) => {
      von = zeit(ev);
    });
    this.balken.addEventListener('mouseup', (ev) => {
      if (von === null) return;
      const bis = zeit(ev);
      if (Math.abs(bis - von) < this.dauer * 0.01) {
        this.scheduler.springe(Math.min(von, bis));
      } else {
        this.scheduler.setSchleife({ von: Math.min(von, bis), bis: Math.max(von, bis) });
        this.schleifeKnopf.disabled = false;
        this.scheduler.springe(Math.min(von, bis));
      }
      von = null;
      this.zeichne();
      this.ereignisse.onAenderung?.();
    });
  }

  private umschalten() {
    if (this.scheduler.laeuft) this.scheduler.stop();
    else {
      this.scheduler.start();
      zaehle('stueck-gestartet', 'Stück gestartet');
    }
    this.aktualisiereKnoepfe();
  }

  aktualisiereKnoepfe() {
    this.startKnopf.textContent = this.scheduler.laeuft ? 'Stopp' : 'Start';
  }

  setStueck(noten: GegriffeneNote[], dauer: number) {
    this.noten = noten;
    this.dauer = dauer;
    this.zeichne();
  }

  /** wird aus requestAnimationFrame gerufen und liest nur die Audiouhr ab */
  aktualisiere(position: number) {
    const anteil = this.dauer > 0 ? Math.max(0, Math.min(1, position / this.dauer)) : 0;
    this.zeiger.style.left = `${(anteil * 100).toFixed(3)}%`;
    this.zeitEl.textContent = `${zeitText(position)} / ${zeitText(this.dauer)}`;
  }

  zeichne() {
    const breite = this.balken.clientWidth;
    const hoehe = this.balken.clientHeight;
    if (!breite || !hoehe) return;
    const dpr = window.devicePixelRatio || 1;
    this.leinwand.width = Math.round(breite * dpr);
    this.leinwand.height = Math.round(hoehe * dpr);
    const c = this.leinwand.getContext('2d');
    if (!c) return;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, breite, hoehe);
    c.fillStyle = FARBE.grund;
    c.fillRect(0, 0, breite, hoehe);
    if (this.dauer <= 0) return;

    const x = (t: number) => (t / this.dauer) * breite;

    // Sekundenraster
    c.strokeStyle = FARBE.raster;
    c.lineWidth = 1;
    for (let s = 1; s < this.dauer; s++) {
      const px = Math.round(x(s)) + 0.5;
      c.beginPath();
      c.moveTo(px, hoehe - 5);
      c.lineTo(px, hoehe);
      c.stroke();
    }

    if (this.scheduler.schleife) {
      c.fillStyle = FARBE.schleife;
      c.fillRect(
        x(this.scheduler.schleife.von),
        0,
        x(this.scheduler.schleife.bis) - x(this.scheduler.schleife.von),
        hoehe,
      );
    }

    for (const g of this.noten) {
      const links = x(g.note.start);
      const rechts = Math.max(links + 1.5, x(g.note.start + g.note.dur));
      c.fillStyle = g.griff ? FARBE[g.griff.richtung] : FARBE.fehlt;
      c.fillRect(links, 4, rechts - links, hoehe - 12);
      if (g.luftwarnung) {
        c.fillStyle = FARBE.luft;
        c.fillRect(links, 0, Math.max(2, rechts - links), 3);
      }
    }
  }
}

function pille(text: string, farbe: string): HTMLElement {
  const e = el('span', 'pille', text);
  const punkt = el('span', '');
  punkt.style.cssText = `width:8px;height:8px;border-radius:50%;background:${farbe};display:inline-block`;
  e.prepend(punkt);
  return e;
}

export function zeitText(s: number): string {
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return `${m}:${r.toFixed(1).padStart(4, '0')}`;
}
