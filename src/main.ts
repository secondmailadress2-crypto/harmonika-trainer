import layoutRoh from '../data/layout.json';
import { Layout, type LayoutRoh } from './core/layout';
import { loese, type SolverErgebnis, type SolverOptionen } from './core/solver';
import { beispielStuecke, type Stueck } from './core/songs';
import type { Note } from './core/harmony';
import { Sampler } from './audio/samples';
import { Scheduler } from './audio/scheduler';
import { Griffbrett, type Ausrichtung, type Beschriftung, type Reihenfolge } from './ui/fretboard';
import { Ableser, Balganzeige, el } from './ui/bellows';
import { Transport } from './ui/transport';
import { Editor } from './ui/editor';
import { zaehle } from './zaehler';
import {
  diagnosePanel,
  griffPanel,
  instrumentPanel,
  stueckPanel,
  transpositionPanel,
  type AppKontext,
} from './ui/panels';

const SPEICHER_STUECKE = 'harmonika.stuecke';
const SPEICHER_PROJEKT = 'harmonika.projekt';

class App implements AppKontext {
  layout: Layout;
  stueck: Stueck;
  optionen: Partial<SolverOptionen> = {};
  ergebnis: SolverErgebnis;
  sampler: Sampler | null = null;

  private ctx: AudioContext | null = null;
  private scheduler: Scheduler | null = null;
  private griffbrett!: Griffbrett;
  private balg!: Balganzeige;
  private ableser!: Ableser;
  private transport: Transport | null = null;
  private editor!: Editor;
  private originalAudio: AudioBuffer | null = null;

  private aktiverReiter = 'Stück';
  private letzterIndex = -2;

  constructor() {
    this.layout = new Layout(layoutRoh as unknown as LayoutRoh);
    this.stueck = beispielStuecke()[0];
    const gespeichert = localStorage.getItem(SPEICHER_PROJEKT);
    if (gespeichert) {
      try {
        this.projektLaden(gespeichert, false);
      } catch {
        /* alter Stand, egal */
      }
    }
    this.ergebnis = loese(this.layout, this.stueck.noten, this.optionen);
    this.baue();
  }

  /* --------------------------------------------------------------- Aufbau */

  private baue() {
    document.getElementById('instrument-name')!.textContent =
      `${this.layout.instrument} · A = ${this.layout.stimmungHz} Hz`;

    this.griffbrett = new Griffbrett(
      document.getElementById('griffbrett')!,
      this.layout,
      (reihe, knopf, richtung) => {
        const k = this.layout.knopfAt(reihe, knopf);
        const midi = k?.[richtung];
        if (midi === null || midi === undefined) return;
        this.sampler?.anspielen({ reihe, knopf, richtung, midi });
      },
    );
    this.balg = new Balganzeige(document.getElementById('balg')!);
    this.ableser = new Ableser(document.getElementById('ableser')!);

    const ausrichtung = document.getElementById('ausrichtung')!;
    ausrichtung.addEventListener('click', (ev) => {
      const ziel = ev.target as HTMLElement;
      const wert = ziel.dataset.wert as Ausrichtung | undefined;
      if (!wert) return;
      ausrichtung.querySelectorAll('button').forEach((b) => b.classList.remove('aktiv'));
      ziel.classList.add('aktiv');
      this.griffbrett.setAusrichtung(wert);
    });
    // Beschriftung umschalten
    const beschriftung = document.createElement('div');
    beschriftung.className = 'segment';
    for (const [wert, name] of [['druck', 'Druck'], ['zug', 'Zug'], ['nummer', 'Nr.']] as const) {
      const b = document.createElement('button');
      b.textContent = name;
      if (wert === 'druck') b.classList.add('aktiv');
      b.onclick = () => {
        beschriftung.querySelectorAll('button').forEach((x) => x.classList.remove('aktiv'));
        b.classList.add('aktiv');
        this.griffbrett.setBeschriftung(wert as Beschriftung);
      };
      beschriftung.appendChild(b);
    }
    ausrichtung.parentElement!.insertBefore(beschriftung, ausrichtung);

    // Welche Reihe oben liegt - richtet sich nach dem Instrument, nicht nach Geschmack
    const reihenfolge = document.createElement('div');
    reihenfolge.className = 'segment';
    reihenfolge.title = 'Welche Reihe liegt in der Anzeige oben?';
    for (const [wert, name] of [['vier', '4 · B oben'], ['eins', '1 · G oben']] as const) {
      const b = document.createElement('button');
      b.textContent = name;
      if (wert === 'vier') b.classList.add('aktiv');
      b.onclick = () => {
        reihenfolge.querySelectorAll('button').forEach((x) => x.classList.remove('aktiv'));
        b.classList.add('aktiv');
        this.griffbrett.setReihenfolge(wert as Reihenfolge);
      };
      reihenfolge.appendChild(b);
    }
    ausrichtung.parentElement!.insertBefore(reihenfolge, ausrichtung);

    this.editor = new Editor(document.createElement('div'), {
      onAenderung: (noten) => this.setStueck({ ...this.stueck, noten }, false),
      onAnspielen: (note) => this.anspielenNote(note),
      onSchleife: (von, bis) => this.scheduler?.setSchleife({ von, bis }),
      onSpringe: (t) => this.scheduler?.springe(t),
    });

    document.getElementById('btn-audio')!.addEventListener('click', () => void this.tonEinschalten());

    this.baueReiter();
    this.aktualisiere();
    requestAnimationFrame(() => this.bild());
  }

