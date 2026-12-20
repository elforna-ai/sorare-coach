"""Stima, per ogni giocatore, quanto è probabile che giochi e quanti punti Sorare fa se gioca.

Dati di partenza (dall'API di Sorare): i punteggi delle ultime 15 partite della squadra
(il più recente per primo; None = non ha giocato), le medie L10/L15, infortuni e squalifiche.

- p  = probabilità di giocare: quota pesata di partite giocate di recente, corretta per infortuni/squalifiche
- mu = punteggio atteso se gioca: media pesata dei punteggi recenti (i più recenti contano di più)
- sd = variabilità del punteggio (deviazione standard), con un minimo
"""
import math
from datetime import datetime

DECAD_P = 0.80     # peso delle partite più vecchie per la probabilità di giocare
DECAD_MU = 0.85    # peso delle partite più vecchie per il punteggio atteso
SD_MIN = 8.0
# Stati di infortunio "in dubbio": gioca forse (metà probabilità); gli altri = fuori.
IN_DUBBIO = {"GTD", "DAY_TO_DAY", "DTD", "QUESTIONABLE", "DOUBTFUL", "PROBABLE"}


def _data(s):
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00"))
    except (AttributeError, ValueError):
        return None


def stima(punteggi, l10=None, l15=None):
    """Ritorna (p, mu, sd) senza considerare infortuni."""
    punteggi = list(punteggi or [])[:10]
    if not punteggi:
        return 0.0, float(l10 or 0), SD_MIN
    pesi = [DECAD_P ** i for i in range(len(punteggi))]
    p = sum(w for w, s in zip(pesi, punteggi) if s is not None) / sum(pesi)
    giocate = [s for s in punteggi if s is not None]
    if not giocate:
        return 0.0, float(l10 or 0), SD_MIN
    w = [DECAD_MU ** i for i in range(len(giocate))]
    mu = sum(a * b for a, b in zip(w, giocate)) / sum(w)
    # Con poche partite ci si appoggia anche alla media L10 di Sorare.
    if len(giocate) < 4 and l10:
        k = len(giocate) / 4
        mu = k * mu + (1 - k) * float(l10)
    if len(giocate) >= 3:
        m = sum(giocate) / len(giocate)
        sd = math.sqrt(sum((s - m) ** 2 for s in giocate) / (len(giocate) - 1))
    else:
        sd = max(SD_MIN, 0.35 * mu)
    return round(p, 3), round(mu, 1), round(max(SD_MIN, sd), 1)


def disponibilita(infortuni, squalifiche, data_partita=None):
    """Fattore (0..1) da applicare a p e una nota leggibile."""
    if squalifiche:
        return 0.0, "squalificato"
    quando = _data(data_partita) if data_partita else None
    fattore, nota = 1.0, ""
    for inf in infortuni or []:
        fine = _data(inf.get("expectedEndDate"))
        if quando and fine and fine < quando:
            continue  # rientra prima della partita
        stato = (inf.get("status") or "").upper()
        tipo = inf.get("kind") or "infortunio"
        if stato in IN_DUBBIO:
            if fattore > 0.5:
                fattore, nota = 0.5, f"in dubbio ({tipo})"
        else:
            fattore, nota = 0.0, f"infortunato ({tipo})"
    return fattore, nota
