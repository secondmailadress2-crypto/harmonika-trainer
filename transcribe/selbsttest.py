#!/usr/bin/env python3
"""
Selbsttest der Transkriptions-Pipeline an einem Signal, dessen Antwort feststeht.

Baut "Alle meine Entchen" aus den echten Instrumentsamples zusammen, laesst
pipeline.py darauf los und vergleicht Ton fuer Ton mit dem Soll.

    python transcribe/selbsttest.py

Warum das noetig ist: wenn eine Uebertragung schlecht aussieht, muss man
unterscheiden koennen, ob die Pipeline kaputt ist oder ob die Aufnahme nichts
hergibt. Ohne einen Fall mit bekannter Antwort raet man.
"""
from __future__ import annotations

import json
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
from extract_samples import lies_wav, schreib_wav, name_zu_midi  # noqa: E402

RATE = 44100
BPM = 120
WURZEL = Path(__file__).resolve().parent.parent

# Der Lehrbuchgriff aus dem Solver: Reihe 2 Knoepfe 4-6, A4 aus Reihe 3.
FOLGE: list[tuple[str, float]] = [
    ("2-4-druck", 0.5), ("2-4-zug", 0.5), ("2-5-druck", 0.5), ("2-5-zug", 0.5),
    ("2-6-druck", 1), ("2-6-druck", 1),
    ("3-5-druck", 0.5), ("3-5-druck", 0.5), ("3-5-druck", 0.5), ("3-5-druck", 0.5),
    ("3-4-zug", 2),
    ("3-5-druck", 0.5), ("3-5-druck", 0.5), ("3-5-druck", 0.5), ("3-5-druck", 0.5),
    ("2-6-zug", 2),
    ("2-5-zug", 0.5), ("2-5-zug", 0.5), ("2-5-zug", 0.5), ("2-5-zug", 0.5),
    ("2-5-druck", 1), ("2-5-druck", 1),
    ("2-6-druck", 0.5), ("2-6-druck", 0.5), ("2-6-druck", 0.5), ("2-6-druck", 0.5),
    ("2-4-druck", 2),
]


def baue_testsignal(ziel: Path) -> list[dict]:
    layout = json.loads((WURZEL / "data" / "layout.json").read_text(encoding="utf-8"))
    viertel = 60.0 / BPM
    gesamt = sum(d for _, d in FOLGE) * viertel + 1.5
    misch = np.zeros(int(gesamt * RATE), dtype=np.float32)

    t = 0.0
    soll = []
    for datei, viertelzahl in FOLGE:
        reihe, knopf, richtung = datei.split("-")
        ton = layout["reihen"][int(reihe) - 1][richtung][int(knopf) - 1]
        pfad = WURZEL / "public" / "samples" / f"{datei}.wav"
        if not pfad.exists():
            raise SystemExit(f"Sample fehlt: {pfad}\nZuerst extract_samples.py laufen lassen.")
        x, _ = lies_wav(pfad)
        dauer = viertelzahl * viertel
        n = min(len(x), int(dauer * RATE))
        a = int(t * RATE)
        misch[a:a + n] += x[:n] * 0.7
        soll.append({"midi": name_zu_midi(ton), "start": round(t, 4), "dur": round(dauer * 0.95, 4)})
        t += dauer

    schreib_wav(ziel, misch, RATE)
    return soll


def main() -> int:
    arbeit = Path(tempfile.mkdtemp(prefix="harmonika-selbsttest-"))
    wav = arbeit / "entchen.wav"
    json_ziel = arbeit / "entchen.json"

    print("Testsignal aus den Instrumentsamples bauen …")
    soll = baue_testsignal(wav)
    print(f"  {len(soll)} Toene, {soll[-1]['start'] + soll[-1]['dur']:.1f} s")

    ergebnis = subprocess.run(
        [sys.executable, str(Path(__file__).parent / "pipeline.py"), str(wav),
         "--no-separate", "--out", str(json_ziel), "--titel", "Selbsttest"],
        capture_output=True, text=True, cwd=str(WURZEL),
    )
    for zeile in ergebnis.stdout.splitlines():
        print(f"  {zeile}")
    if ergebnis.returncode != 0:
        print(ergebnis.stderr[-2000:], file=sys.stderr)
        return 1

    daten = json.loads(json_ziel.read_text(encoding="utf-8"))
    ist = daten["noten"]
    guete = daten["guete"]

    soll_folge = [n["midi"] for n in soll]
    ist_folge = [n["midi"] for n in ist]
    # Wiederholungen zusammenfassen: gehaltene Toene zerlegt basic-pitch gern in
    # mehrere Anschlaege, weil die schwebend gestimmten Zungen den Pegel modulieren.
    def gestrafft(f: list[int]) -> list[int]:
        aus: list[int] = []
        for m in f:
            if not aus or aus[-1] != m:
                aus.append(m)
        return aus

    s_g, i_g = gestrafft(soll_folge), gestrafft(ist_folge)

    print("\nSoll:", soll_folge)
    print("Ist: ", ist_folge)
    print(f"\nOhne Wiederholungen  Soll {s_g}\n                     Ist  {i_g}")

    fehler: list[str] = []
    if s_g != i_g:
        fehler.append("Die Tonhoehenfolge stimmt nicht mit dem Soll ueberein.")
    if guete["lokaleMaxima"] < 0.9:
        fehler.append(f"Nur {guete['lokaleMaxima']:.0%} lokale Maxima, erwartet ueber 90 %.")
    if guete["medianRang"] > 2:
        fehler.append(f"Median-Rang {guete['medianRang']}, erwartet 1 oder 2.")
    if abs(daten["bpm"] - BPM) / BPM > 0.05:
        fehler.append(f"Tempo {daten['bpm']} bpm statt {BPM} bpm.")
    if guete["rasterfehler"] > 0.05:
        fehler.append(f"Rasterfehler {guete['rasterfehler']*1000:.0f} ms, erwartet unter 50 ms.")

    print(f"\nGuete: {guete['lokaleMaxima']:.0%} lokale Maxima, Median-Rang {guete['medianRang']}, "
          f"Tempo {daten['bpm']} bpm, Rasterfehler {guete['rasterfehler']*1000:.0f} ms")
    zusatz = len(ist_folge) - len(soll_folge)
    if zusatz:
        print(f"Hinweis: {zusatz} Toene mehr als im Soll - gehaltene Toene wurden in "
              f"Wiederholungen zerlegt. Im Editor mit einem Zug wieder zusammengefasst.")

    if fehler:
        print("\nNICHT BESTANDEN:")
        for f in fehler:
            print(f"  - {f}")
        return 1
    print("\nBESTANDEN: die Pipeline gibt das bekannte Stueck richtig zurueck.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
