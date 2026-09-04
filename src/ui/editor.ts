import type { Note } from '../core/harmony';
import type { GegriffeneNote } from '../core/solver';
import { midiZuName } from '../core/notes';
import { el } from './bellows';

const FARBE = {
  grund: '#010102',
  raster: '#18191a',
  rasterTakt: '#2c2e33',
  zeile: '#0f1011',
  druck: '#e0a458',
  zug: '#7b86ff',
  fehlt: '#d2504a',
  auswahl: '#f7f8f8',
  welle: '#3e3e44',
  schleife: 'rgba(94, 106, 210, 0.20)',
  zeiger: '#f7f8f8',
  schrift: '#62666d',
};

const ROLLE_ANTEIL = 0.72;
const RAND_LINKS = 44;

export interface EditorEreignisse {
  onAenderung?: (noten: Note[]) => void;
  onAnspielen?: (note: Note) => void;
  onSchleife?: (von: number, bis: number) => void;
  onSpringe?: (t: number) => void;
}

type Modus = 'keiner' | 'verschieben' | 'laenge' | 'auswahl';

/**
 * Piano-Roll-Editor. Ohne ihn ist die App nur so gut wie die automatische
 * Uebertragung - und die ist nie perfekt.
 */
export class Editor {
  private noten: Note[] = [];
  private griffe: GegriffeneNote[] = [];
  private audio: AudioBuffer | null = null;
  private wellenform: Float32Array | null = null;

  private leinwand!: HTMLCanvasElement;
  private flaeche!: HTMLElement;
  private infoEl!: HTMLElement;

  private sichtVon = 0;
  private pixelProSekunde = 120;
  private tiefsterTon = 48;
  private hoechsterTon = 94;

  private auswahl = new Set<number>();
  private modus: Modus = 'keiner';
  private greifStart = { x: 0, y: 0, zeit: 0, midi: 0 };
  private originale: Note[] = [];
  private auswahlBox: { von: number; bis: number } | null = null;
  private schleife: { von: number; bis: number } | null = null;
  private position = 0;

  private verlauf: Note[][] = [];
  private zukunft: Note[][] = [];

  bpm = 120;
  rasterTeiler = 4; // Sechzehntel
  rasternAn = true;

  constructor(
    private readonly wirt: HTMLElement,
    private readonly ereignisse: EditorEreignisse = {},
  ) {
    this.baue();
  }

  private baue() {
    this.wirt.replaceChildren();

    const leiste = el('div', 'editor-leiste');
    const zurueck = el('button', 'knopf', '↶ Rückgängig');
    zurueck.onclick = () => this.rueckgaengig();
    const vor = el('button', 'knopf', '↷ Wiederherstellen');
    vor.onclick = () => this.wiederherstellen();
    const loeschen = el('button', 'knopf', 'Löschen (Entf)');
    loeschen.onclick = () => this.loescheAuswahl();

    const raster = el('button', 'knopf aktiv', 'Raster 1/16');
    raster.onclick = () => {
      this.rasterTeiler = this.rasterTeiler === 4 ? 2 : this.rasterTeiler === 2 ? 0 : 4;
      this.rasternAn = this.rasterTeiler > 0;
      raster.textContent = this.rasterTeiler === 4 ? 'Raster 1/16' : this.rasterTeiler === 2 ? 'Raster 1/8' : 'Raster aus';
      raster.classList.toggle('aktiv', this.rasternAn);
    };

    const zoom = document.createElement('input');
    zoom.type = 'range';
    zoom.min = '30';
    zoom.max = '600';
    zoom.value = '120';
    zoom.style.width = '120px';
    zoom.oninput = () => {
      this.pixelProSekunde = Number(zoom.value);
      this.zeichne();
    };

    this.infoEl = el('span', 'tertiaer mono', '');
    leiste.append(
      zurueck,
      vor,
      loeschen,
      raster,
      el('span', 'transport-regler', [el('span', '', 'Zoom'), zoom]),
      this.infoEl,
    );

    this.flaeche = el('div', 'editor-flaeche');
    this.leinwand = document.createElement('canvas');
    this.flaeche.appendChild(this.leinwand);

    const hinweis = el(
      'div',
      'editor-hinweis',
      'Ziehen verschiebt · rechter Rand zieht die Länge · Doppelklick legt eine Note an · ' +
        'Entf löscht · Umschalt+Ziehen markiert eine Schleife · Strg+Z / Strg+Umschalt+Z · ' +
        'Mausrad scrollt, Strg+Mausrad zoomt · jeder Klick spielt den Ton',
    );

    this.wirt.append(leiste, this.flaeche, hinweis);
    this.verdrahte();
    new ResizeObserver(() => this.zeichne()).observe(this.flaeche);
  }

