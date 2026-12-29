# Harmonika-Trainer

Lern-Werkzeug für eine bestimmte steirische Harmonika: Novak/Michlbauer
„Premium Classic", 4-reihig, Stimmung G-C-F-B, 46 Diskantknöpfe, A = 440,2 Hz.

Die App rechnet beliebige Melodien in Knopf-, Reihen- und Balgrichtungs­anweisungen
um, sucht eine zweite Stimme dazu und spielt beides aus den Aufnahmen des
Instruments selbst zum Mitspielen ab.

**Starten:** `Harmonika-Trainer starten.bat` doppelklicken. Installiert beim ersten
Mal die Pakete, startet den Server und öffnet den Browser. Das Fenster bleibt offen —
es *ist* der Server; Schließen beendet ihn.

Von Hand:

```bash
npm install
npm run dev        # http://localhost:5180
npm test           # 57 Tests: Solver, Layout, Harmonie, Scheduler, MIDI
```

Der Port ist auf 5180 festgenagelt (`strictPort`). Vite soll bei belegtem Port
lautstark scheitern statt still auf 5181 auszuweichen — sonst schickt die
Startdatei den Browser auf eine tote Adresse. Genau das ist beim Testen passiert.

---

## Kostenlos veröffentlichen

Die Seite ist rein statisch — kein Server, keine Datenbank, kein Konto. Damit
läuft sie auf **GitHub Pages** gratis und ohne Laufzeitkosten.

```bash
git init && git add -A && git commit -m "Harmonika-Trainer"
git branch -M main
gh repo create harmonika-trainer --public --source=. --push
gh api -X POST repos/:owner/harmonika-trainer/pages -f build_type=workflow
```

Danach baut `.github/workflows/seite.yml` bei jedem Push automatisch, lässt die
57 Tests laufen und veröffentlicht nur, wenn sie grün sind. Adresse:
`https://<konto>.github.io/harmonika-trainer/`

**Größe:** Der Build ist 1,6 MB. Die Samples werden als AAC ausgeliefert statt
als WAV — 7,5 MB werden zu 1,5 MB, und die Ladezeit fällt von rund vier
Sekunden auf 0,6. Dass die Kompression die Stimmung nicht verzieht, ist mit
derselben YIN-Prüfung belegt wie beim Zerschneiden: Median 5,6 Cent, größte
17,4 Cent — Wert für Wert identisch zum Original.

Die WAV-Originale liegen unter `samples-original/` und sind absichtlich weder
im Repo noch im Build. Sie gehören nicht ins Netz, nur ins Archiv.

