#!/usr/bin/env python3
"""
Audio -> Noten. Getrennt von der Web-App, Ausgabe als JSON.

    python transcribe/pipeline.py "Griechischer Wein.mp3" --out data/songs/wein.json

Ablauf
  1. Stem-Trennung mit demucs (htdemucs). Die Melodie steckt in der Gesangsspur,
     die getrennt zu analysieren ist erheblich genauer als der Gesamtmix.
  2. Tempo und Beatraster mit librosa. Die Tempokandidaten aus der
     Autokorrelation werden gegen die erkannten Anschlaege geprueft, gewaehlt
     wird das Raster mit dem kleinsten mittleren Rasterfehler.
  3. Tonhoehen mit basic-pitch.
  4. Einstimmig machen, rastern, auf die Tonleiter rasten.
  5. Verifikation gegen das CQT-Spektrum - nicht gegen einen zweiten
     Tonhoehenverfolger. Ein zweiter Verfolger haengt sich an eine andere
     Stimme und liefert nur scheinbar katastrophale Zahlen.

Automatische Uebertragung ist immer eine Schaetzung. Die Guete-Angabe im
JSON sagt, wie gut - sie gehoert mit in die App.
"""
from __future__ import annotations

import argparse
import json
import shutil
import statistics
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np

# Zeilenweise ausgeben, sonst sieht man waehrend des langen demucs-Laufs nichts
sys.stdout.reconfigure(line_buffering=True)

TOLERANZ = 0.15          # Fenster um einen Rasterpunkt, in Anteilen der Sechzehntel-Weite
ZUFALLSQUOTE = 2 * TOLERANZ  # Trefferquote, die reine Fehlalarme schon erzeugen

TONKLASSEN = ["C", "Cis", "D", "Es", "E", "F", "Fis", "G", "As", "A", "B", "H"]


def midi_zu_name(m: int) -> str:
    return f"{TONKLASSEN[m % 12]}{m // 12 - 1}"


def fehlend(paket: str, hinweis: str) -> None:
    print(f"\n{paket} fehlt. {hinweis}", file=sys.stderr)
    print("  pip install -r transcribe/requirements.txt", file=sys.stderr)


# ----------------------------------------------------------------- Trennung

def trenne_stimme(pfad: Path, arbeit: Path, modell: str = "htdemucs") -> Path | None:
    """Gesangsspur mit demucs herausloesen. None, wenn demucs nicht da ist."""
    if shutil.which("demucs") is None:
        try:
            import demucs  # noqa: F401
        except ImportError:
            fehlend("demucs", "Ohne Stem-Trennung wird der Gesamtmix analysiert, das ist deutlich ungenauer.")
            return None
    befehl = [sys.executable, "-m", "demucs", "-n", modell, "--two-stems", "vocals",
              "-o", str(arbeit), str(pfad)]
    print(f"demucs {modell} laeuft (das dauert) …")
    ergebnis = subprocess.run(befehl, capture_output=True, text=True)
    if ergebnis.returncode != 0:
        print(ergebnis.stderr[-2000:], file=sys.stderr)
        return None
    treffer = list((arbeit / modell).rglob("vocals.wav"))
    return treffer[0] if treffer else None


# -------------------------------------------------------------------- Raster

