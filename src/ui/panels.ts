import layoutMesswerte from '../../data/layout.json';
import { Layout, type LayoutRoh, type Richtung } from '../core/layout';
import { midiZuName, nameZuMidi, istGueltigerName } from '../core/notes';
import { loese, transpositionsTabelle, type SolverOptionen, type SolverErgebnis } from '../core/solver';
import { textZuNoten, notenZuText, beispielStuecke, type Stueck, type Guete } from '../core/songs';
import { einstimmig, leseMidi, type MidiDatei } from '../core/midi';
import { timingSelbsttest } from '../audio/selbsttest';
import type { Sampler } from '../audio/samples';
import { el } from './bellows';

export interface AppKontext {
  layout: Layout;
  stueck: Stueck;
  ergebnis: SolverErgebnis;
  optionen: Partial<SolverOptionen>;
  sampler: Sampler | null;
  setStueck(s: Stueck): void;
  setLayout(l: Layout): void;
  setOptionen(o: Partial<SolverOptionen>): void;
  ladeOriginalAudio(datei: File): Promise<void>;
  gespeicherte(): Stueck[];
  speichere(s: Stueck): void;
  loesche(titel: string): void;
  projektJson(): string;
  projektLaden(text: string): void;
}

/* ------------------------------------------------------------------ Stueck */

export function stueckPanel(app: AppKontext): HTMLElement {
  const wurzel = el('div', 'panel-raster');

  // --- Bibliothek
  const links = el('div', 'raster');
  links.append(el('h2', '', 'Stückverwaltung'));

  const titel = document.createElement('input');
  titel.type = 'text';
  titel.value = app.stueck.titel;
  const bpm = document.createElement('input');
  bpm.type = 'number';
  bpm.min = '30';
  bpm.max = '260';
  bpm.value = String(app.stueck.bpm);

  const auswahl = document.createElement('select');
  const fuelleAuswahl = () => {
    auswahl.replaceChildren();
    for (const s of [...beispielStuecke(), ...app.gespeicherte()]) {
      const o = document.createElement('option');
      o.value = s.titel;
      o.textContent = s.titel;
      auswahl.appendChild(o);
    }
    auswahl.value = app.stueck.titel;
  };
  fuelleAuswahl();
  const laden = el('button', 'knopf', 'Laden');
  laden.onclick = () => {
    const alle = [...beispielStuecke(), ...app.gespeicherte()];
    const s = alle.find((x) => x.titel === auswahl.value);
    if (s) app.setStueck(structuredClone(s));
  };
  const speichern = el('button', 'knopf', 'Speichern');
  speichern.onclick = () => {
    app.speichere({ ...app.stueck, titel: titel.value.trim() || 'Ohne Titel' });
    fuelleAuswahl();
  };
  const entfernen = el('button', 'knopf', 'Entfernen');
  entfernen.onclick = () => {
    app.loesche(auswahl.value);
    fuelleAuswahl();
  };

  links.append(
    feld('Titel', titel),
    feld('Tempo (bpm)', bpm),
    feld('Gespeichert / Beispiele', auswahl),
    el('div', 'zeile', [laden, speichern, entfernen]),
  );
  titel.onchange = () => app.setStueck({ ...app.stueck, titel: titel.value });
  bpm.onchange = () => app.setStueck({ ...app.stueck, bpm: Number(bpm.value) });

  // --- Import
  const mitte = el('div', 'raster');
  mitte.append(el('h2', '', 'Import'));

  // Alles zur MIDI-Datei landet hier, direkt unter dem Feld - nicht am
  // Spaltenende, wo es unter dem Bildschirmrand verschwindet.
  const midiBereich = el('div', 'raster');
  const midiEingabe = dateiFeld('MIDI-Datei', '.mid,.midi', async (datei) => {
    midiBereich.replaceChildren(el('div', 'tertiaer', `„${datei.name}" wird gelesen …`));
    const puffer = await datei.arrayBuffer();
    const midi = leseMidi(puffer);
    spurWahl(midi, datei.name.replace(/\.mid[i]?$/i, ''), app, midiBereich);
  });

  const audioEingabe = dateiFeld('Originalaufnahme (zum Vergleich)', 'audio/*', async (datei) => {
    await app.ladeOriginalAudio(datei);
  });

  const jsonEingabe = dateiFeld('Transkription (JSON aus transcribe/)', '.json', async (datei) => {
    const daten = JSON.parse(await datei.text());
    app.setStueck({
      titel: daten.titel ?? datei.name.replace(/\.json$/i, ''),
      bpm: daten.bpm ?? 120,
      noten: daten.noten ?? [],
      guete: daten.guete as Guete | undefined,
      audio: daten.audio,
    });
  });

  const projektAus = el('button', 'knopf', 'Projekt exportieren');
  projektAus.onclick = () => {
    lade(`${app.stueck.titel.replace(/\W+/g, '_')}.harmonika.json`, app.projektJson());
  };
  const projektEin = dateiFeld('Projektdatei laden', '.json', async (datei) => {
    app.projektLaden(await datei.text());
  });

  mitte.append(midiEingabe, midiBereich, audioEingabe, jsonEingabe, projektEin, projektAus);

  // --- Notentext
  const rechts = el('div', 'raster');
  rechts.append(el('h2', '', 'Notenliste als Text'));
  const text = document.createElement('textarea');
  text.value = notenZuText(app.stueck.noten, app.stueck.bpm);
  text.style.minHeight = '160px';
  const fehler = el('div', 'tertiaer', '');
  const uebernehmen = el('button', 'knopf knopf-primaer', 'Übernehmen');
  uebernehmen.onclick = () => {
    try {
      const noten = textZuNoten(text.value, Number(bpm.value) || 120);
      fehler.textContent = `${noten.length} Noten übernommen`;
      app.setStueck({ ...app.stueck, bpm: Number(bpm.value) || 120, noten });
    } catch (e) {
      fehler.textContent = String((e as Error).message);
      fehler.style.color = 'var(--warnung)';
    }
  };
  rechts.append(
    text,
    el('div', 'zeile', [uebernehmen, fehler]),
    el(
      'div',
      'editor-hinweis',
      'Beispiel: C4/8 D4 E4 F4 G4/4 G4 — die Dauer gilt bis zur nächsten Angabe, ' +
        'P ist eine Pause, Komma macht Töne gleichzeitig, | wird ignoriert.',
    ),
  );

  if (app.stueck.guete) rechts.append(gueteKarte(app.stueck.guete));

  wurzel.append(links, mitte, rechts);
  return wurzel;
}