**Besucherzählung:** [GoatCounter](https://trainerdelux.goatcounter.com),
kostenlos für nichtkommerzielle Seiten, ohne Cookies. Gezählt werden Besuche
sowie die Ereignisse `ton-eingeschaltet` und `stueck-gestartet`
(`src/zaehler.ts`). `localhost` zählt nicht mit. Eigene Besuche nimmt man aus,
indem man die Seite einmal mit `#toggle-goatcounter` am Ende der Adresse öffnet.

---

## Was hier anders ist als in der Vorgängerfassung

| Problem damals | Ursache | Was jetzt gilt |
|---|---|---|
| Töne klangen wie ein Soundboard | Samples per `fetch()` in einer Sandbox blockiert | 91 echte WAV-Dateien unter `public/samples/`, per `fetch` + `decodeAudioData` geladen |
| Timing hörbar daneben | Noten aus einer `requestAnimationFrame`-Schleife angestoßen | Lookahead-Scheduler auf `AudioContext.currentTime`, Taktgeber im Worker |
| immer nur ein Knopf | einstimmiges Datenmodell | Melodie und Begleitton werden auf denselben Zeitpunkt geplant und leuchten gleichzeitig |
| Übertragungsfehler nicht korrigierbar | kein Editor | Piano-Roll-Editor mit Rückgängig/Wiederherstellen |

---

## Die Belegung ist Messwert

`data/layout.json` stammt aus acht Aufnahmen des Besitzers, Ton für Ton spektral
bestimmt. Sie wird nicht geraten und nicht verändert.

`transcribe/extract_samples.py` prüft sie beim Zerschneiden gegen die Aufnahmen
zurück — mit einer YIN-Grundtonschätzung auf dem stationären Mittelteil jedes
Samples:

```
91 Samples geprüft, Median 5,6 Cent Abweichung, größte 17,4 Cent, keine über 30 Cent.
Alle acht Aufnahmen ergaben genau die erwartete Segmentzahl (13/12, 12/12, 11/11, 10/10).
```

Damit ist sowohl die Belegung als auch die Zuordnung Segment → Knopf unabhängig
bestätigt.

Abgeleitet, **im Code berechnet und nirgends fest eingetragen** (der Instrument-Editor
muss durchschlagen):

* Umfang C3 bis B6, 39 verschiedene Tonhöhen, alle zwölf Tonklassen
* nur Druck: C3, D3, E3, F6, A6, B6
* nur Zug: Fis3, Es4, Fis4, Es5, Fis5, Es6
* Reihe 1 Knopf 13 gibt auf Zug keinen Ton — der Solver schlägt ihn dort nie vor,
  die Oberfläche zeichnet ihn gestrichelt rot

Die Bass-Seite ist noch nicht vermessen. `LayoutRoh.bass` steht als Struktur bereit
und wird von `Layout` schon gelesen und exportiert; es fehlen nur die Daten.

---

## Der Griff-Solver

Viterbi über die Notenfolge, Zustand ist das Paar **(Griffkandidat, Balgstand)**.
Ein Ton liegt meist auf mehreren Knöpfen — das ist eine Wegsuche, kein Nachschlagen.

### Balgweg als eigene Zustandsdimension

Ohne sie kommt eine Lösung heraus, die rechnerisch optimal und praktisch unspielbar
ist: fast alles auf Zug, weil das keine Wechselkosten erzeugt.

33 Stufen von *ganz zu* (0) bis *ganz offen* (32), Kapazität 4,5 s Dauerspiel über
den vollen Weg. Der Zustand speichert den **exakten Gleitkommastand** und wird nur
für den Zustandsraum auf 33 Kübel gerundet. Das ist der Grund, warum ein Lauf aus
32 Sechzehnteln keine künstlichen Balgwechsel bekommt: würde man die Notendauer
selbst runden, würden 0,89 Stufen pro Note zu 1 aufgerundet und der Balg wäre nach
32 Noten zwölf Prozent zu weit.

Der Startstand ist frei wählbar — der Spieler setzt den Balg vor dem ersten Ton.
Ein winziger Aufschlag pro Stufe Abstand zur Mitte sorgt dafür, dass ohne Not
trotzdem neutral begonnen wird.

Läuft ein Schritt in eine Sackgasse, wird die Luftgrenze **für genau diesen Schritt**
mit hohem Strafwert gelockert statt abzubrechen. Die Stelle wird gemeldet: in der
Fortschrittsleiste weiß markiert, im Reiter *Griffe* gezählt.

### Kosten

| Regler | Standard | Bedeutung |
|---|---|---|
| `bellowsChange` | 2,5 | Balgwechsel — auf der Steirischen normal, darf nicht teuer sein |
| `bellowsFreeGap` | 0,25 s | ab dieser Pause ist der Wechsel gratis und der Balg darf nachgesetzt werden |
| `rowJump` | 5,0 | pro Reihe Abstand — das eigentlich Teure |
| `fingerMove` | 1,0 | pro Knopf Abstand |
| `homeRowBias` | 1,2 | Vorliebe für die Stammreihe |
| `repeatSameButton` | −0,6 | derselbe Knopf hintereinander ist bequem |

`bellowsChange` ist im Reiter *Griffe* als Regler bedienbar — links „lieber in einer
Reihe bleiben", rechts „lieber Balgwechsel sparen". Das ist die Kreuzgriff-Entscheidung
und ändert das Ergebnis stark.

**Stammreihe:** wird aus der Tonart des Stücks bestimmt, nicht aus der Zahl greifbarer
Töne. Zählt man nur Greifbarkeit, gewinnt bei „Alle meine Entchen" die F-Reihe (sie kann
C, E, F, G **und** A, nur kein D) und das Stück landet komplett in Reihe 3 — spielbar,
aber nicht der C-Griff, den man lernen will.

### Zweite Stimme

Wird **mitoptimiert**, nicht nachgelagert gesucht: zu jedem Melodiekandidaten steht die
beste Begleitung schon fest, ihre Kosten fließen in die Emissionskosten des Melodiegriffs
ein. Ein Melodiegriff, der einen guten Begleitton erlaubt, gewinnt gegen einen, der keinen
zulässt.

