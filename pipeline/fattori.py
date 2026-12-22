"""Fattori della partita: quanto cambia il punteggio atteso di un giocatore per CHI affronta e COME ci arriva.

Si calcolano dall'archivio delle partite (pipeline/storico.py: stagione in corso e precedente; le partite
vecchie pesano meno, metà ogni MEZZA_VITA giorni). Per ogni prestazione passata si guarda il rapporto
tra i punti fatti e la media del giocatore nelle 10 partite prima (r = 1,10 vuol dire +10%), poi:

- avversario: quanto concede la squadra avversaria ai giocatori di quel ruolo
- casa/trasferta: in generale e per il singolo giocatore
- precedenti: come è andato il giocatore contro quella squadra
- riposo: giorni dalla partita precedente della squadra (NBA: back-to-back; calcio: turni ravvicinati),
  sia sui punti sia sulla probabilità di giocare
- compagni assenti: quando mancano titolari, chi gioca prende più spazio

Ogni fattore è "ristretto" verso 1 quando i dati sono pochi (media con K partite fittizie a 1,00).
Prima di usarli si fa una prova sulle partite più recenti, con fattori calcolati solo sulle precedenti:
un fattore resta acceso solo se migliora davvero l'errore delle previsioni (vedi `prova`).
"""
import math
from collections import defaultdict
from datetime import date

MEZZA_VITA = 150            # giorni: peso dimezzato
MIN_BASE = {"NBA": 8.0, "FOOTBALL": 25.0}
K = {"avv": 150, "casa": 75, "h2h": 30, "riposo": 50, "compagni": 50}
STELLA = {"NBA": 22.0, "FOOTBALL": 45.0}
LIMITI = (0.75, 1.30)       # nessun fattore singolo oltre questi valori


def gruppo(sport, pos):
    if sport == "NBA":
        return {"basketball_guard": "G", "basketball_forward": "F", "basketball_center": "C"}.get(pos, "F")
    return {"Goalkeeper": "POR", "Defender": "DIF", "Midfielder": "CEN", "Forward": "ATT"}.get(pos, pos or "CEN")


def classe_riposo(sport, giorni):
    if giorni is None:
        return "2+" if sport == "NBA" else "5+"
    if sport == "NBA":
        return "0" if giorni <= 1 else "1" if giorni == 2 else "2+"
    return "≤3" if giorni <= 3 else "4" if giorni == 4 else "5+"


def _d(s):
    return date.fromisoformat(s[:10])


class Storico:
    """Indici costruiti dall'archivio: prestazioni con il loro rapporto r e i dati della partita."""

    def __init__(self, sport, partite):
        self.sport = sport
        self.date_squadra = defaultdict(set)
        per_gioc = defaultdict(list)
        partite = sorted(partite.values(), key=lambda p: p[0])
        for dt, casa, osp, _, _, righe in partite:
            self.date_squadra[casa].add(dt)
            self.date_squadra[osp].add(dt)
        self.date_squadra = {k: sorted(v) for k, v in self.date_squadra.items()}
        self.prest = []  # una riga per prestazione utilizzabile
        self.gioca = []  # (data, riposo, ha giocato) per i titolari più forti
        storia = defaultdict(list)          # giocatore -> punteggi giocati, in ordine
        presenze = defaultdict(list)        # (squadra, giocatore) -> 1/0 nelle partite della squadra
        for dt, casa, osp, _, _, righe in partite:
            lati = {casa: [], osp: []}
            for slug, club, pos, punti in righe:
                if club in lati:
                    lati[club].append((slug, pos, punti or 0))
            for squadra, avv in ((casa, osp), (osp, casa)):
                gioc = lati[squadra]
                # compagni "titolari" (giocano spesso e con una media) assenti oggi
                titolari = {}
                for slug, pos, punti in gioc:
                    pr = presenze[(squadra, slug)][-5:]
                    st = storia[slug][-10:]
                    if len(pr) >= 3 and sum(pr) / len(pr) >= 0.6 and len(st) >= 3:
                        titolari[slug] = sum(st) / len(st)
                tot = sum(titolari.values()) or 1.0
                manca = sum(b for s, b in titolari.items()
                            if next((p for x, _, p in gioc if x == s), 0) <= 0) / tot
                riposo = classe_riposo(self.sport, self.giorni_riposo(squadra, dt))
                for slug, base in titolari.items():
                    if base >= STELLA[self.sport]:  # i più forti: giocano davvero quando la squadra è stanca?
                        self.gioca.append((dt, riposo, next((p for x, _, p in gioc if x == slug), 0) > 0))
                for slug, pos, punti in gioc:
                    st = storia[slug][-10:]
                    if punti > 0 and len(st) >= 3:
                        base = stima_base(st, storia[slug][-LUNGO:])
                        if base >= MIN_BASE[self.sport]:
                            self.prest.append({
                                "d": dt, "g": slug, "sq": squadra, "avv": avv, "casa": squadra == casa,
                                "ruolo": gruppo(self.sport, pos), "base": base, "punti": punti,
                                "r": punti / base, "riposo": riposo, "manca": manca,
                                "lungo": sum(storia[slug][-40:]) / len(storia[slug][-40:]),
                                "pes": _pesata(st),
                            })
                    presenze[(squadra, slug)].append(1 if punti > 0 else 0)
                    if punti > 0:
                        storia[slug].append(punti)
        self.storia = storia
        self.presenze = presenze

    def titolari(self):
        """Per ogni squadra, i giocatori che hanno giocato almeno 3 delle ultime 5 partite: {squadra: {giocatore: media}}."""
        out = defaultdict(dict)
        for (squadra, slug), pr in self.presenze.items():
            ultime = pr[-5:]
            st = self.storia[slug][-10:]
            if len(ultime) >= 3 and sum(ultime) / len(ultime) >= 0.6 and len(st) >= 3:
                out[squadra][slug] = sum(st) / len(st)
        return out

    def giorni_riposo(self, squadra, dt, extra=()):
        prima = [x for x in list(self.date_squadra.get(squadra, [])) + list(extra) if x < dt]
        if not prima:
            return None
        return (_d(dt) - _d(max(prima))).days


