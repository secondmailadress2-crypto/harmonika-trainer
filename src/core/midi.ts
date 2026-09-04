import type { Note } from './harmony';

/**
 * Schlanker SMF-Leser (Format 0 und 1). Reicht fuer den Import,
 * eine Bibliothek waere hier Ballast.
 */

export interface MidiSpur {
  nummer: number;
  name: string;
  kanaele: number[];
  noten: Note[];
  /** Anzahl gleichzeitig klingender Toene im Schnitt */
  dichte: number;
}

export interface MidiDatei {
  format: number;
  spuren: MidiSpur[];
  bpm: number;
  dauer: number;
}

interface RohEreignis {
  tick: number;
  typ: 'an' | 'aus' | 'tempo' | 'name';
  kanal?: number;
  midi?: number;
  vel?: number;
  wert?: number;
  text?: string;
}

class Leser {
  pos = 0;
  constructor(readonly d: DataView) {}
  u8() {
    return this.d.getUint8(this.pos++);
  }
  u16() {
    const v = this.d.getUint16(this.pos);
    this.pos += 2;
    return v;
  }
  u32() {
    const v = this.d.getUint32(this.pos);
    this.pos += 4;
    return v;
  }
  varlen() {
    let v = 0;
    for (let i = 0; i < 4; i++) {
      const b = this.u8();
      v = (v << 7) | (b & 0x7f);
      if (!(b & 0x80)) break;
    }
    return v;
  }
  text(n: number) {
    let s = '';
    for (let i = 0; i < n; i++) s += String.fromCharCode(this.u8());
    return s;
  }
  kennung() {
    return this.text(4);
  }
}