* **Harte Bedingung:** gleiche Balgrichtung. Zwei Töne in unterschiedlicher Balgrichtung
  sind physikalisch unmöglich.
* Nur **Terz** (3, 4) oder **Sexte** (8, 9) unterhalb. Quarten und Quinten klingen hohl.
* Begleitton muss in der Tonleiter des Stücks liegen (die sieben häufigsten Tonklassen).
* Erreichbar: höchstens eine Reihe daneben, höchstens 3 Knöpfe Abstand.
* Kosten: `reihenabstand·5 + knopfabstand + (terz ? 0 : 2)`.

### Transposition

Alle Verschiebungen −12 bis +12 werden durchgerechnet und nach spielbaren Tönen,
dann Balgwechseln, dann Abstand von 0 sortiert. Oft der Unterschied zwischen
unspielbar und mühelos.

---

## Audio

### Samples

```bash
# einmalig: acht .aac-Aufnahmen nach mono-WAV
for i in 1 2 3 4; do for d in druck zug; do
  ffmpeg -i "$i. Reihe_$d.aac" -ac 1 -ar 44100 rows/r${i}_${d}.wav
done; done

python transcribe/extract_samples.py
```

Segmentiert über den Pegelverlauf bei −28 dB, schneidet 0,95 s, blendet ein und aus,
normalisiert, schreibt `public/samples/<reihe>-<knopf>-<richtung>.wav` und prüft
Segmentzahl, Rauschabstand und Tonhöhe gegen `data/layout.json`.

Töne, die länger sind als das Sample, schleifen den stationären Mittelteil
(0,28 s bis 0,72 s) statt abzubrechen. Es gibt **keinen Oszillator** im Signalweg —
außer für den Metronom-Klick.

### Scheduling

Nach „A Tale of Two Clocks":

* Taktgeber alle 25 ms, **in einem Worker**
* pro Durchlauf alles einplanen, was in den nächsten 100 ms fällig ist
* jede Note mit `source.start(wann)` gegen `audioContext.currentTime`
* die Visualisierung läuft getrennt in `requestAnimationFrame` und **liest nur**
  `currentTime` — sie löst niemals einen Ton aus

Der Worker ist kein Zierrat: im Hauptfaden drosselt der Browser `setInterval` auf
etwa eine Sekunde, sobald das Fenster verdeckt ist. Der Vorlauf von 100 ms reicht
dann nicht mehr, alle Noten kommen zu spät und werden auf einmal angestoßen. Genau
das ist beim Testen passiert.

Tempo 20 % bis 150 %, wirkt während der Wiedergabe: bei jeder Änderung wird der
Anker auf die aktuelle Position neu gesetzt, deshalb springt nichts.

### Timing-Prüfung

Reiter *Diagnose* → **Timing prüfen**. Der echte Scheduler plant eine Tonleiter,
das Ergebnis wird in einen `OfflineAudioContext` gerendert und die Einsätze werden
im gerenderten Signal wieder ausgemessen. Geprüft wird die ganze Kette, nicht die
Rechnung.

```
Tonleiter, acht verschiedene Stimmzungen   max 6,85 ms   Mittel 3,36 ms   24/24
Derselbe Ton 24-mal, nur die Planung       max 2,02 ms   Mittel 1,43 ms   24/24
```

Beide unter der Grenze von 10 ms. Der Unterschied zwischen beiden Zeilen ist die
unterschiedliche Ansprache der Stimmzungen, nicht der Takt — deshalb stehen beide da.

---

## Transkription: Audio → Noten

Eigene Python-Pipeline, getrennt von der Web-App, Ausgabe als JSON.

```bash
pip install -r transcribe/requirements.txt
pip install --no-deps basic-pitch          # siehe Kommentar in requirements.txt
python transcribe/pipeline.py "Griechischer Wein.mp3" --out data/songs/wein.json
```

`basic-pitch` nagelt `tensorflow<2.15.1` fest, wofuer es ab Python 3.11 kein Rad
mehr gibt. Die ONNX-Laufzeit reicht aber vollstaendig — das Modell liegt als
`nmp.onnx` im Paket. Deshalb die Abhaengigkeiten von Hand und `--no-deps`.