  private baueReiter() {
    const leiste = document.getElementById('reiter')!;
    leiste.replaceChildren();
    for (const name of ['Stück', 'Editor', 'Griffe', 'Transposition', 'Instrument', 'Diagnose']) {
      const b = document.createElement('button');
      b.textContent = name;
      b.classList.toggle('aktiv', name === this.aktiverReiter);
      b.onclick = () => {
        this.aktiverReiter = name;
        leiste.querySelectorAll('button').forEach((x) => x.classList.remove('aktiv'));
        b.classList.add('aktiv');
        this.zeigePanel();
      };
      leiste.appendChild(b);
    }
    this.zeigePanel();
  }

  private zeigePanel() {
    const panel = document.getElementById('panel')!;
    panel.replaceChildren();
    switch (this.aktiverReiter) {
      case 'Editor':
        panel.appendChild(this.editor.wurzel);
        this.editor.setStueck(this.stueck.noten, this.ergebnis.noten, this.stueck.bpm);
        this.editor.setAudio(this.originalAudio);
        // ResizeObserver und rAF ruhen, solange das Fenster verdeckt ist -
        // darum hier noch einmal ausdruecklich zeichnen.
        setTimeout(() => this.editor.zeichne(), 0);
        break;
      case 'Griffe':
        panel.appendChild(griffPanel(this));
        break;
      case 'Transposition':
        panel.appendChild(transpositionPanel(this));
        break;
      case 'Instrument':
        panel.appendChild(instrumentPanel(this));
        break;
      case 'Diagnose':
        panel.appendChild(diagnosePanel(this));
        break;
      default:
        panel.appendChild(stueckPanel(this));
    }
  }

  /* ---------------------------------------------------------------- Audio */

  private async tonEinschalten() {
    const knopf = document.getElementById('btn-audio') as HTMLButtonElement;
    const stand = document.getElementById('ladezustand')!;
    if (this.ctx) {
      await this.ctx.resume();
      return;
    }
    knopf.disabled = true;
    knopf.textContent = 'lädt …';
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    this.sampler = new Sampler(this.ctx);
    const ergebnis = await this.sampler.ladeAlle(this.layout, (s) => {
      stand.textContent = `Samples ${s.geladen} / ${s.gesamt}`;
    });
    stand.textContent = `${this.sampler.anzahl} Samples`;
    stand.className = ergebnis.fehlend.length ? 'pille warn' : 'pille gut';
    if (ergebnis.fehlend.length) {
      stand.textContent = `${this.sampler.anzahl} Samples, ${ergebnis.fehlend.length} fehlen`;
    }
    knopf.textContent = 'Ton läuft';
    zaehle('ton-eingeschaltet', 'Ton eingeschaltet');
    knopf.classList.remove('knopf-primaer');

    this.scheduler = new Scheduler(this.ctx, this.sampler, {
      onEnde: () => this.transport?.aktualisiereKnoepfe(),
    });
    this.scheduler.bpm = this.stueck.bpm;
    this.scheduler.setStueck(this.ergebnis.noten);
    this.transport = new Transport(document.getElementById('transport')!, this.scheduler, {
      onAenderung: () => this.aktualisiereAnzeige(true),
    });
    this.transport.setStueck(this.ergebnis.noten, this.gesamtdauer());
  }

  private anspielenNote(note: Note) {
    if (!this.sampler) return;
    const g = this.ergebnis.noten.find((x) => x.note === note) ?? null;
    const griff = g?.griff ?? this.layout.griffeFuer(note.midi)[0] ?? null;
    if (griff) this.sampler.anspielen(griff, Math.max(0.35, note.dur));
  }

  /* ---------------------------------------------------------------- Stand */

  gesamtdauer(): number {
    const n = this.stueck.noten;
    return n.length ? Math.max(...n.map((x) => x.start + x.dur)) : 0;
  }

  setStueck(s: Stueck, panelNeu = true) {
    this.stueck = s;
    this.aktualisiere(panelNeu);
  }

  setLayout(l: Layout) {
    this.layout = l;
    this.griffbrett.setLayout(l);
    this.aktualisiere();
  }