export function leseMidi(puffer: ArrayBuffer): MidiDatei {
  const l = new Leser(new DataView(puffer));
  if (l.kennung() !== 'MThd') throw new Error('Keine MIDI-Datei (MThd fehlt)');
  l.u32();
  const format = l.u16();
  const anzahl = l.u16();
  const teilung = l.u16();
  if (teilung & 0x8000) throw new Error('SMPTE-Zeitbasis wird nicht unterstützt');

  const spurenRoh: RohEreignis[][] = [];
  for (let s = 0; s < anzahl; s++) {
    if (l.pos + 8 > l.d.byteLength) break;
    if (l.kennung() !== 'MTrk') break;
    const laenge = l.u32();
    const ende = l.pos + laenge;
    const ereignisse: RohEreignis[] = [];
    let tick = 0;
    let status = 0;
    while (l.pos < ende) {
      tick += l.varlen();
      let b = l.u8();
      if (b < 0x80) {
        l.pos--;
        b = status;
      } else {
        status = b;
      }
      const art = b & 0xf0;
      const kanal = b & 0x0f;
      if (art === 0x90 || art === 0x80) {
        const midi = l.u8();
        const vel = l.u8();
        ereignisse.push({ tick, typ: art === 0x90 && vel > 0 ? 'an' : 'aus', kanal, midi, vel });
      } else if (art === 0xa0 || art === 0xb0 || art === 0xe0) {
        l.pos += 2;
      } else if (art === 0xc0 || art === 0xd0) {
        l.pos += 1;
      } else if (b === 0xff) {
        const meta = l.u8();
        const n = l.varlen();
        if (meta === 0x51 && n === 3) {
          const wert = (l.u8() << 16) | (l.u8() << 8) | l.u8();
          ereignisse.push({ tick, typ: 'tempo', wert });
        } else if (meta === 0x03) {
          ereignisse.push({ tick, typ: 'name', text: l.text(n) });
        } else {
          l.pos += n;
        }
      } else if (b === 0xf0 || b === 0xf7) {
        l.pos += l.varlen();
      } else {
        break;
      }
    }
    l.pos = ende;
    spurenRoh.push(ereignisse);
  }

  // Tempokarte aus allen Spuren (Format 1 legt sie meist in Spur 0)
  const tempi: Array<{ tick: number; usProViertel: number }> = [];
  for (const spur of spurenRoh) {
    for (const e of spur) if (e.typ === 'tempo') tempi.push({ tick: e.tick, usProViertel: e.wert! });
  }
  tempi.sort((a, b) => a.tick - b.tick);
  if (!tempi.length || tempi[0].tick > 0) tempi.unshift({ tick: 0, usProViertel: 500000 });

  const tickZuSekunde = (tick: number): number => {
    let s = 0;
    let letzterTick = 0;
    let us = tempi[0].usProViertel;
    for (const t of tempi) {
      if (t.tick >= tick) break;
      s += ((t.tick - letzterTick) / teilung) * (us / 1e6);
      letzterTick = t.tick;
      us = t.usProViertel;
    }
    return s + ((tick - letzterTick) / teilung) * (us / 1e6);
  };

  const spuren: MidiSpur[] = [];
  let dauer = 0;
  spurenRoh.forEach((ereignisse, i) => {
    const offen = new Map<number, { start: number; vel: number }>();
    const noten: Note[] = [];
    const kanaele = new Set<number>();
    let name = '';
    for (const e of ereignisse) {
      if (e.typ === 'name' && !name) name = e.text!.trim();
      if (e.typ !== 'an' && e.typ !== 'aus') continue;
      kanaele.add(e.kanal!);
      const schluessel = e.kanal! * 128 + e.midi!;
      if (e.typ === 'an') {
        offen.set(schluessel, { start: tickZuSekunde(e.tick), vel: e.vel! / 127 });
      } else {
        const a = offen.get(schluessel);
        if (!a) continue;
        offen.delete(schluessel);
        const ende = tickZuSekunde(e.tick);
        if (ende - a.start > 0.01) {
          noten.push({ midi: e.midi!, start: a.start, dur: ende - a.start, vel: a.vel });
        }
      }
    }
    noten.sort((a, b) => a.start - b.start || a.midi - b.midi);
    if (!noten.length) return;
    const letzte = noten[noten.length - 1];
    dauer = Math.max(dauer, letzte.start + letzte.dur);
    const klingend = noten.reduce((s, n) => s + n.dur, 0);
    const spanne = letzte.start + letzte.dur - noten[0].start;
    spuren.push({
      nummer: i,
      name: name || `Spur ${i}`,
      kanaele: [...kanaele].sort((a, b) => a - b),
      noten,
      dichte: spanne > 0 ? klingend / spanne : 1,
    });
  });

  return { format, spuren, bpm: Math.round(60 / (tempi[0].usProViertel / 1e6)), dauer };
}

/**
 * Mehrstimmig zu einstimmig: bei Ueberlappung gewinnt der lautere,
 * bei gleicher Lautstaerke der hoehere Ton.
 */
export function einstimmig(noten: Note[]): Note[] {
  const sortiert = [...noten].sort((a, b) => a.start - b.start || b.midi - a.midi);
  const aus: Note[] = [];
  for (const n of sortiert) {
    const letzte = aus[aus.length - 1];
    if (!letzte) {
      aus.push({ ...n });
      continue;
    }
    const ueberlappt = n.start < letzte.start + letzte.dur - 1e-4;
    if (!ueberlappt) {
      aus.push({ ...n });
      continue;
    }
    if (Math.abs(n.start - letzte.start) < 0.02) {
      // gleicher Einsatz: der lautere gewinnt, sonst der hoehere
      const besser = (n.vel ?? 1) > (letzte.vel ?? 1) + 1e-6 ||
        (Math.abs((n.vel ?? 1) - (letzte.vel ?? 1)) < 1e-6 && n.midi > letzte.midi);
      if (besser) aus[aus.length - 1] = { ...n, start: letzte.start };
    } else {
      // spaeterer Einsatz schneidet den vorigen ab
      letzte.dur = n.start - letzte.start;
      if (letzte.dur < 0.03) aus.pop();
      aus.push({ ...n });
    }
  }
  return aus.filter((n) => n.dur > 0.02);
}