1. **Stem-Trennung** mit `demucs -n htdemucs --two-stems vocals`. Die Melodie steckt
   in der Gesangsspur; die getrennt zu analysieren ist erheblich genauer als der
   Gesamtmix. `--no-separate` überspringt den Schritt und meldet das in den Hinweisen.
2. **Beatraster** mit librosa — und hier stecken zwei Fallen, in die ich beide
   getappt bin:

   * Den **mittleren Rasterfehler in Millisekunden** über die Tempokandidaten zu
     vergleichen wählt immer das schnellste Tempo, weil dessen Sechzehntelraster am
     dichtesten ist und in ein dichteres Raster alles besser passt. Ergebnis:
     215 bpm für ein Stück, das auf 129 läuft.
   * Auch **normiert** taugt der Mittelwert nichts. Ein guter Teil der erkannten
     Anschläge sind Fehlalarme — Vibrato, Streicherschwellen, Atmer — und die
     liegen überall. Der normierte Mittelwert kam für *jedes* Tempo bei 0,24
     heraus, wo reines Würfeln 0,25 wäre. Kein Signal.

   Was funktioniert, ist die **Trefferquote**: der Anteil der Anschläge, die näher
   als 15 % der Sechzehntelweite an einem Rasterpunkt liegen. Die Fehlalarme
   verteilen sich gleichmäßig und heben nur den Sockel an (0,30 bei ±15 %), das
   richtige Tempo ragt darüber hinaus. Für „Griechischer Wein" zieht 129,2 bpm mit
   0,41 klar an allen anderen vorbei. Liegt die beste Quote nahe am Sockel, sagt
   die Pipeline, dass dem Raster nicht zu trauen ist.

   Ausgegeben wird der **Median** des Rasterfehlers, nicht der Mittelwert:
   unter 30 ms ist gut, ab 50 ms hört man es als falsches Timing.
### Verifikation

Für jeden übertragenen Ton wird geprüft, ob im CQT-Spektrum an dieser Stelle Energie
auf dieser Tonhöhe liegt und ob sie dort ein lokales Maximum bildet. Ausgegeben werden
Anteil lokaler Maxima und Median-Rang.

**Nicht** gegen einen zweiten Tonhöhenverfolger prüfen. Der verfolgt eine andere Stimme
— in der Vorarbeit hing er an der Bassstimme, mit Häufungen bei −19 und −24 Halbtönen,
also Oktave plus Quinte. Das sieht katastrophal aus, obwohl nur der Prüfaufbau untauglich
ist.

Dieselbe Falle steckte auch in `extract_samples.py`: ein harmonisches Produktspektrum
rastete bei den tiefen Stimmzungen auf der dritten Teiltöne ein und meldete E3 und F3
um 19 Halbtöne zu hoch. Deshalb steht dort jetzt YIN.

### Selbsttest an einem Fall mit bekannter Antwort

```bash
python transcribe/selbsttest.py
```

Baut „Alle meine Entchen" aus den echten Instrumentsamples zusammen, lässt die
Pipeline darauf los und vergleicht Ton für Ton. Ohne so einen Fall kann man bei
einem schlechten Ergebnis nicht unterscheiden, ob die Pipeline kaputt ist oder ob
die Aufnahme nichts hergibt.

```
Soll  60 62 64 65 67 69 67 69 67 65 64 67 60
Ist   60 62 64 65 67 69 67 69 67 65 64 67 60
100 % lokale Maxima · Median-Rang 1 · Tempo 117,5 statt 120 bpm · Rasterfehler 23 ms
```

Die Tonhöhenfolge stimmt exakt. Die drei Töne Unterschied in der ungestrafften
Fassung sind **gehaltene Töne, die in Wiederholungen zerfallen**: die schwebend
gestimmten Zungenpaare modulieren den Pegel, und basic-pitch liest das als neuen
Anschlag. Im Editor sind sie mit einem Zug wieder zusammengefasst — genau dafür
gibt es ihn.

### Was dabei für „Griechischer Wein" herauskam

Ehrlich, weil es der Punkt ist: **nicht brauchbar.** Die Pipeline sagt es selbst,
auf drei voneinander unabhängigen Wegen:

```
23 % der erkannten Töne lagen außerhalb der Gesangslage → Stem-Trennung sprach über
11 % Sekundschritte (echte Melodie ~60 %, hier gemessen 34 % beim Testsignal)
77 % lokale Maxima statt der erwarteten über 90 %
```