  setOptionen(o: Partial<SolverOptionen>) {
    this.optionen = { ...this.optionen, ...o };
    this.aktualisiere();
  }

  private aktualisiere(panelNeu = true) {
    this.ergebnis = loese(this.layout, this.stueck.noten, this.optionen);
    this.scheduler?.setStueck(this.ergebnis.noten);
    if (this.scheduler) this.scheduler.bpm = this.stueck.bpm;
    this.transport?.setStueck(this.ergebnis.noten, this.gesamtdauer());
    this.editor.bpm = this.stueck.bpm;
    if (this.aktiverReiter === 'Editor') this.editor.setGriffe(this.ergebnis.noten);
    else if (panelNeu) this.zeigePanel();
    this.letzterIndex = -2;
    this.aktualisiereAnzeige(true);
    this.sichere();
  }

  private aktualisiereAnzeige(erzwingen = false) {
    const pos = this.scheduler?.anzeigePosition ?? 0;
    const noten = this.ergebnis.noten;
    if (!noten.length) {
      this.griffbrett.zeige({ melodie: null, begleitung: null, naechste: null });
      this.ableser.zeige(null, null);
      this.balg.zeige(null, this.optionen.bellowsCapacity ?? 4.5);
      return;
    }
    let index = -1;
    for (let i = 0; i < noten.length; i++) {
      if (noten[i].note.start <= pos + 1e-4) index = i;
      else break;
    }
    if (!erzwingen && index === this.letzterIndex) return;
    this.letzterIndex = index;

    const jetzt = index >= 0 ? noten[index] : null;
    const naechste = index + 1 < noten.length ? noten[index + 1] : null;
    const klingt = jetzt && pos < jetzt.note.start + jetzt.note.dur;

    this.griffbrett.zeige({
      melodie: klingt ? jetzt.griff : null,
      begleitung: klingt ? jetzt.begleitung?.griff ?? null : null,
      naechste: naechste?.griff ?? null,
    });
    this.ableser.zeige(jetzt, naechste);
    this.balg.zeige(jetzt, this.optionen.bellowsCapacity ?? 4.5);
  }

  /** Bildschleife - liest nur die Audiouhr, loest niemals Toene aus. */
  private bild() {
    const pos = this.scheduler?.anzeigePosition ?? 0;
    this.transport?.aktualisiere(pos);
    this.aktualisiereAnzeige();
    if (this.aktiverReiter === 'Editor' && this.scheduler?.laeuft) this.editor.setPosition(pos);
    requestAnimationFrame(() => this.bild());
  }

  /* ------------------------------------------------------------ Speichern */

  async ladeOriginalAudio(datei: File) {
    const ctx = this.ctx ?? new AudioContext();
    this.originalAudio = await ctx.decodeAudioData(await datei.arrayBuffer());
    this.editor.setAudio(this.originalAudio);
  }

  gespeicherte(): Stueck[] {
    try {
      return JSON.parse(localStorage.getItem(SPEICHER_STUECKE) ?? '[]') as Stueck[];
    } catch {
      return [];
    }
  }

  speichere(s: Stueck) {
    const alle = this.gespeicherte().filter((x) => x.titel !== s.titel);
    alle.push({ ...s, audio: undefined });
    localStorage.setItem(SPEICHER_STUECKE, JSON.stringify(alle));
    this.stueck = s;
  }

  loesche(titel: string) {
    localStorage.setItem(
      SPEICHER_STUECKE,
      JSON.stringify(this.gespeicherte().filter((x) => x.titel !== titel)),
    );
  }

  projektJson(): string {
    return JSON.stringify(
      { version: 1, stueck: this.stueck, layout: this.layout.zuRoh(), optionen: this.optionen },
      null,
      2,
    );
  }

  projektLaden(text: string, neuRechnen = true) {
    const p = JSON.parse(text);
    if (p.layout) this.layout = new Layout(p.layout as LayoutRoh);
    if (p.stueck) this.stueck = p.stueck as Stueck;
    if (p.optionen) this.optionen = p.optionen as Partial<SolverOptionen>;
    if (neuRechnen) {
      this.griffbrett.setLayout(this.layout);
      this.aktualisiere();
    }
  }

  private sichere() {
    try {
      localStorage.setItem(SPEICHER_PROJEKT, this.projektJson());
    } catch {
      /* Speicher voll - nicht schlimm */
    }
  }
}

declare global {
  interface Window {
    harmonika?: App;
  }
}

window.harmonika = new App();
window.addEventListener('keydown', (ev) => {
  if (ev.code === 'Space' && !/INPUT|TEXTAREA|SELECT/.test((ev.target as HTMLElement)?.tagName ?? '')) {
    ev.preventDefault();
    (document.querySelector('.transport .knopf-primaer') as HTMLButtonElement | null)?.click();
  }
});

export { el };
