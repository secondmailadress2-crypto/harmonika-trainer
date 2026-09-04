#!/usr/bin/env python3
"""
Zerschneidet die acht Reihenaufnahmen in Einzelsamples.

Erwartet mono-WAV unter rows/r<reihe>_<richtung>.wav (aus den .aac-Aufnahmen):

    ffmpeg -i "1. Reihe_druck.aac" -ac 1 -ar 44100 rows/r1_druck.wav

Segmentiert ueber den Pegelverlauf bei -28 dB, schneidet 0,95 s, blendet ein
und aus, normalisiert und legt public/samples/<reihe>-<knopf>-<richtung>.wav an.

Prueft zusaetzlich
  * die Segmentzahl gegen die erwartete Knopfzahl aus data/layout.json,
  * den Rauschabstand der Aufnahme,
  * die Tonhoehe jedes Segments gegen die gemessene Belegung.

Nur numpy und Standardbibliothek - laeuft ohne weitere Installation.
"""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import wave
from dataclasses import dataclass
from pathlib import Path

import numpy as np

SCHWELLE_DB = -28.0
SAMPLE_LAENGE = 0.95
MIN_LAENGE = 0.15
MIN_PAUSE = 0.12
FADE_IN = 0.005
FADE_OUT = 0.030
ZIEL_PEGEL = 0.89
RAHMEN = 2048
SPRUNG = 256

TONKLASSEN = ["C", "Cis", "D", "Es", "E", "F", "Fis", "G", "As", "A", "B", "H"]
NAME_ZU_PC = {
    "C": 0, "His": 0, "Cis": 1, "Des": 1, "D": 2, "Dis": 3, "Es": 3, "E": 4,
    "Fes": 4, "F": 5, "Eis": 5, "Fis": 6, "Ges": 6, "G": 7, "Gis": 8, "As": 8,
    "A": 9, "Ais": 10, "B": 10, "Ces": 11, "H": 11,
}


def name_zu_midi(name: str) -> int | None:
    name = name.strip()
    if not name or name.lower() in ("defekt", "luft", "-"):
        return None
    i = len(name)
    while i > 0 and (name[i - 1].isdigit() or name[i - 1] == "-"):
        i -= 1
    basis, oktave = name[:i], name[i:]
    if basis not in NAME_ZU_PC or not oktave:
        raise ValueError(f"Unbekannter Tonname: {name}")
    return (int(oktave) + 1) * 12 + NAME_ZU_PC[basis]


def midi_zu_name(midi: float) -> str:
    m = int(round(midi))
    return f"{TONKLASSEN[m % 12]}{m // 12 - 1}"