  /** Wurzelelement, damit der Editor beim Reiterwechsel erhalten bleibt. */
  get wurzel(): HTMLElement {
    return this.wirt;
  }

  private hoehe(): number {
    return 340;
  }

  private zeitBei(px: number): number {
    return this.sichtVon + (px - RAND_LINKS) / this.pixelProSekunde;
  }
  private xVon(t: number): number {
    return RAND_LINKS + (t - this.sichtVon) * this.pixelProSekunde;
  }
  private zeilenHoehe(): number {
    return (this.hoehe() * ROLLE_ANTEIL) / (this.hoechsterTon - this.tiefsterTon + 1);
  }
  private yVon(midi: number): number {
    return (this.hoechsterTon - midi) * this.zeilenHoehe();
  }
  private midiBei(y: number): number {
    return Math.round(this.hoechsterTon - y / this.zeilenHoehe());
  }

  private rastere(t: number): number {
    if (!this.rasternAn) return t;
    const schritt = 60 / this.bpm / this.rasterTeiler;
    return Math.round(t / schritt) * schritt;
  }

  private trefferBei(x: number, y: number): { index: number; amRand: boolean } {
    const t = this.zeitBei(x);
    const midi = this.midiBei(y);
    for (let i = this.noten.length - 1; i >= 0; i--) {
      const n = this.noten[i];
      if (n.midi !== midi) continue;
      if (t < n.start || t > n.start + n.dur) continue;
      const randX = this.xVon(n.start + n.dur);
      return { index: i, amRand: Math.abs(x - randX) < 6 };
    }
    return { index: -1, amRand: false };
  }