Die Gesangsspur dieser Aufnahme enthält eine durchgehende hohe Lage (Es5, 171 von
443 Tönen), unter der die eigentliche Melodie liegt. Ein Versuch, das über
Oktavglättung zu reparieren, brachte 11 % → 14 % — kosmetisch, also nicht
eingebaut. Das Stück ist damit ein Fall für den Editor oder für MIDI-Import,
nicht für die automatische Übertragung. Das Ergebnis liegt trotzdem unter
`data/songs/griechischer-wein.json`, damit man es sich ansehen kann.

### Grenzen, die die Pipeline selbst meldet

* **Zwischenspiele**: wo im Gesangs-Stem niemand singt, greift die Übertragung ein
  Begleitinstrument. Solche Töne werden mit `instrumental: true` markiert und gezählt.
* **Übersprechen der Stem-Trennung**: eine Gesangsspur ist eine Stimme und umfasst
  keine vier Oktaven. Was mehr als anderthalb Oktaven von der Hauptlage abliegt, wird
  verworfen und gezählt.
* **Dichte Mischungen ohne Melodiestimme**: der Anteil der Sekundschritte wird
  ausgegeben. Textur liegt unter 10 %, eine echte Melodie deutlich darüber — wie hoch,
  hängt vom Stück ab (das Entchen-Testsignal kommt wegen seiner vielen Tonwiederholungen
  auf 34 %). Unter 25 % warnt die Pipeline, und die App zeigt die Warnung im
  Reiter *Stück*.

---

## Oberfläche

Stil: **linear.app** aus `VoltAgent/awesome-design-md` — dunkle Flächenleiter statt
Schatten, 1px-Haarlinien für Tiefe, Lavendel nur, wo es etwas bedeutet.
Balgrichtung ist farbcodiert: **Druck = Bernstein**, **Zug = Lavendel**,
nicht greifbar = Rot. Beschriftung durchgehend deutsch, deutsche Tonnamen
(B = B♭, H = B natur).

* **Griffbrett** — alle vier Reihen in echter Staffelung (bassseitig bündig, kinnseitig
  treppt jede Reihe um einen Knopf zurück), quer oder hochkant, Beschriftung wahlweise
  Druckton / Zugton / Knopfnummer. Die Reihenfolge ist umschaltbar und steht
  voreingestellt auf **4 · B oben**, weil auf diesem Instrument die kurze B-Reihe oben
  liegt — sonst muss man bei jedem Griff umdenken. Wichtig dabei: gespiegelt wird nur
  der Anzeigeplatz quer zu den Reihen, nicht die kinnseitige Treppung. Die gehört zur
  Reihe selbst und würde sonst mitkippen. Melodie leuchtet voll, Begleitung als Ring, der
  nächste Ton blass. Klick auf einen Knopf spielt ihn.
* **Balg** — Richtung groß, Füllstand als Balken, dazu wie viele Sekunden in der
  laufenden Richtung noch bleiben. Unter 0,8 s wird die Zahl rot.
* **Ableser** — aktueller Ton mit Reihe, Knopf, Richtung und Begleitton, nächster blass.
* **Transport** — Start/Stopp (auch Leertaste), Ton für Ton vor und zurück, Tempo,
  Metronom, Begleitung an/aus. Fortschrittsleiste farbcodiert nach Balgrichtung,
  klicken springt, ziehen markiert eine Schleife.
* **Editor** — Piano-Roll: ziehen verschiebt, rechter Rand zieht die Länge, Doppelklick
  legt an oder löscht, Entf löscht die Auswahl, Strg+Z / Strg+Umschalt+Z, Mausrad
  scrollt, Strg+Mausrad zoomt. Jeder Klick spielt den zugehörigen Sample-Ton. Darunter
  die Originalaufnahme als Wellenform auf derselben Zeitachse. Nach jeder Änderung
  werden die Griffe neu gerechnet.
* **Griffe** — Kennzahlen, Liste der nicht spielbaren Töne nach Häufigkeit,
  Luftstellen, Regler für die Kostenfunktion, vollständige Grifftabelle.