LUNGO = 40       # partite per la media "lunga"
PESO_FORMA = 0.3  # quota della forma recente (media pesata delle ultime 10) contro la media lunga


def stima_base(ultime10, lunghe):
    """Punti attesi prima dei fattori: un po' di forma recente, molto della media lunga.
    (Nella prova sulle partite passate sbaglia meno della sola forma recente.)"""
    return PESO_FORMA * _pesata(ultime10) + (1 - PESO_FORMA) * sum(lunghe) / len(lunghe)


def _pesata(punti, decad=0.85):
    """Media pesata come in modello.stima: la partita più recente pesa di più."""
    w = [decad ** i for i in range(len(punti))]
    return sum(a * b for a, b in zip(w, reversed(punti))) / sum(w)


def _peso(dt, oggi):
    return 0.5 ** (max(0, (oggi - _d(dt)).days) / MEZZA_VITA)


def _media(righe, oggi, k, chiave=None):
    """Rapporto pesato punti fatti / punti attesi del gruppo, ristretto verso 1 con k partite fittizie.
    (Somma dei punti / somma delle medie: più stabile della media dei rapporti.)"""
    if not righe:
        return 1.0, 0.0
    sw = sum(_peso(x["d"], oggi) for x in righe)
    num = sum(_peso(x["d"], oggi) * x["punti"] for x in righe)
    den = sum(_peso(x["d"], oggi) * x["base"] * x.get("R", 1.0) for x in righe)
    m = num / den if den else 1.0
    return (sw * m + k) / (sw + k), sw


def stima(prest, oggi, gioca=()):
    """Calcola tutte le tabelle dei fattori dalle prestazioni date."""
    T = {"avv": {}, "casa_gen": {}, "casa": {}, "h2h": {}, "riposo": {}, "compagni": {}, "p_riposo": {}}
    # i rapporti si misurano rispetto alla loro media generale (chi è in forma tende a calare, e viceversa)
    R = _media(prest, oggi, 0)[0] or 1.0
    prest = [dict(x, R=R) for x in prest]
    per = defaultdict(list)
    for x in prest:
        per[("avv", x["avv"], x["ruolo"])].append(x)
        per[("casa_gen", x["casa"])].append(x)
        per[("casa", x["g"], x["casa"])].append(x)
        per[("h2h", x["g"], x["avv"])].append(x)
        per[("riposo", x["riposo"])].append(x)
    # casa/trasferta generale e riposo: rispetto alla media di tutti
    for (tipo, *chiave), righe in per.items():
        if tipo == "casa_gen":
            T["casa_gen"][chiave[0]] = _media(righe, oggi, 0)[0]
        elif tipo == "riposo":
            T["riposo"][chiave[0]] = _media(righe, oggi, K["riposo"])[0]
    for (tipo, *chiave), righe in per.items():
        if tipo == "avv":
            T["avv"][tuple(chiave)] = _media(righe, oggi, K["avv"])[0]
        elif tipo == "casa":
            g, casa = chiave
            gen = T["casa_gen"].get(casa, 1.0)
            T["casa"][(g, casa)] = gen * _media([dict(x, R=x["R"] * gen) for x in righe], oggi, K["casa"])[0]
        elif tipo == "h2h":
            T["h2h"][tuple(chiave)] = _media(righe, oggi, K["h2h"])[0]
    # probabilità di giocare dei titolari più forti secondo il riposo (es. NBA: riposo nei back-to-back)
    sw = sum(_peso(d, oggi) for d, _, _ in gioca) if gioca else 0
    if sw:
        tot = sum(_peso(d, oggi) * g for d, _, g in gioca) / sw
        for cl in {c for _, c, _ in gioca}:
            righe = [(d, g) for d, c, g in gioca if c == cl]
            w = sum(_peso(d, oggi) for d, _ in righe)
            pc = sum(_peso(d, oggi) * g for d, g in righe) / w
            T["p_riposo"][cl] = min(1.0, (w * pc / tot + K["riposo"]) / (w + K["riposo"]))
    # compagni assenti: quanto rende chi gioca quando mancano titolari (quota dei loro punti), rispetto a
    # quando non manca nessuno. Si applica solo come aumento, con le assenze che conosciamo.
    fasce = defaultdict(list)
    for x in prest:
        fasce[fascia_compagni(x["manca"])].append(x)
    zero = _media(fasce.get(0, []), oggi, 0)[0] or 1.0
    for f, righe in fasce.items():
        if f:
            T["compagni"][f] = max(1.0, _media([dict(x, R=x["R"] * zero) for x in righe], oggi, K["compagni"])[0])
    return T