def beatraster(y: np.ndarray, sr: int) -> tuple[float, float, float, float, np.ndarray]:
    """
    Tempo, Phase, Rasterfehler und Trefferquote.

    Zwei Fallen stecken hier, in die ich beide getappt bin.

    Erstens: den mittleren Rasterfehler in Millisekunden zu vergleichen waehlt
    immer das schnellste Tempo, weil dessen Raster am dichtesten ist. Das ergab
    215 bpm fuer ein Stueck, das auf 129 laeuft.

    Zweitens: auch normiert taugt der Mittelwert nichts. Ein guter Teil der
    erkannten Anschlaege sind Fehlalarme - Vibrato, Streicherschwellen, Atmer -
    und die liegen ueberall. Der Mittelwert kam fuer jedes Tempo bei 0.24
    heraus, wo reines Wuerfeln 0.25 waere: kein Signal.

    Was funktioniert, ist die Trefferquote: der Anteil der Anschlaege, die
    naeher als 15 % der Sechzehntel-Weite an einem Rasterpunkt liegen. Die
    Fehlalarme verteilen sich gleichmaessig und heben nur den Sockel an
    (0.30 bei ±15 %), das richtige Tempo ragt darueber heraus.
    """
    import librosa

    huelle = librosa.onset.onset_strength(y=y, sr=sr)
    anschlaege = librosa.onset.onset_detect(onset_envelope=huelle, sr=sr, units="time")
    if len(anschlaege) < 8:
        return 120.0, 0.0, float("nan"), 0.0, anschlaege

    kandidaten = set()
    tempi = list(np.atleast_1d(librosa.feature.tempo(onset_envelope=huelle, sr=sr)))
    tempi += list(np.unique(np.round(
        librosa.feature.tempo(onset_envelope=huelle, sr=sr, aggregate=None), 1)))
    for t in tempi:
        for faktor in (0.5, 1.0, 1.5, 2.0):
            b = float(t) * faktor
            if 55 <= b <= 220:
                kandidaten.add(round(b, 2))
    if not kandidaten:
        kandidaten = {120.0}

    bewertet = []
    for bpm in sorted(kandidaten):
        sechzehntel = 60.0 / bpm / 4.0
        beste = (-1.0, 0.0, float("inf"))
        for phase in np.linspace(0, sechzehntel, 200, endpoint=False):
            rest = np.abs(((anschlaege - phase + sechzehntel / 2) % sechzehntel) - sechzehntel / 2)
            quote = float(np.mean(rest < TOLERANZ * sechzehntel))
            if quote > beste[0]:
                beste = (quote, float(phase), float(np.median(rest)))
        quote, phase, median = beste
        # leichtes Uebergewicht fuer Tempi um 110, damit sich bei gleich gutem
        # Sitz nicht die doppelte oder halbe Zaehlzeit durchsetzt
        wertung = quote - 0.02 * abs(np.log2(bpm / 110.0))
        bewertet.append((-wertung, quote, bpm, phase, median))

    bewertet.sort()
    print(f"  Tempokandidaten (Trefferquote, bpm) - Sockel durch Fehlalarme: {ZUFALLSQUOTE:.2f}")
    for _, quote, bpm, _, med in bewertet[:5]:
        print(f"    {quote:.3f}  {bpm:6.1f} bpm  Median {med*1000:.0f} ms")
    _, quote, bpm, phase, median = bewertet[0]
    return bpm, phase, median, quote, anschlaege