  private verdrahte() {
    const rel = (ev: MouseEvent) => {
      const r = this.leinwand.getBoundingClientRect();
      return { x: ev.clientX - r.left, y: ev.clientY - r.top };
    };

    this.leinwand.addEventListener('mousedown', (ev) => {
      const { x, y } = rel(ev);
      if (y > this.hoehe() * ROLLE_ANTEIL) {
        // Wellenform: springen
        this.ereignisse.onSpringe?.(Math.max(0, this.zeitBei(x)));
        return;
      }
      const treffer = this.trefferBei(x, y);
      if (ev.shiftKey || treffer.index < 0) {
        this.modus = 'auswahl';
        this.auswahlBox = { von: this.zeitBei(x), bis: this.zeitBei(x) };
        if (!ev.shiftKey && treffer.index < 0) this.auswahl.clear();
        this.zeichne();
        return;
      }
      this.merke();
      if (!this.auswahl.has(treffer.index)) {
        if (!ev.ctrlKey && !ev.metaKey) this.auswahl.clear();
        this.auswahl.add(treffer.index);
      }
      this.modus = treffer.amRand ? 'laenge' : 'verschieben';
      this.greifStart = {
        x,
        y,
        zeit: this.zeitBei(x),
        midi: this.midiBei(y),
      };
      this.originale = [...this.auswahl].map((i) => ({ ...this.noten[i] }));
      this.ereignisse.onAnspielen?.(this.noten[treffer.index]);
      this.zeichne();
    });

    window.addEventListener('mousemove', (ev) => {
      if (this.modus === 'keiner') return;
      const { x, y } = rel(ev);
      if (this.modus === 'auswahl' && this.auswahlBox) {
        this.auswahlBox.bis = this.zeitBei(x);
        this.zeichne();
        return;
      }
      const dZeit = this.zeitBei(x) - this.greifStart.zeit;
      const dMidi = this.midiBei(y) - this.greifStart.midi;
      const indizes = [...this.auswahl];
      indizes.forEach((idx, k) => {
        const o = this.originale[k];
        if (!o) return;
        const n = this.noten[idx];
        if (this.modus === 'verschieben') {
          n.start = Math.max(0, this.rastere(o.start + dZeit));
          n.midi = Math.max(0, Math.min(127, o.midi + dMidi));
        } else {
          const ende = this.rastere(o.start + o.dur + dZeit);
          n.dur = Math.max(0.03, ende - n.start);
        }
      });
      this.zeichne();
    });

    window.addEventListener('mouseup', () => {
      if (this.modus === 'auswahl' && this.auswahlBox) {
        const von = Math.min(this.auswahlBox.von, this.auswahlBox.bis);
        const bis = Math.max(this.auswahlBox.von, this.auswahlBox.bis);
        if (bis - von > 0.05) {
          this.schleife = { von, bis };
          this.auswahl = new Set(
            this.noten.map((n, i) => (n.start >= von && n.start < bis ? i : -1)).filter((i) => i >= 0),
          );
          this.ereignisse.onSchleife?.(von, bis);
        } else if (bis - von < 0.01) {
          this.ereignisse.onSpringe?.(Math.max(0, von));
        }
        this.auswahlBox = null;
      } else if (this.modus !== 'keiner') {
        this.melde();
      }
      this.modus = 'keiner';
      this.zeichne();
    });

    this.leinwand.addEventListener('dblclick', (ev) => {
      const { x, y } = rel(ev);
      if (y > this.hoehe() * ROLLE_ANTEIL) return;
      const treffer = this.trefferBei(x, y);
      this.merke();
      if (treffer.index >= 0) {
        this.noten.splice(treffer.index, 1);
        this.auswahl.clear();
      } else {
        const start = Math.max(0, this.rastere(this.zeitBei(x)));
        const neu: Note = { midi: this.midiBei(y), start, dur: 60 / this.bpm / 2 };
        this.noten.push(neu);
        this.noten.sort((a, b) => a.start - b.start);
        this.auswahl = new Set([this.noten.indexOf(neu)]);
        this.ereignisse.onAnspielen?.(neu);
      }
      this.melde();
      this.zeichne();
    });

    this.leinwand.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      if (ev.ctrlKey) {
        const vorher = this.zeitBei(ev.offsetX);
        this.pixelProSekunde = Math.max(20, Math.min(900, this.pixelProSekunde * (ev.deltaY < 0 ? 1.15 : 0.87)));
        this.sichtVon = vorher - (ev.offsetX - RAND_LINKS) / this.pixelProSekunde;
      } else {
        this.sichtVon += (ev.deltaY + ev.deltaX) / this.pixelProSekunde;
      }
      this.sichtVon = Math.max(0, this.sichtVon);
      this.zeichne();
    }, { passive: false });

    window.addEventListener('keydown', (ev) => {
      if (!this.wirt.isConnected || this.wirt.offsetParent === null) return;
      const ziel = ev.target as HTMLElement;
      if (ziel && /INPUT|TEXTAREA|SELECT/.test(ziel.tagName)) return;
      if (ev.key === 'Delete' || ev.key === 'Backspace') {
        ev.preventDefault();
        this.loescheAuswahl();
      } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
        ev.preventDefault();
        if (ev.shiftKey) this.wiederherstellen();
        else this.rueckgaengig();
      }
    });
  }

  private merke() {
    this.verlauf.push(this.noten.map((n) => ({ ...n })));
    if (this.verlauf.length > 80) this.verlauf.shift();
    this.zukunft = [];
  }

  private melde() {
    this.noten.sort((a, b) => a.start - b.start || a.midi - b.midi);
    this.ereignisse.onAenderung?.(this.noten.map((n) => ({ ...n })));
  }

  rueckgaengig() {
    const v = this.verlauf.pop();
    if (!v) return;
    this.zukunft.push(this.noten.map((n) => ({ ...n })));
    this.noten = v;
    this.auswahl.clear();
    this.melde();
    this.zeichne();
  }

  wiederherstellen() {
    const v = this.zukunft.pop();
    if (!v) return;
    this.verlauf.push(this.noten.map((n) => ({ ...n })));
    this.noten = v;
    this.auswahl.clear();
    this.melde();
    this.zeichne();
  }

  loescheAuswahl() {
    if (!this.auswahl.size) return;
    this.merke();
    const raus = new Set(this.auswahl);
    this.noten = this.noten.filter((_, i) => !raus.has(i));
    this.auswahl.clear();
    this.melde();
    this.zeichne();
  }

  setStueck(noten: Note[], griffe: GegriffeneNote[], bpm = 120) {
    this.noten = noten;
    this.griffe = griffe;
    this.bpm = bpm;
    if (noten.length) {
      const tief = Math.min(...noten.map((n) => n.midi));
      const hoch = Math.max(...noten.map((n) => n.midi));
      this.tiefsterTon = Math.min(48, tief - 2);
      this.hoechsterTon = Math.max(84, hoch + 2);
    }
    this.zeichne();
  }

  /** nur die Griffe neu setzen, ohne die Ansicht zu stoeren */
  setGriffe(griffe: GegriffeneNote[]) {
    this.griffe = griffe;
    this.zeichne();
  }

  setAudio(puffer: AudioBuffer | null) {
    this.audio = puffer;
    this.wellenform = puffer ? huellkurve(puffer, 4000) : null;
    this.zeichne();
  }

  setPosition(t: number) {
    this.position = t;
    // sanft mitlaufen
    const sichtBis = this.sichtVon + (this.leinwand.clientWidth - RAND_LINKS) / this.pixelProSekunde;
    if (t > sichtBis - 0.5 || t < this.sichtVon) {
      this.sichtVon = Math.max(0, t - 0.5);
    }
    this.zeichne();
  }

  zeichne() {
    const breite = this.flaeche.clientWidth;
    const hoehe = this.hoehe();
    if (!breite) return;
    const dpr = window.devicePixelRatio || 1;
    this.leinwand.width = Math.round(breite * dpr);
    this.leinwand.height = Math.round(hoehe * dpr);
    this.leinwand.style.height = `${hoehe}px`;
    const c = this.leinwand.getContext('2d');
    if (!c) return;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = FARBE.grund;
    c.fillRect(0, 0, breite, hoehe);

    const rolleHoehe = hoehe * ROLLE_ANTEIL;
    const zh = this.zeilenHoehe();
    const sichtBis = this.zeitBei(breite);

    // Tonzeilen
    for (let m = this.tiefsterTon; m <= this.hoechsterTon; m++) {
      const y = this.yVon(m);
      const schwarz = [1, 3, 6, 8, 10].includes(((m % 12) + 12) % 12);
      c.fillStyle = schwarz ? FARBE.grund : FARBE.zeile;
      c.fillRect(RAND_LINKS, y, breite - RAND_LINKS, zh);
      if (m % 12 === 0) {
        c.fillStyle = FARBE.schrift;
        c.font = '9px "JetBrains Mono", monospace';
        c.fillText(midiZuName(m), 4, y + zh - 1);
      }
    }

    // Taktraster
    const schlag = 60 / this.bpm;
    const ersterSchlag = Math.floor(this.sichtVon / schlag);
    for (let b = ersterSchlag; b * schlag < sichtBis; b++) {
      const x = this.xVon(b * schlag);
      if (x < RAND_LINKS) continue;
      c.strokeStyle = b % 4 === 0 ? FARBE.rasterTakt : FARBE.raster;
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(Math.round(x) + 0.5, 0);
      c.lineTo(Math.round(x) + 0.5, rolleHoehe);
      c.stroke();
    }

    if (this.schleife) {
      c.fillStyle = FARBE.schleife;
      c.fillRect(this.xVon(this.schleife.von), 0, (this.schleife.bis - this.schleife.von) * this.pixelProSekunde, rolleHoehe);
    }
    if (this.auswahlBox) {
      const von = Math.min(this.auswahlBox.von, this.auswahlBox.bis);
      const bis = Math.max(this.auswahlBox.von, this.auswahlBox.bis);
      c.fillStyle = FARBE.schleife;
      c.fillRect(this.xVon(von), 0, (bis - von) * this.pixelProSekunde, rolleHoehe);
    }

    // Noten
    for (let i = 0; i < this.noten.length; i++) {
      const n = this.noten[i];
      if (n.start > sichtBis || n.start + n.dur < this.sichtVon) continue;
      const x = this.xVon(n.start);
      const w = Math.max(2, n.dur * this.pixelProSekunde);
      const y = this.yVon(n.midi);
      const g = this.griffe[i];
      c.fillStyle = g?.griff ? FARBE[g.griff.richtung] : FARBE.fehlt;
      c.fillRect(x, y + 0.5, w, Math.max(2, zh - 1));
      if (this.auswahl.has(i)) {
        c.strokeStyle = FARBE.auswahl;
        c.lineWidth = 1.5;
        c.strokeRect(x - 0.5, y, w + 1, Math.max(2, zh));
      }
      if (zh > 9 && w > 26 && g?.griff) {
        c.fillStyle = FARBE.grund;
        c.font = '8px "JetBrains Mono", monospace';
        c.fillText(`${g.griff.reihe}/${g.griff.knopf}`, x + 2, y + zh - 2);
      }
    }

    // Wellenform des Originals
    const wellenOben = rolleHoehe + 6;
    const wellenHoehe = hoehe - wellenOben - 2;
    c.fillStyle = '#0a0a0b';
    c.fillRect(0, wellenOben, breite, wellenHoehe);
    if (this.wellenform && this.audio) {
      const mitte = wellenOben + wellenHoehe / 2;
      c.strokeStyle = FARBE.welle;
      c.lineWidth = 1;
      c.beginPath();
      for (let px = RAND_LINKS; px < breite; px++) {
        const t = this.zeitBei(px);
        const idx = Math.floor((t / this.audio.duration) * this.wellenform.length);
        if (idx < 0 || idx >= this.wellenform.length) continue;
        const a = this.wellenform[idx] * (wellenHoehe / 2) * 0.95;
        c.moveTo(px + 0.5, mitte - a);
        c.lineTo(px + 0.5, mitte + a);
      }
      c.stroke();
    } else {
      c.fillStyle = FARBE.schrift;
      c.font = '11px Inter, sans-serif';
      c.fillText('Originalaufnahme laden, um sie hier zum Vergleich zu sehen', RAND_LINKS + 8, wellenOben + wellenHoehe / 2);
    }

    // Zeiger
    const zx = this.xVon(this.position);
    if (zx >= RAND_LINKS) {
      c.strokeStyle = FARBE.zeiger;
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(Math.round(zx) + 0.5, 0);
      c.lineTo(Math.round(zx) + 0.5, hoehe);
      c.stroke();
    }

    this.infoEl.textContent = `${this.noten.length} Noten · ${this.auswahl.size} markiert`;
  }
}

function huellkurve(puffer: AudioBuffer, punkte: number): Float32Array {
  const daten = puffer.getChannelData(0);
  const aus = new Float32Array(punkte);
  const pro = Math.max(1, Math.floor(daten.length / punkte));
  for (let i = 0; i < punkte; i++) {
    let max = 0;
    const a = i * pro;
    for (let j = a; j < Math.min(daten.length, a + pro); j += 4) {
      const v = Math.abs(daten[j]);
      if (v > max) max = v;
    }
    aus[i] = max;
  }
  return aus;
}