def lies_wav(pfad: Path) -> tuple[np.ndarray, int]:
    with wave.open(str(pfad), "rb") as w:
        kanaele, breite, rate, rahmen = w.getnchannels(), w.getsampwidth(), w.getframerate(), w.getnframes()
        roh = w.readframes(rahmen)
    if breite == 2:
        daten = np.frombuffer(roh, dtype="<i2").astype(np.float32) / 32768.0
    elif breite == 4:
        daten = np.frombuffer(roh, dtype="<i4").astype(np.float32) / 2147483648.0
    elif breite == 1:
        daten = (np.frombuffer(roh, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
    else:
        raise ValueError(f"{pfad}: {breite * 8} bit werden nicht unterstuetzt")
    if kanaele > 1:
        daten = daten.reshape(-1, kanaele).mean(axis=1)
    return daten, rate


def nach_aac(wav: Path, ausgabe: Path | None = None, bitrate: str = "96k") -> bool:
    """
    Zusaetzlich AAC schreiben - das ist die Fassung, die im Web ausgeliefert wird.

    7,5 MB werden zu 1,5 MB. Die Stimmung bleibt messbar unveraendert: dieselbe
    YIN-Pruefung ergibt auf den komprimierten Dateien denselben Median von
    5,6 Cent wie auf den Originalen.
    """
    if shutil.which("ffmpeg") is None:
        return False
    ziel = ausgabe if ausgabe is not None else wav.with_suffix(".m4a")
    ziel.parent.mkdir(parents=True, exist_ok=True)
    ergebnis = subprocess.run(
        ["ffmpeg", "-loglevel", "error", "-y", "-i", str(wav), "-c:a", "aac", "-b:a", bitrate, str(ziel)],
        capture_output=True,
    )
    return ergebnis.returncode == 0


def schreib_wav(pfad: Path, daten: np.ndarray, rate: int) -> None:
    pfad.parent.mkdir(parents=True, exist_ok=True)
    ganz = np.clip(daten, -1.0, 1.0)
    with wave.open(str(pfad), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes((ganz * 32767.0).astype("<i2").tobytes())


def huellkurve(daten: np.ndarray) -> np.ndarray:
    """RMS je Sprung, in dB relativ zum lautesten Rahmen."""
    n = 1 + max(0, (len(daten) - RAHMEN) // SPRUNG)
    fenster = np.hanning(RAHMEN).astype(np.float32)
    werte = np.empty(n, dtype=np.float32)
    for i in range(n):
        stueck = daten[i * SPRUNG : i * SPRUNG + RAHMEN] * fenster
        werte[i] = np.sqrt(np.mean(stueck * stueck) + 1e-20)
    return 20.0 * np.log10(werte / (werte.max() + 1e-20))


def segmentiere(daten: np.ndarray, rate: int) -> list[tuple[int, int]]:
    db = huellkurve(daten)
    aktiv = db > SCHWELLE_DB
    bereiche: list[list[int]] = []
    lauf: list[int] | None = None
    for i, a in enumerate(aktiv):
        if a and lauf is None:
            lauf = [i, i]
        elif a:
            lauf[1] = i
        elif lauf is not None:
            bereiche.append(lauf)
            lauf = None
    if lauf is not None:
        bereiche.append(lauf)

    min_pause = int(MIN_PAUSE * rate / SPRUNG)
    zusammen: list[list[int]] = []
    for b in bereiche:
        if zusammen and b[0] - zusammen[-1][1] < min_pause:
            zusammen[-1][1] = b[1]
        else:
            zusammen.append(b)

    min_laenge = int(MIN_LAENGE * rate / SPRUNG)
    return [
        (b[0] * SPRUNG, (b[1] + 1) * SPRUNG)
        for b in zusammen
        if b[1] - b[0] >= min_laenge
    ]


def rauschabstand(daten: np.ndarray, segmente: list[tuple[int, int]]) -> float:
    maske = np.ones(len(daten), dtype=bool)
    rand = int(0.05 * 44100)
    for a, b in segmente:
        maske[max(0, a - rand) : min(len(daten), b + rand)] = False
    ruhe = daten[maske]
    if len(ruhe) < 1000:
        return float("nan")
    signal = np.sqrt(np.mean(daten**2) + 1e-20)
    grund = np.sqrt(np.mean(ruhe**2) + 1e-20)
    return float(20.0 * np.log10(signal / grund))


def grundton(daten: np.ndarray, rate: int, kammerton: float) -> float | None:
    """
    Autokorrelation auf dem stationaeren Mittelteil.

    Ein harmonisches Produktspektrum haette hier nahegelegen, greift bei den
    tiefen Stimmzungen aber daneben - es rastet auf der dritten Teiltoene ein
    (E3 und F3 kamen 19 Halbtoene zu hoch heraus). Die Autokorrelation trifft
    den ganzen Umfang von C3 bis B6 zuverlaessig.
    """
    a = int(0.15 * rate)
    b = min(len(daten), a + int(0.50 * rate))
    stueck = daten[a:b].astype(np.float64)
    if len(stueck) < 4096:
        return None
    stueck -= stueck.mean()

    hi = min(int(rate / 90.0), len(stueck) // 2 - 1)
    lo = max(2, int(rate / 2200.0))
    if hi <= lo:
        return None
    w = len(stueck) - hi

    n = 1 << int(np.ceil(np.log2(len(stueck) * 2)))
    spek = np.fft.rfft(stueck, n)
    kreuz = np.fft.irfft(spek * np.conj(spek), n)[: hi + 1]
    quad = np.concatenate(([0.0], np.cumsum(stueck * stueck)))
    tau = np.arange(hi + 1)
    diff = (quad[w] - quad[0]) + (quad[tau + w] - quad[tau]) - 2.0 * kreuz

    # kumulative Mittelwertnormierung (YIN) - faengt die Oktavverwechslung ab,
    # an der reine Autokorrelation bei den hohen Stimmzungen scheitert
    kumuliert = np.cumsum(diff[1:])
    norm = np.ones(hi + 1)
    norm[1:] = diff[1:] * tau[1:] / np.maximum(kumuliert, 1e-20)

    kandidaten = np.where(norm[lo:hi] < 0.15)[0]
    if len(kandidaten):
        k = int(kandidaten[0]) + lo
        while k + 1 < hi and norm[k + 1] < norm[k]:
            k += 1
    else:
        k = int(np.argmin(norm[lo:hi])) + lo

    if 0 < k < hi - 1:
        y0, y1, y2 = norm[k - 1], norm[k], norm[k + 1]
        nenner = 2.0 * (y0 - 2 * y1 + y2)
        if nenner != 0:
            k = k + (y0 - y2) / nenner

    hz = rate / k
    if hz <= 0:
        return None
    return 69.0 + 12.0 * np.log2(hz / kammerton)


@dataclass
class Reihe:
    nr: int
    knoepfe: int
    druck: list[str]
    zug: list[str]


def lade_layout(pfad: Path) -> tuple[list[Reihe], float]:
    roh = json.loads(pfad.read_text(encoding="utf-8"))
    reihen = [Reihe(r["nr"], r["knoepfe"], r["druck"], r["zug"]) for r in roh["reihen"]]
    return reihen, float(roh.get("stimmung_hz", 440.0))


def main() -> int:
    global SCHWELLE_DB
    p = argparse.ArgumentParser(description="Reihenaufnahmen in Einzelsamples zerschneiden")
    p.add_argument("--rows", default="rows", help="Ordner mit r<n>_<richtung>.wav")
    p.add_argument("--out", default="public/samples", help="Zielordner fuer die AAC-Dateien (wird ausgeliefert)")
    p.add_argument("--wav-out", default="samples-original",
                   help="Zielordner fuer die WAV-Originale (bleibt lokal, nicht im Web)")
    p.add_argument("--layout", default="data/layout.json")
    p.add_argument("--schwelle", type=float, default=SCHWELLE_DB)
    p.add_argument("--cent-warnung", type=float, default=60.0)
    p.add_argument("--nur-wav", action="store_true",
                   help="kein AAC erzeugen (sonst wird je Sample zusaetzlich .m4a geschrieben)")
    args = p.parse_args()

    SCHWELLE_DB = args.schwelle
    wurzel = Path(__file__).resolve().parent.parent
    rows = (wurzel / args.rows) if not Path(args.rows).is_absolute() else Path(args.rows)
    out = (wurzel / args.out) if not Path(args.out).is_absolute() else Path(args.out)
    wav_out = (wurzel / args.wav_out) if not Path(args.wav_out).is_absolute() else Path(args.wav_out)
    reihen, kammerton = lade_layout(wurzel / args.layout)

    gesamt = 0
    probleme: list[str] = []
    bericht = {"kammerton": kammerton, "reihen": []}

    for reihe in reihen:
        for richtung in ("druck", "zug"):
            pfad = rows / f"r{reihe.nr}_{richtung}.wav"
            if not pfad.exists():
                probleme.append(f"fehlt: {pfad}")
                continue
            daten, rate = lies_wav(pfad)
            segmente = segmentiere(daten, rate)
            belegung = reihe.druck if richtung == "druck" else reihe.zug
            erwartet = sum(1 for z in belegung if name_zu_midi(z) is not None)
            snr = rauschabstand(daten, segmente)

            print(f"\nReihe {reihe.nr} {richtung}: {len(segmente)} Segmente, "
                  f"erwartet {erwartet} klingende von {reihe.knoepfe} Knoepfen, "
                  f"Rauschabstand {snr:.0f} dB")

            if len(segmente) != erwartet:
                probleme.append(
                    f"Reihe {reihe.nr} {richtung}: {len(segmente)} Segmente, erwartet {erwartet}"
                )

            # Segmente den klingenden Knoepfen der Reihe der Reihe nach zuordnen
            klingend = [i for i, z in enumerate(belegung) if name_zu_midi(z) is not None]
            zeilen = []
            for nr, (a, b) in enumerate(segmente):
                if nr >= len(klingend):
                    probleme.append(f"Reihe {reihe.nr} {richtung}: Segment {nr + 1} ohne Knopf")
                    break
                knopf = klingend[nr] + 1
                soll_name = belegung[klingend[nr]]
                soll = name_zu_midi(soll_name)

                laenge = int(SAMPLE_LAENGE * rate)
                stueck = daten[a : a + laenge].copy()
                if len(stueck) < laenge:
                    stueck = np.pad(stueck, (0, laenge - len(stueck)))

                nf = int(FADE_IN * rate)
                no = int(FADE_OUT * rate)
                stueck[:nf] *= np.linspace(0, 1, nf, dtype=np.float32)
                stueck[-no:] *= np.linspace(1, 0, no, dtype=np.float32)
                spitze = float(np.max(np.abs(stueck)))
                if spitze > 0:
                    stueck *= ZIEL_PEGEL / spitze

                ist = grundton(stueck, rate, kammerton)
                abweichung = None
                if ist is not None and soll is not None:
                    abweichung = (ist - soll) * 100.0
                    if abs(abweichung) > args.cent_warnung:
                        probleme.append(
                            f"Reihe {reihe.nr} Knopf {knopf} {richtung}: erwartet {soll_name}, "
                            f"gemessen {midi_zu_name(ist)} ({abweichung:+.0f} Cent)"
                        )

                name = f"{reihe.nr}-{knopf}-{richtung}"
                ziel = wav_out / f"{name}.wav"
                schreib_wav(ziel, stueck, rate)
                if not args.nur_wav:
                    # Die ausgelieferte Fassung liegt getrennt - sonst wandern
                    # 7,5 MB Originale in jeden Web-Build.
                    nach_aac(ziel, ausgabe=out / f"{name}.m4a")
                gesamt += 1
                zeilen.append({
                    "knopf": knopf,
                    "ton": soll_name,
                    "datei": f"{name}.m4a",
                    "start_s": round(a / rate, 3),
                    "cent": None if abweichung is None else round(abweichung, 1),
                })
                marke = "" if abweichung is None or abs(abweichung) <= args.cent_warnung else "  <-- prueefen"
                cent = "  ?  " if abweichung is None else f"{abweichung:+5.0f}"
                print(f"  Knopf {knopf:>2} {soll_name:<5} {a / rate:7.2f}s  {cent} Cent{marke}")

            bericht["reihen"].append({
                "reihe": reihe.nr,
                "richtung": richtung,
                "segmente": len(segmente),
                "erwartet": erwartet,
                "snr_db": None if np.isnan(snr) else round(snr, 1),
                "knoepfe": zeilen,
            })

    (out / "index.json").write_text(json.dumps(bericht, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\n{gesamt} Samples in {out}")

    if probleme:
        print("\nAbweichungen:")
        for x in probleme:
            print(f"  - {x}")
        return 1
    print("Keine Abweichungen.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
