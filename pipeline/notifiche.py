"""
Sorare Coach - notifiche sul telefono con l'app ntfy (lo stesso canale di Dunk Coach).

Gira dopo ogni aggiornamento dei dati (pipeline/aggiorna.py) e manda:
- ogni mattina, una volta al giorno (dalle 8 italiane): formazione del club, picker e scalata, calcio e NBA;
- quando l'obiettivo della scalata cambia: tappa superata (sale) o scalata ripartita (scende);
- quando il club sale di tappa.

Canale in pipeline/notifiche.json ("canale"), oppure nella variabile NTFY_TOPIC, che ha la precedenza.
Quello che è già stato mandato resta in cache/notifiche.json (salvata dalla cache di GitHub Actions).

Uso:
    python pipeline/notifiche.py            # controlla e manda
    python pipeline/notifiche.py --prova    # stampa soltanto
    python pipeline/notifiche.py --messaggio "ciao"
"""
import json
import os
import subprocess
import sys
import urllib.request
from datetime import datetime
from zoneinfo import ZoneInfo

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STATO = os.path.join(ROOT, "cache", "notifiche.json")
DATI = os.path.join(ROOT, "app", "data.json")
NTFY = os.environ.get("NTFY_SERVER", "https://ntfy.sh").rstrip("/")
APP_URL = "https://elforna-ai.github.io/sorare-coach/"
ROMA = ZoneInfo("Europe/Rome")
NOMI = {"FOOTBALL": "Calcio", "NBA": "NBA"}


def leggi(percorso, predef):
    try:
        with open(percorso, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return predef


def manda(canale, titolo, testo, prova, tag="crystal_ball"):
    print(f"--- {titolo}\n{testo}")
    if prova:
        return
    corpo = {"topic": canale, "title": titolo, "message": testo, "click": APP_URL, "tags": [tag]}
    req = urllib.request.Request(NTFY + "/", data=json.dumps(corpo).encode("utf-8"), method="POST",
                                 headers={"User-Agent": "sorare-coach", "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        r.read()


def pct(p):
    return "–" if p is None else f"{round(p * 100)}%"


def riepilogo():
    r = subprocess.run(["node", os.path.join(ROOT, "pipeline", "riepilogo.mjs"), DATI],
                       capture_output=True, text=True, timeout=120)
    if r.returncode:
        raise RuntimeError(r.stderr[-500:])
    return json.loads(r.stdout)


def testo_riepilogo(ris):
    righe = []
    for sport, r in ris.items():
        righe.append(f"{NOMI.get(sport, sport).upper()}")
        if r.get("club"):
            righe.append(f"Club (~{r['club']['punti']} pt): " + ", ".join(r["club"]["giocatori"]))
        if r.get("picker"):
            righe.append(f"Picker: {r['picker']['nome']} ({pct(r['picker']['p'])})")
        if r.get("cento"):
            righe.append(f"Sfida 100 punti: {r['cento']['nome']} ({pct(r['cento']['p'])})")
        if r.get("scalata"):
            s = r["scalata"]
            righe.append(f"Scalata {s['obiettivo']}: {pct(s['p'])} con " + ", ".join(s["giocatori"]))
        righe.append("")
    return "\n".join(righe).strip()


def eventi(dati, stato):
    """Messaggi per i cambi della scalata e del club rispetto all'ultima volta. Aggiorna stato."""
    msg = []
    for sport, sp in (dati.get("sport") or {}).items():
        nome = NOMI.get(sport, sport)
        ob = (sp.get("scalata") or {}).get("obiettivo")
        prima = stato.setdefault("obiettivo", {}).get(sport)
        if ob and prima and ob != prima:
            if ob > prima:
                msg.append((f"{nome}: tappa superata!", f"Obiettivo {prima} raggiunto. Prossimo obiettivo: {ob} punti.", "tada"))
            else:
                msg.append((f"{nome}: scalata ripartita", f"L'obiettivo è tornato a {ob} punti.", "warning"))
        if ob:
            stato["obiettivo"][sport] = ob
        club = sp.get("club") or {}
        liv, liv_prima = club.get("tappa"), stato.setdefault("club", {}).get(sport)
        if liv and liv_prima and liv > liv_prima:
            msg.append((f"{nome}: il club sale!", f"{club.get('nome', 'Il tuo club')} è alla tappa {liv}.", "trophy"))
        if liv:
            stato["club"][sport] = liv
    return msg


def main():
    prova = "--prova" in sys.argv
    cfg = leggi(os.path.join(ROOT, "pipeline", "notifiche.json"), {})
    canale = os.environ.get("NTFY_TOPIC") or cfg.get("canale")
    if not canale:
        print("Nessun canale ntfy: niente notifiche.")
        return
    if "--messaggio" in sys.argv:
        manda(canale, "Sorare Coach", sys.argv[sys.argv.index("--messaggio") + 1], prova)
        return
    dati = leggi(DATI, {})
    if not dati.get("sport"):
        print("Nessun dato.")
        return
    stato = leggi(STATO, {})
    for titolo, testo, tag in eventi(dati, stato):
        manda(canale, titolo, testo, prova, tag)
    ora = datetime.now(ROMA)
    oggi = ora.date().isoformat()
    if stato.get("riepilogo") != oggi and ora.hour >= cfg.get("riepilogo_dalle", 8):
        manda(canale, f"Sorare Coach · {ora.strftime('%d/%m')}", testo_riepilogo(riepilogo()), prova)
        stato["riepilogo"] = oggi
    if not prova:
        os.makedirs(os.path.dirname(STATO), exist_ok=True)
        with open(STATO, "w", encoding="utf-8") as f:
            json.dump(stato, f, ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