function gueteKarte(g: Guete): HTMLElement {
  const schlecht = g.sekundAnteil < 0.25 || g.lokaleMaxima < 0.8;
  const k = el('div', schlecht ? 'hinweisleiste warn' : 'hinweisleiste');
  k.append(
    el('div', '', [
      el('strong', '', 'Güte der Übertragung'),
      el('div', 'mono', `lokale Maxima ${(g.lokaleMaxima * 100).toFixed(0)} %  ·  Median-Rang ${g.medianRang}`),
      el('div', 'mono', `Sekundschritte ${(g.sekundAnteil * 100).toFixed(0)} %  ·  Rasterfehler ${(g.rasterfehler * 1000).toFixed(0)} ms`),
      ...(g.hinweise ?? []).map((h) => el('div', 'tertiaer', h)),
      schlecht
        ? el('div', '', 'Wenig Sekundschritte oder wenig Spektraltreffer: hier wurde vermutlich keine Melodie erfasst. Der Editor ist dann der schnellere Weg als das Nachbessern der Übertragung.')
        : el('div', 'tertiaer', 'Textur liegt unter 10 % Sekundschritten, eine echte Melodie deutlich darüber – wie hoch, hängt vom Stück ab.'),
    ]),
  );
  return k;
}

/**
 * Spurauswahl.
 *
 * Die Dichte allein hilft nicht weiter - entscheidend ist, wie viel von einer
 * Spur auf diesem Instrument ueberhaupt greifbar ist. Darum wird jede Spur
 * einmal durch den Solver geschickt und die beste vorgeschlagen.
 */