def entferne_ausreisser(noten: list[dict]) -> tuple[list[dict], int]:
    """
    Uebersprechen aus der Stem-Trennung wegwerfen.

    Eine Gesangsspur ist eine Stimme und umfasst keine vier Oktaven. Was weit
    ausserhalb der Hauptlage liegt, stammt aus einem anderen Instrument, das
    die Trennung nicht ganz herausbekommen hat.
    """
    if len(noten) < 10:
        return noten, 0
    gewichte = sorted(((n["midi"], n["dur"]) for n in noten))
    summe = sum(g for _, g in gewichte)
    lauf = 0.0
    mitte = gewichte[len(gewichte) // 2][0]
    for midi, g in gewichte:
        lauf += g
        if lauf >= summe / 2:
            mitte = midi
            break
    behalten = [n for n in noten if abs(n["midi"] - mitte) <= 18]
    return behalten, len(noten) - len(behalten)


# ------------------------------------------------------------------ Tonhoehen

def tonhoehen(pfad: Path) -> list[dict]:
    """basic-pitch: Onset-Schwelle 0.55, Frame-Schwelle 0.35, Mindestlaenge 110 ms."""
    try:
        from basic_pitch.inference import predict
        from basic_pitch import ICASSP_2022_MODEL_PATH
    except ImportError:
        fehlend("basic-pitch", "Ohne basic-pitch gibt es keine Tonhoehen.")
        raise SystemExit(2)

    _, _, ereignisse = predict(
        str(pfad),
        model_or_model_path=ICASSP_2022_MODEL_PATH,
        onset_threshold=0.55,
        frame_threshold=0.35,
        minimum_note_length=110,
    )
    noten = []
    for start, ende, midi, amplitude, *_ in ereignisse:
        if ende - start < 0.05:
            continue
        noten.append({"midi": int(midi), "start": float(start), "dur": float(ende - start),
                      "vel": float(min(1.0, max(0.05, amplitude)))})
    noten.sort(key=lambda n: (n["start"], -n["midi"]))
    return noten


def einstimmig(noten: list[dict]) -> list[dict]:
    """Bei Ueberlappung gewinnt der lautere, sonst der hoehere."""
    aus: list[dict] = []
    for n in noten:
        if not aus:
            aus.append(dict(n))
            continue
        letzte = aus[-1]
        if n["start"] >= letzte["start"] + letzte["dur"] - 1e-4:
            aus.append(dict(n))
            continue
        if abs(n["start"] - letzte["start"]) < 0.02:
            besser = (n["vel"] > letzte["vel"] + 1e-6) or (
                abs(n["vel"] - letzte["vel"]) < 1e-6 and n["midi"] > letzte["midi"])
            if besser:
                aus[-1] = dict(n, start=letzte["start"])
        else:
            letzte["dur"] = n["start"] - letzte["start"]
            if letzte["dur"] < 0.03:
                aus.pop()
            aus.append(dict(n))
    return [n for n in aus if n["dur"] > 0.03]


def rastere(noten: list[dict], bpm: float, phase: float) -> list[dict]:
    """
    Anschlaege auf Sechzehntel schnappen, die erkannten Notenlaengen erhalten.

    Nicht alles auf gleichlange Achtel zwingen - ein gesungener Bogen hat
    Rubato. Wenn nach dem Rastern nur noch ein Notenwert uebrig ist, stimmt
    etwas nicht.
    """
    schritt = 60.0 / bpm / 4.0
    aus = []
    for n in noten:
        neu = dict(n)
        neu["start"] = round(max(0.0, phase + round((n["start"] - phase) / schritt) * schritt), 4)
        neu["dur"] = round(n["dur"], 4)
        aus.append(neu)
    aus.sort(key=lambda n: n["start"])
    # Ueberschneidungen durch das Rastern wieder aufloesen
    for i in range(len(aus) - 1):
        ende = aus[i]["start"] + aus[i]["dur"]
        if ende > aus[i + 1]["start"]:
            aus[i]["dur"] = round(max(0.04, aus[i + 1]["start"] - aus[i]["start"]), 4)
    return aus


def tonleiter_von(noten: list[dict], anzahl: int = 7) -> set[int]:
    gewicht: dict[int, float] = {}
    for n in noten:
        gewicht[n["midi"] % 12] = gewicht.get(n["midi"] % 12, 0.0) + n["dur"]
    return {pc for pc, _ in sorted(gewicht.items(), key=lambda x: -x[1])[:anzahl]}


def raste_auf_tonleiter(noten: list[dict], tonleiter: set[int]) -> tuple[list[dict], int]:
    """Einzelne Halbtonausrutscher einfangen."""
    geaendert = 0
    aus = []
    for n in noten:
        pc = n["midi"] % 12
        if pc in tonleiter:
            aus.append(n)
            continue
        for versatz in (-1, 1, -2, 2):
            if (pc + versatz) % 12 in tonleiter:
                aus.append(dict(n, midi=n["midi"] + versatz))
                geaendert += 1
                break
        else:
            aus.append(n)
    return aus, geaendert


# ----------------------------------------------------------------- Verifikation

def pruefe_gegen_spektrum(y: np.ndarray, sr: int, noten: list[dict]) -> tuple[float, float]:
    """
    Fuer jeden uebertragenen Ton pruefen, ob im CQT-Spektrum an dieser Stelle
    Energie auf dieser Tonhoehe liegt und ob sie dort ein lokales Maximum bildet.

    Nicht gegen einen zweiten Tonhoehenverfolger pruefen: der verfolgt eine
    andere Stimme (bei mir die Bassstimme, mit Haeufungen bei -19 und -24
    Halbtoenen) und sieht katastrophal aus, obwohl nur der Pruefaufbau taugt.
    """
    import librosa

    hop = 512
    tiefste = 36  # C2
    n_bins = 72
    C = np.abs(librosa.cqt(y=y, sr=sr, hop_length=hop,
                           fmin=librosa.midi_to_hz(tiefste), n_bins=n_bins,
                           bins_per_octave=12))
    treffer = 0
    raenge = []
    gezaehlt = 0
    for n in noten:
        mitte = n["start"] + n["dur"] / 2
        rahmen = int(round(mitte * sr / hop))
        if rahmen < 0 or rahmen >= C.shape[1]:
            continue
        b = n["midi"] - tiefste
        if b <= 0 or b >= n_bins - 1:
            continue
        gezaehlt += 1
        spalte = C[:, rahmen]
        if spalte[b] >= spalte[b - 1] and spalte[b] >= spalte[b + 1] and spalte[b] > 0:
            treffer += 1
        raenge.append(int(np.sum(spalte > spalte[b])) + 1)
    if not gezaehlt:
        return float("nan"), float("nan")
    return treffer / gezaehlt, float(statistics.median(raenge))


def sekundanteil(noten: list[dict]) -> float:
    """Echte Melodie liegt bei rund 0.6, Textur unter 0.1."""
    if len(noten) < 2:
        return 0.0
    schritte = [abs(noten[i + 1]["midi"] - noten[i]["midi"]) for i in range(len(noten) - 1)]
    return sum(1 for s in schritte if 1 <= s <= 2) / len(schritte)


def markiere_zwischenspiele(y_stimme: np.ndarray, sr: int, noten: list[dict]) -> int:
    """
    In Zwischenspielen singt niemand - dort greift die Uebertragung ein
    Begleitinstrument. Solche Stellen markieren, nicht verstecken.
    """
    import librosa

    hop = 512
    rms = librosa.feature.rms(y=y_stimme, hop_length=hop)[0]
    if not len(rms):
        return 0
    schwelle = float(np.percentile(rms, 60)) * 0.18
    markiert = 0
    for n in noten:
        a = int(n["start"] * sr / hop)
        b = int((n["start"] + n["dur"]) * sr / hop)
        stueck = rms[max(0, a):max(a + 1, min(len(rms), b))]
        if len(stueck) and float(np.mean(stueck)) < schwelle:
            n["instrumental"] = True
            markiert += 1
    return markiert


# ------------------------------------------------------------------- Hauptlauf

def main() -> int:
    p = argparse.ArgumentParser(description="Audio in Noten uebertragen")
    p.add_argument("audio")
    p.add_argument("--out", default=None)
    p.add_argument("--titel", default=None)
    p.add_argument("--no-separate", action="store_true", help="demucs ueberspringen")
    p.add_argument("--stimme", default=None,
                   help="fertige Gesangsspur weiterverwenden, statt demucs erneut laufen zu lassen")
    p.add_argument("--stimme-behalten", default=None,
                   help="die getrennte Gesangsspur hierhin sichern, damit sie wiederverwendbar bleibt")
    p.add_argument("--modell", default="htdemucs")
    args = p.parse_args()

    try:
        import librosa
    except ImportError:
        fehlend("librosa", "Ohne librosa gibt es kein Beatraster und keine Verifikation.")
        return 2

    quelle = Path(args.audio).expanduser()
    if not quelle.exists():
        print(f"nicht gefunden: {quelle}", file=sys.stderr)
        return 1

    hinweise: list[str] = []
    arbeit = Path(tempfile.mkdtemp(prefix="harmonika-"))
    if args.stimme:
        stimme = Path(args.stimme).expanduser()
        if not stimme.exists():
            print(f"Gesangsspur nicht gefunden: {stimme}", file=sys.stderr)
            return 1
        print(f"vorhandene Gesangsspur: {stimme.name}")
    else:
        stimme = None if args.no_separate else trenne_stimme(quelle, arbeit, args.modell)
        if stimme is not None and args.stimme_behalten:
            ziel_stimme = Path(args.stimme_behalten)
            ziel_stimme.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(stimme, ziel_stimme)
            print(f"Gesangsspur gesichert: {ziel_stimme}")
            stimme = ziel_stimme
    if stimme is None:
        hinweise.append("Ohne Stem-Trennung analysiert – der Gesamtmix ist deutlich ungenauer.")
        analyse_pfad = quelle
    else:
        analyse_pfad = stimme

    print("Tonhoehen mit basic-pitch …")
    roh = tonhoehen(analyse_pfad)
    print(f"  {len(roh)} Toene erkannt")

    y, sr = librosa.load(str(analyse_pfad), sr=22050, mono=True)
    y_ganz, _ = librosa.load(str(quelle), sr=22050, mono=True)

    bpm, phase, rasterfehler, trefferquote, anschlaege = beatraster(y_ganz, sr)
    print(f"  gewaehlt: {bpm:.1f} bpm, Phase {phase*1000:.0f} ms, "
          f"Rasterfehler {rasterfehler*1000:.0f} ms (Median), "
          f"Trefferquote {trefferquote:.2f} bei {len(anschlaege)} Anschlaegen")
    if trefferquote < ZUFALLSQUOTE + 0.05:
        hinweise.append(
            f"Das Beatraster sitzt kaum besser als zufällig (Trefferquote {trefferquote:.2f}, "
            f"Sockel {ZUFALLSQUOTE:.2f}). Tempo und Rasterung sind hier nicht zu trauen.")
    if rasterfehler > 0.05:
        hinweise.append(f"Rasterfehler {rasterfehler*1000:.0f} ms – das hört man bereits als falsches Timing.")
    elif rasterfehler > 0.03:
        hinweise.append(f"Rasterfehler {rasterfehler*1000:.0f} ms – grenzwertig.")

    noten, verworfen = entferne_ausreisser(roh)
    if verworfen:
        anteil = verworfen / len(roh)
        print(f"  {verworfen} Toene ausserhalb der Hauptlage verworfen ({anteil:.0%})")
        if anteil > 0.15:
            hinweise.append(
                f"{anteil:.0%} der erkannten Töne lagen außerhalb der Gesangslage. "
                "Aus anderen Spuren ist hier deutlich etwas durchgekommen.")
    noten = einstimmig(noten)
    noten = rastere(noten, bpm, phase)
    tonleiter = tonleiter_von(noten)
    noten, korrigiert = raste_auf_tonleiter(noten, tonleiter)
    print(f"  {len(noten)} Toene einstimmig, {korrigiert} auf die Tonleiter gerastet")
    print(f"  Tonleiter: {', '.join(TONKLASSEN[pc] for pc in sorted(tonleiter))}")

    werte = sorted({round(n["dur"], 2) for n in noten})
    if len(werte) < 3:
        hinweise.append("Nach dem Rastern bleiben kaum verschiedene Notenlängen – das Rubato ist verlorengegangen.")

    lokale_maxima, median_rang = pruefe_gegen_spektrum(y, sr, noten)
    anteil = sekundanteil(noten)
    print(f"  Verifikation: {lokale_maxima*100:.0f} % lokale Maxima, Median-Rang {median_rang:.0f}")
    print(f"  Sekundschritte: {anteil*100:.0f} %")
    if anteil < 0.25:
        hinweise.append(f"Nur {anteil*100:.0f} % Sekundschritte – hier wurde vermutlich keine Melodie "
                        "erfasst, sondern Textur.")
    if lokale_maxima < 0.8:
        hinweise.append(f"Nur {lokale_maxima*100:.0f} % der Töne bilden im Spektrum ein lokales Maximum.")

    if stimme is not None:
        markiert = markiere_zwischenspiele(y, sr, noten)
        if markiert:
            hinweise.append(f"{markiert} Töne liegen dort, wo niemand singt – vermutlich Zwischenspiel, "
                            "also ein Begleitinstrument.")
            print(f"  {markiert} Toene als Zwischenspiel markiert")

    umfang = (min(n["midi"] for n in noten), max(n["midi"] for n in noten)) if noten else (0, 0)
    ergebnis = {
        "titel": args.titel or quelle.stem,
        "bpm": round(bpm, 2),
        "quelle": quelle.name,
        "umfang": [midi_zu_name(umfang[0]), midi_zu_name(umfang[1])],
        "noten": [{k: v for k, v in n.items()} for n in noten],
        "guete": {
            "lokaleMaxima": round(float(lokale_maxima), 4),
            "medianRang": round(float(median_rang), 1),
            "sekundAnteil": round(float(anteil), 4),
            "rasterfehler": round(float(rasterfehler), 4),
            "hinweise": hinweise,
        },
    }

    ziel = Path(args.out) if args.out else Path("data/songs") / f"{quelle.stem}.json"
    ziel.parent.mkdir(parents=True, exist_ok=True)
    ziel.write_text(json.dumps(ergebnis, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\n{len(noten)} Noten -> {ziel}")
    for h in hinweise:
        print(f"  ! {h}")
    shutil.rmtree(arbeit, ignore_errors=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