* **Transposition** — alle 25 Verschiebungen mit einem Klick anwendbar.
* **Instrument** — Belegung ändern, Reihen um Halbtöne oder Oktaven verschieben,
  Knöpfe als defekt markieren, Import/Export, zurück auf die Messwerte.

Stand liegt in `localStorage` und lässt sich als Projektdatei exportieren
(Stück + Belegung + Solver-Einstellungen in einem JSON).

---

## Aufbau

```
harmonika-trainer/
├── src/
│   ├── core/     layout.ts  solver.ts  harmony.ts  notes.ts  songs.ts  midi.ts
│   ├── audio/    scheduler.ts  samples.ts  takt.worker.ts  selbsttest.ts
│   ├── ui/       fretboard.ts  bellows.ts  transport.ts  editor.ts  panels.ts
│   └── main.ts
├── public/samples/   91 WAV-Dateien
├── transcribe/       extract_samples.py  pipeline.py  selbsttest.py  requirements.txt
├── data/             layout.json  songs/
└── tests/            solver  layout  harmony  scheduler
```

Vite + TypeScript, kein Framework. Web Audio API direkt, keine Audio-Bibliothek —
das Scheduling ist der Kern und soll nicht hinter einer Abstraktion verschwinden.
Der MIDI-Leser (`core/midi.ts`) ist ebenfalls selbst geschrieben; eine Bibliothek
wäre hier Ballast.

---

## Regressionstests

`npm test` — 57 Tests. Die drei aus der Aufgabenstellung:

1. **„Alle meine Entchen" in C** löst im C-Griff: Reihe 2, Knöpfe 4–6, im Wechsel
   Druck/Zug. C4 → K4 Druck, D4 → K4 Zug, E4 → K5 Druck, F4 → K5 Zug.
   *Mit einer Ausnahme mit Ansage:* **A4 gibt es in Reihe 2 nicht.** Der Gleichton
   G4 auf Knopf 6 verdrängt es — auf Zug liegt dort G4 statt A4. Die A-Phrasen und
   der eine Ton dazwischen weichen deshalb nach Reihe 3 aus (Knopf 5 Druck = A4,
   Knopf 4 Zug = G4), alles andere bleibt in Reihe 2. Der Test prüft genau das:
   wer Reihe 2 verlässt, muss A4 sein oder direkt daneben liegen.
2. **32 Sechzehntel** (F4 G4 H4 D5 achtmal, Reihe 2 Knöpfe 5–8 auf Zug) bekommen
   **null** Balgwechsel und brauchen keine Luftlockerung.
3. **Zwölf ganze Töne à 1 s** werden nicht komplett auf Zug gelöst, und die längste
   Strecke in einer Richtung bleibt unter der Balgkapazität.

Dazu: kein Griff verwendet Reihe 1 Knopf 13 auf Zug; richtungsgebundene Töne kommen
in der einzig möglichen Richtung; Begleittöne sind ausschließlich Terzen und Sexten
in gleicher Balgrichtung; der Scheduler plant sample-genau, nie in die Vergangenheit,
nie weiter als der Vorlauf, und beide Stimmen auf denselben Zeitpunkt.

---

## Abnahmekriterien

| | Kriterium | Beleg |
|---|---|---|
| ✔ | „Alle meine Entchen" in C löst in Reihe 2, Knöpfe 4–6 | `tests/solver.test.ts`, Ausnahme A4 oben dokumentiert |
| ✔ | Gleichmäßige Tonleiter, Abweichung unter 10 ms | Reiter *Diagnose*: 6,85 ms bzw. 2,02 ms |
| ✔ | Klang aus den Aufnahmen, auch beim Einzelschritt | `Sampler.spiele` ist der einzige Tonweg, `schritt()` geht denselben |
| ✔ | Melodie und Begleitton gleichzeitig hörbar und sichtbar | ein `wann` für beide Stimmen, Ring am Begleitknopf |
| ✔ | Begleittöne nur Terzen und Sexten | `harmony.ts`, Test |
| ✔ | Kein Griff nutzt Reihe 1 Knopf 13 auf Zug | Test |
| ✔ | Balgstand läuft nie über, außer an gemeldeten Stellen | Test + Luftstellen-Anzeige |
| ✔ | Übertragene Stücke Note für Note korrigierbar | Piano-Roll-Editor |
| ✔ | Güteangabe zu jedem übertragenen Stück | `guete` im JSON, Karte im Reiter *Stück* |
