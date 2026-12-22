"""Archivio delle partite giocate (stagione in corso e precedente), con il punteggio Sorare di ogni giocatore.

Serve a stimare gli effetti della partita sul punteggio (avversario, casa/trasferta, precedenti, riposo).
Senza chiave l'API dà una partita per richiesta: l'archivio si riempie un po' a ogni aggiornamento
(budget di richieste), dalla più recente alla più vecchia, e resta in cache/storico_<SPORT>.json.

Formato: {"finestre": [date già elencate], "da_fare": [id], "partite": {id: [data, casa, ospite, gol_casa,
gol_ospite, [[giocatore, club, ruolo, punti], ...]]}}
"""
import gzip
import json
import os
from datetime import date, datetime, timedelta, timezone

import sorare

INIZIO = {"NBA": date(2025, 10, 21), "FOOTBALL": date(2025, 8, 15)}

VERSIONE = 2  # cambia quando cambia il modo di riempire l'archivio: quello vecchio si butta

Q_ELENCO = """query($sp: Sport!, $da: ISO8601DateTime!, $a: ISO8601DateTime!){
  competitionGames(sport: $sp, fromDate: $da, toDate: $a){ competition { slug } games { id statusTyped } } }"""
Q_PARTITA = """query($id: ID!){ anyGame(id: $id){ id date statusTyped homeTeam { slug } awayTeam { slug }
  ... on Game { homeGoals awayGoals }
  playerGameScores { score positionTyped anyPlayer { slug activeClub { slug } } } } }"""


def _leggi(percorso, leggi_json):
    d = leggi_json(percorso, {})
    if d.get("versione") != VERSIONE:
        d = {}
    if not d:  # prima volta: si parte dall'archivio di base salvato nel repository, se c'è
        base = os.path.join(os.path.dirname(__file__), "storico_base", os.path.basename(percorso) + ".gz")
        if os.path.exists(base):
            with gzip.open(base, "rt") as f:
                d = json.load(f)
    d["versione"] = VERSIONE
    d.setdefault("finestre", [])
    d.setdefault("da_fare", [])
    d.setdefault("partite", {})
    return d


def aggiorna(sport, cache_dir, leggi_json, scrivi_json, log, budget=60, competizioni=None):
    """Aggiunge all'archivio al massimo `budget` richieste (solo le `competizioni` indicate per slug, se date).
    Restituisce l'archivio."""
    percorso = os.path.join(cache_dir, f"storico_{sport}.json")
    st = _leggi(percorso, leggi_json)
    fatte = set(st["finestre"])
    oggi = datetime.now(timezone.utc).date()
    usate = 0
    try:
        # 1) elenco delle partite, finestre di 2 giorni dalla più recente; gli ultimi 4 giorni si riguardano sempre
        g = oggi - timedelta(days=2)
        while g >= INIZIO[sport] and usate < budget // 3:
            chiave = g.isoformat()
            if chiave not in fatte or (oggi - g).days <= 4:
                da = f"{chiave}T07:00:00Z"
                a = f"{(g + timedelta(days=2)).isoformat()}T07:00:00Z"
                comp = sorare.query(Q_ELENCO, {"sp": sport, "da": da, "a": a})["competitionGames"]
                usate += 1
                for cg in comp:
                    if competizioni and cg["competition"]["slug"] not in competizioni:
                        continue
                    for x in cg["games"]:
                        if x["statusTyped"] == "played" and x["id"] not in st["partite"] and x["id"] not in st["da_fare"]:
                            st["da_fare"].append(x["id"])
                if chiave not in fatte:
                    st["finestre"].append(chiave)
                    fatte.add(chiave)
            g -= timedelta(days=2)
        # 2) le partite, prima le più recenti (sono in coda all'elenco nell'ordine in cui sono state trovate)
        while st["da_fare"] and usate < budget:
            gid = st["da_fare"].pop(0)
            p = sorare.query(Q_PARTITA, {"id": gid})["anyGame"]
            usate += 1
            if not p or p["statusTyped"] != "played" or not p.get("homeTeam") or not p.get("awayTeam"):
                continue
            righe = []
            for s in p["playerGameScores"] or []:
                gioc = s.get("anyPlayer") or {}
                righe.append([gioc.get("slug"), (gioc.get("activeClub") or {}).get("slug"),
                              s.get("positionTyped"), s.get("score")])
            if len(st["partite"]) % 50 == 0:
                scrivi_json(percorso, st)  # salvataggio intermedio
            st["partite"][gid] = [p["date"][:10], p["homeTeam"]["slug"], p["awayTeam"]["slug"],
                                  p.get("homeGoals"), p.get("awayGoals"), righe]
    except sorare.ErroreAPI as e:
        log(f"  archivio partite interrotto: {e}")
    finally:
        scrivi_json(percorso, st)
    log(f"  archivio partite: {len(st['partite'])} partite, {len(st['da_fare'])} da scaricare, {usate} richieste")
    return st