function spurWahl(midi: MidiDatei, titel: string, app: AppKontext, wirt: HTMLElement) {
  wirt.replaceChildren();

  if (!midi.spuren.length) {
    wirt.append(el('div', 'hinweisleiste warn', 'In dieser Datei steht keine einzige Note.'));
    return;
  }

  const bewertet = midi.spuren.map((s) => {
    const noten = einstimmig(s.noten);
    const tief = Math.min(...noten.map((n) => n.midi));
    const hoch = Math.max(...noten.map((n) => n.midi));
    const k = loese(app.layout, noten, { ...app.optionen, optimizeHarmony: false }).kennzahlen;
    const anteil = k.spielbar / Math.max(1, k.gesamt);
    // Wie viel der Spur ueberlebt das Einstimmig-Machen? Eine Spur, die dabei
    // die Haelfte verliert, war ein Akkordsatz - was uebrigbleibt, ist die
    // Oberstimme eines Klaviersatzes, keine gesungene Melodie.
    const erhalt = noten.length / Math.max(1, s.noten.length);
    return { spur: s, noten, tief, hoch, anteil, erhalt, wertung: anteil + 0.3 * erhalt, kennzahlen: k };
  });
  const beste = bewertet.reduce((a, b) => (b.wertung > a.wertung ? b : a));

  const box = el('div', 'spurwahl karte');
  box.append(
    el('div', 'karte-kopf', [
      el('h2', '', `Spur wählen — ${midi.spuren.length} gefunden`),
      el('span', 'pille', `${midi.bpm} bpm · ${midi.dauer.toFixed(0)} s`),
    ]),
  );

  for (const b of bewertet) {
    const empfohlen = b === beste;
    const zeile = el('div', `spur-zeile${empfohlen ? ' empfohlen' : ''}`);

    const knopf = el('button', empfohlen ? 'knopf knopf-primaer' : 'knopf', 'übernehmen');
    knopf.onclick = () => {
      app.setStueck({ titel, bpm: midi.bpm, noten: b.noten });
    };

    const anteilText = `${(b.anteil * 100).toFixed(0)} % greifbar`;
    const beschreibung = el('div', '', [
      el('div', '', [
        el('strong', '', b.spur.name),
        ...(empfohlen ? [el('span', 'pille gut', 'Vorschlag')] : []),
      ]),
      el(
        'div',
        'mono tertiaer',
        `${b.noten.length} Töne einstimmig (aus ${b.spur.noten.length}) · ` +
          `${midiZuName(b.tief)}–${midiZuName(b.hoch)} · ` +
          `${anteilText} · ${b.kennzahlen.balgwechsel} Balgwechsel`,
      ),
    ]);

    zeile.append(knopf, beschreibung);
    box.append(zeile);
  }

  box.append(
    el(
      'div',
      'editor-hinweis',
      'Greifbar heißt: so viele Töne liegen im Umfang dieser Harmonika. Beim Übernehmen ' +
        'wird die Spur einstimmig gemacht — bei gleichzeitigen Tönen gewinnt der lautere, ' +
        'sonst der höhere. Wenn der Anteil niedrig ist, hilft danach der Reiter Transposition.',
    ),
  );

  wirt.append(box);
  box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

/* -------------------------------------------------------------- Instrument */

export function instrumentPanel(app: AppKontext): HTMLElement {
  const wurzel = el('div', 'raster');
  const kopf = el('div', 'zeile');

  const zuruecksetzen = el('button', 'knopf', 'Auf Messwerte zurücksetzen');
  zuruecksetzen.onclick = () => {
    app.setLayout(new Layout(layoutMesswerte as unknown as LayoutRoh));
  };
  const exportieren = el('button', 'knopf', 'Belegung exportieren');
  exportieren.onclick = () =>
    lade('harmonika-layout.json', JSON.stringify(app.layout.zuRoh(), null, 2));
  const importieren = dateiFeld('Belegung laden', '.json', async (datei) => {
    app.setLayout(Layout.ausJson(await datei.text()));
  });
  kopf.append(zuruecksetzen, exportieren);
  wurzel.append(
    el('div', 'hinweisleiste', [
      el(
        'div',
        '',
        'Die mitgelieferte Belegung ist spektral aus acht Aufnahmen bestimmt und gegen die Samples ' +
          'gegengeprüft (Median 6 Cent Abweichung). Ändere sie nur mit Anlass - die Samples passen ' +
          'danach nicht mehr zur Belegung.',
      ),
    ]),
    kopf,
    importieren,
  );

  for (const reihe of app.layout.reihen) {
    const karte = el('div', 'karte');
    const rk = el('div', 'karte-kopf');
    rk.append(el('h2', '', `Reihe ${reihe.nr} · ${reihe.tonart} · ${reihe.knoepfe.length} Knöpfe`));
    const werkzeuge = el('div', 'zeile');
    for (const [beschriftung, halbtoene] of [
      ['−12', -12],
      ['−1', -1],
      ['+1', 1],
      ['+12', 12],
    ] as const) {
      const b = el('button', 'knopf', beschriftung);
      b.onclick = () => {
        const kopie = app.layout.kopie();
        kopie.verschiebeReihe(reihe.nr, halbtoene);
        app.setLayout(kopie);
      };
      werkzeuge.append(b);
    }
    rk.append(werkzeuge);
    karte.append(rk);

    const tabelle = document.createElement('table');
    tabelle.className = 'belegung';
    const kopfZeile = document.createElement('tr');
    kopfZeile.append(th('Knopf'), th('Druck'), th('Zug'), th('defekt'));
    tabelle.append(kopfZeile);

    for (const k of reihe.knoepfe) {
      const tr = document.createElement('tr');
      const zellen = [td(String(k.knopf))];
      for (const richtung of ['druck', 'zug'] as Richtung[]) {
        const zelle = document.createElement('td');
        const eingabe = document.createElement('input');
        eingabe.type = 'text';
        const defekt = richtung === 'druck' ? k.druckDefekt : k.zugDefekt;
        eingabe.value = defekt ? 'defekt' : k[richtung] === null ? '' : midiZuName(k[richtung]!);
        eingabe.onchange = () => {
          const wert = eingabe.value.trim();
          const kopie = app.layout.kopie();
          if (wert === '' || wert.toLowerCase() === 'defekt') {
            kopie.setzeKnopf(reihe.nr, k.knopf, richtung, null, wert.toLowerCase() === 'defekt');
          } else if (istGueltigerName(wert)) {
            kopie.setzeKnopf(reihe.nr, k.knopf, richtung, nameZuMidi(wert));
          } else {
            eingabe.classList.add('fehler');
            return;
          }
          eingabe.classList.remove('fehler');
          app.setLayout(kopie);
        };
        zelle.append(eingabe);
        zellen.push(zelle);
      }
      const defektZelle = document.createElement('td');
      const kasten = document.createElement('input');
      kasten.type = 'checkbox';
      kasten.checked = k.zugDefekt || k.druckDefekt;
      kasten.style.width = 'auto';
      kasten.onchange = () => {
        const kopie = app.layout.kopie();
        kopie.setzeKnopf(reihe.nr, k.knopf, 'zug', null, kasten.checked);
        app.setLayout(kopie);
      };
      defektZelle.append(kasten);
      zellen.push(defektZelle);
      tr.append(...zellen);
      tabelle.append(tr);
    }
    karte.append(el('div', 'scrollbar', [tabelle]));
    wurzel.append(karte);
  }

  const { nurDruck, nurZug } = app.layout.richtungsgebundeneToene();
  const u = app.layout.umfang();
  wurzel.append(
    el('div', 'hinweisleiste', [
      el('div', '', [
        el('div', '', `Umfang ${midiZuName(u.tief)} bis ${midiZuName(u.hoch)}, ${u.anzahl} Tonhöhen.`),
        el('div', 'mono', `nur Druck: ${nurDruck.map(midiZuName).join(', ') || '–'}`),
        el('div', 'mono', `nur Zug: ${nurZug.map(midiZuName).join(', ') || '–'}`),
        el('div', 'tertiaer', 'Diese Listen rechnet die App aus der Belegung aus, sie sind nicht fest eingetragen.'),
      ]),
    ]),
  );
  return wurzel;
}

/* ------------------------------------------------------------ Transposition */

export function transpositionPanel(app: AppKontext): HTMLElement {
  const wurzel = el('div', 'raster');
  wurzel.append(
    el('h2', '', 'Transposition'),
    el('div', 'editor-hinweis', 'Sortiert nach spielbaren Tönen, dann Balgwechseln, dann Abstand von 0.'),
  );
  if (!app.stueck.noten.length) {
    wurzel.append(el('div', 'tertiaer', 'Kein Stück geladen.'));
    return wurzel;
  }
  const tabelle = document.createElement('table');
  const kopf = document.createElement('tr');
  kopf.append(th('Halbtöne'), th('spielbar'), th('Balgwechsel'), th('längste Strecke'), th(''));
  tabelle.append(kopf);

  for (const z of transpositionsTabelle(app.layout, app.stueck.noten, app.optionen)) {
    const tr = document.createElement('tr');
    if (z.halbtoene === 0) tr.className = 'hervor';
    const knopf = el('button', 'knopf', 'anwenden');
    knopf.onclick = () => {
      app.setStueck({
        ...app.stueck,
        titel: `${app.stueck.titel} (${z.halbtoene >= 0 ? '+' : ''}${z.halbtoene})`,
        noten: app.stueck.noten.map((n) => ({ ...n, midi: n.midi + z.halbtoene })),
      });
    };
    const zelle = document.createElement('td');
    zelle.append(knopf);
    tr.append(
      td(`${z.halbtoene >= 0 ? '+' : ''}${z.halbtoene}`),
      td(`${z.spielbar} / ${z.gesamt}`),
      td(String(z.balgwechsel)),
      td(`${z.laengsteStrecke.toFixed(1)} s`),
      zelle,
    );
    tabelle.append(tr);
  }
  wurzel.append(el('div', 'scrollbar', [tabelle]));
  return wurzel;
}

/* ------------------------------------------------------------------ Griffe */

export function griffPanel(app: AppKontext): HTMLElement {
  const wurzel = el('div', 'panel-raster');
  const k = app.ergebnis.kennzahlen;

  const zahlen = el('div', 'raster');
  zahlen.append(el('h2', '', 'Kennzahlen'));
  const gitter = el('div', 'panel-raster');
  gitter.append(
    kennzahl(`${k.spielbar} / ${k.gesamt}`, 'spielbare Töne', k.spielbar < k.gesamt ? 'warn' : 'gut'),
    kennzahl(String(k.balgwechsel), 'Balgwechsel'),
    kennzahl(
      `${k.laengsteStrecke.toFixed(1)} s`,
      'längste Strecke in einer Richtung',
      k.laengsteStrecke > (app.optionen.bellowsCapacity ?? 4.5) * 0.95 ? 'warn' : '',
    ),
    kennzahl(String(k.luftstellen.length), 'Stellen mit Luftknopf', k.luftstellen.length ? 'warn' : ''),
    kennzahl(`${k.begleitungGefunden}`, 'Töne mit Begleitung'),
    kennzahl(`${k.begleitungGleicheReihe}`, 'davon in derselben Reihe'),
    kennzahl(String(k.stammreihe), 'Stammreihe'),
  );
  zahlen.append(gitter);

  if (k.nichtSpielbar.length) {
    const t = document.createElement('table');
    const kopf = document.createElement('tr');
    kopf.append(th('Ton'), th('Anzahl'));
    t.append(kopf);
    for (const n of k.nichtSpielbar) {
      const tr = document.createElement('tr');
      tr.append(td(n.name), td(String(n.anzahl)));
      t.append(tr);
    }
    zahlen.append(el('h2', '', 'Nicht spielbare Töne'), el('div', 'scrollbar', [t]));
  }
  if (k.luftstellen.length) {
    zahlen.append(
      el(
        'div',
        'hinweisleiste warn',
        `An ${k.luftstellen.length} Stellen reicht die Luft rechnerisch nicht. ` +
          `Dort muss mit dem Luftknopf nachgesetzt werden - sie sind in der Fortschrittsleiste weiss markiert.`,
      ),
    );
  }

  // --- Regler
  const regler = el('div', 'raster');
  regler.append(el('h2', '', 'Griffsuche'));
  const werte: Array<[keyof SolverOptionen, string, number, number, number, string]> = [
    ['bellowsChange', 'Balgwechsel', 0, 12, 0.1, 'links: lieber in einer Reihe bleiben · rechts: lieber Balgwechsel sparen'],
    ['rowJump', 'Reihenwechsel', 0, 15, 0.1, ''],
    ['fingerMove', 'Knopfabstand', 0, 5, 0.05, ''],
    ['homeRowBias', 'Stammreihe', 0, 5, 0.05, ''],
    ['bellowsCapacity', 'Balgkapazität (s)', 1.5, 12, 0.1, 'Sekunden Dauerspiel von ganz zu bis ganz offen'],
  ];
  for (const [schluessel, name, min, max, schritt, hinweis] of werte) {
    const r = document.createElement('input');
    r.type = 'range';
    r.min = String(min);
    r.max = String(max);
    r.step = String(schritt);
    r.value = String((app.optionen as Record<string, number>)[schluessel] ?? standardWert(schluessel));
    const anzeige = el('span', 'mono tertiaer', r.value);
    r.oninput = () => {
      anzeige.textContent = r.value;
    };
    r.onchange = () => app.setOptionen({ [schluessel]: Number(r.value) } as Partial<SolverOptionen>);
    regler.append(
      el('div', '', [
        el('label', 'feld', `${name}`),
        el('div', 'zeile', [r, anzeige]),
        hinweis ? el('div', 'editor-hinweis', hinweis) : el('span', ''),
      ]),
    );
  }
  const harmonie = el('button', app.optionen.optimizeHarmony === false ? 'knopf' : 'knopf aktiv', 'Zweite Stimme mitoptimieren');
  harmonie.onclick = () => {
    const neu = app.optionen.optimizeHarmony === false;
    app.setOptionen({ optimizeHarmony: neu });
    harmonie.classList.toggle('aktiv', neu);
  };
  regler.append(harmonie);

  // --- Griffliste
  const liste = el('div', 'raster');
  liste.append(el('h2', '', 'Griffe'));
  const t = document.createElement('table');
  const kopf = document.createElement('tr');
  kopf.append(th('#'), th('Zeit'), th('Ton'), th('Griff'), th('Begleitung'));
  t.append(kopf);
  for (const g of app.ergebnis.noten) {
    const tr = document.createElement('tr');
    tr.append(
      td(String(g.index + 1)),
      td(g.note.start.toFixed(2)),
      td(midiZuName(g.note.midi)),
      td(g.griff ? `R${g.griff.reihe} K${g.griff.knopf} ${g.griff.richtung === 'druck' ? '▼' : '▲'}` : '—'),
      td(g.begleitung ? `${midiZuName(g.begleitung.griff.midi)} (${g.begleitung.intervall})` : '—'),
    );
    if (!g.griff) tr.style.color = 'var(--warnung)';
    t.append(tr);
  }
  liste.append(el('div', 'scrollbar', [t]));

  wurzel.append(zahlen, regler, liste);
  return wurzel;
}

/* ---------------------------------------------------------------- Diagnose */

export function diagnosePanel(app: AppKontext): HTMLElement {
  const wurzel = el('div', 'raster');
  wurzel.append(el('h2', '', 'Selbsttest'));

  const ausgabe = el('div', 'raster');
  const knopf = el('button', 'knopf knopf-primaer', 'Timing prüfen');
  knopf.onclick = async () => {
    if (!app.sampler) {
      ausgabe.replaceChildren(el('div', 'hinweisleiste warn', 'Zuerst den Ton einschalten.'));
      return;
    }
    knopf.disabled = true;
    ausgabe.replaceChildren(el('div', 'tertiaer', 'rendert eine Tonleiter und misst sie aus …'));
    try {
      const leiter = await timingSelbsttest(app.layout, app.sampler, 0.25, 24, false);
      const einTon = await timingSelbsttest(app.layout, app.sampler, 0.25, 24, true);
      const bestanden = leiter.bestanden && einTon.bestanden;
      ausgabe.replaceChildren(
        el('h2', '', 'Tonleiter, acht verschiedene Stimmzungen'),
        el('div', 'panel-raster', [
          kennzahl(`${leiter.maxAbweichungMs.toFixed(2)} ms`, 'größte Abweichung', leiter.bestanden ? 'gut' : 'warn'),
          kennzahl(`${leiter.mittlereAbweichungMs.toFixed(2)} ms`, 'mittlere Abweichung'),
          kennzahl(`${leiter.erkannt} / ${leiter.toene}`, 'erkannte Einsätze'),
        ]),
        el('h2', '', 'Derselbe Ton 24-mal - misst nur die Planung'),
        el('div', 'panel-raster', [
          kennzahl(`${einTon.maxAbweichungMs.toFixed(2)} ms`, 'größte Abweichung', einTon.bestanden ? 'gut' : 'warn'),
          kennzahl(`${einTon.mittlereAbweichungMs.toFixed(2)} ms`, 'mittlere Abweichung'),
          kennzahl(`${einTon.erkannt} / ${einTon.toene}`, 'erkannte Einsätze'),
        ]),
        el(
          'div',
          bestanden ? 'hinweisleiste' : 'hinweisleiste warn',
          bestanden
            ? 'Bestanden. Die Töne wurden vom echten Scheduler geplant, offline gerendert und im ' +
              'Signal wieder ausgemessen. Der Rest, den die Tonleiter mehr zeigt als der einzelne ' +
              'Ton, ist die unterschiedliche Ansprache der Stimmzungen, nicht der Takt.'
            : 'Nicht bestanden. Abweichung ueber 10 ms oder Einsaetze nicht erkannt.',
        ),
      );
    } catch (e) {
      ausgabe.replaceChildren(el('div', 'hinweisleiste warn', String((e as Error).message)));
    }
    knopf.disabled = false;
  };

  const samplerInfo = el('div', 'raster');
  const s = app.sampler;
  samplerInfo.append(
    el('h2', '', 'Samples'),
    el(
      'div',
      'mono leise',
      s ? `${s.anzahl} Aufnahmen im Speicher` : 'Ton noch nicht eingeschaltet',
    ),
    s && s.fehlendeDateien.length
      ? el('div', 'hinweisleiste warn', `Fehlend: ${s.fehlendeDateien.join(', ')}`)
      : el('div', 'tertiaer', 'Der Klang kommt ausschließlich aus diesen Dateien, nie aus einem Oszillator.'),
  );

  wurzel.append(knopf, ausgabe, samplerInfo);
  return wurzel;
}

/* ----------------------------------------------------------------- Helfer */

function standardWert(k: keyof SolverOptionen): number {
  const werte: Record<string, number> = {
    bellowsChange: 2.5,
    rowJump: 5,
    fingerMove: 1,
    homeRowBias: 1.2,
    bellowsCapacity: 4.5,
  };
  return werte[k as string] ?? 0;
}

function kennzahl(wert: string, name: string, art = ''): HTMLElement {
  return el('div', `kennzahl ${art}`, [el('div', 'wert', wert), el('div', 'name', name)]);
}

function feld(name: string, eingabe: HTMLElement): HTMLElement {
  return el('div', '', [el('label', 'feld', name), eingabe]);
}

function dateiFeld(name: string, akzeptiert: string, aktion: (d: File) => Promise<void>): HTMLElement {
  const e = document.createElement('input');
  e.type = 'file';
  e.accept = akzeptiert;
  e.style.padding = '6px';
  e.onchange = async () => {
    const d = e.files?.[0];
    if (!d) return;
    try {
      await aktion(d);
    } catch (err) {
      alert(`${name}: ${(err as Error).message}`);
    }
    e.value = '';
  };
  return feld(name, e);
}

function th(text: string): HTMLTableCellElement {
  const e = document.createElement('th');
  e.textContent = text;
  return e;
}
function td(text: string): HTMLTableCellElement {
  const e = document.createElement('td');
  e.textContent = text;
  return e;
}

function lade(name: string, inhalt: string) {
  const blob = new Blob([inhalt], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