def fascia_compagni(manca):
    return 0 if manca < 0.05 else 1 if manca < 0.15 else 2 if manca < 0.3 else 3


def limita(f):
    return min(LIMITI[1], max(LIMITI[0], f))


def fattori(T, attivi, g, avv, ruolo, casa, riposo, manca):
    """Moltiplicatori per un giocatore in una partita: {nome: valore} (solo quelli accesi)."""
    out = {}
    if "avv" in attivi:
        out["avv"] = T["avv"].get((avv, ruolo), 1.0)
    if "casa" in attivi:
        out["casa"] = T["casa"].get((g, casa), T["casa_gen"].get(casa, 1.0))
    if "h2h" in attivi:
        out["h2h"] = T["h2h"].get((g, avv), 1.0)
    if "riposo" in attivi:
        out["riposo"] = T["riposo"].get(riposo, 1.0)
    if "compagni" in attivi and manca > 0:
        out["compagni"] = T["compagni"].get(fascia_compagni(manca), 1.0)
    return {k: limita(v) for k, v in out.items()}


def prova(st, giorni_prova=28, oggi=None):
    """Prova onesta: fattori stimati sulle partite prima degli ultimi `giorni_prova` giorni e usati per
    prevedere le partite successive. Confronta l'errore quadratico medio con e senza ciascun fattore e
    restituisce i fattori che lo migliorano, con i numeri della prova."""
    tutte = sorted(x["d"] for x in st.prest)
    if not tutte:
        return set(), {}
    fine = _d(tutte[-1])
    taglio = date.fromordinal(fine.toordinal() - giorni_prova).isoformat()
    train = [x for x in st.prest if x["d"] < taglio]
    test = [x for x in st.prest if x["d"] >= taglio]
    if len(train) < 500 or len(test) < 200:
        return {"compagni"}, {"partite_prova": len(test), "nota": "dati ancora pochi"}
    T = stima(train, _d(taglio), [g for g in st.gioca if g[0] < taglio])

    def errore(attivi):
        e = 0.0
        for x in test:
            f = fattori(T, attivi, x["g"], x["avv"], x["ruolo"], x["casa"], x["riposo"], x["manca"])
            prev = x["base"] * math.prod(f.values())
            e += (x["punti"] - prev) ** 2
        return math.sqrt(e / len(test))

    tutti = ["avv", "casa", "h2h", "riposo"]
    base = errore(set())
    attivi = set(tutti)
    # (i compagni assenti restano sempre accesi: l'effetto si misura bene, ma nella prova le assenze
    # sarebbero note "col senno di poi" e falserebbero il confronto)
    # si toglie un fattore alla volta finché toglierlo migliora (o non peggiora) l'errore
    cambiato = True
    while cambiato and attivi:
        cambiato = False
        ora = errore(attivi)
        for f in sorted(attivi):
            if errore(attivi - {f}) <= ora - 1e-9:
                attivi.discard(f)
                cambiato = True
                break
    finale = errore(attivi)
    singoli = {f: round(100 * (1 - errore({f}) / base), 2) for f in tutti}
    attivi.add("compagni")
    return attivi, {"prestazioni_prova": len(test), "errore_senza": round(base, 2), "errore_con": round(finale, 2),
                    "miglioramento_pct": round(100 * (1 - finale / base), 2), "singoli_pct": singoli,
                    "dal_prova": taglio,
                    "compagni": {str(k): round(100 * (v - 1)) for k, v in sorted(T["compagni"].items())},
                    "p_riposo": {k: round(100 * (v - 1)) for k, v in sorted(T["p_riposo"].items())}}
