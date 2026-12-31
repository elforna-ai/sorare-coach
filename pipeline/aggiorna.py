"""Scarica da Sorare carte, tabellone Arcade, partite e forma dei giocatori; scrive app/data.json.

Uso:  python pipeline/aggiorna.py            (completo: rilegge forma e infortuni di tutti i giocatori)
      python pipeline/aggiorna.py --rapido   (solo carte nuove, giocatori nuovi e partite: ~3 minuti)
Configurazione: pipeline/config.json  ({"utente": "...", "sport": ["FOOTBALL", "NBA"], "giornate": 3})
Cache: cache/carte_<SPORT>.json (edizione e giocatore di ogni carta: non cambiano, si scaricano una volta).
"""
import json
import os
import re
import sys
import time
from collections import defaultdict
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fattori  # noqa: E402
import modello  # noqa: E402
import sorare  # noqa: E402
import storico  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, "cache")

# Formato della formazione. Calcio: quello classico di Sorare (POR, DIF, CEN, ATT + uno di movimento);
# l'API non lo espone per Arcade, quindi è segnato come "non verificato" nell'app.
FORMATI = {
    "FOOTBALL": {"slot": [["Goalkeeper"], ["Defender"], ["Midfielder"], ["Forward"],
                          ["Defender", "Midfielder", "Forward"]],
                 "nomi": ["POR", "DIF", "CEN", "ATT", "EXTRA"], "verificato": True},
    "NBA": {"slot": [["*"]] * 5, "nomi": ["", "", "", "", ""], "verificato": True},
}

Q_SET = """query($sp: Sport!){ cardSet { currentSet(sport: $sp) { name slug endDate currentMatchday
  matchdays { date } availableCompetitions { name slug } } } }"""

Q_BOARD = """query($u: String!, $sp: Sport!){ user(slug: $u) { nickname setBoard(mode: CAREER, sport: $sp) {
  title steps { level target state ... on CareerStep {
    displayedTypedRules { key descriptions { title items { title } } }
    engineConfiguration { captain specialEditionCards } } } } } }"""

# Tappa in corso della scalata: giorni giocabili e tentativi (vite) rimasti; club (squad) dell'utente
Q_TAPPA = """query($u: String!, $sp: Sport!, $tz: String!){ user(slug: $u) {
  squad(sport: $sp) { name membersCount currentStepLevel }
  setLiveTasksTrackStep(sport: $sp) { ... on ThresholdPickerTask { aasmState completedAt target maxLineupsCount remainingLineupsCount
    pickableDays(first: 30, timeZone: $tz) { nodes { date } } } } } }"""

Q_SLUG = """query($u: String!, $sp: Sport!, $c: String){ user(slug: $u) {
  cards(first: 50, after: $c, sport: $sp) { nodes { slug } pageInfo { endCursor hasNextPage } } } }"""

Q_CARTE = """query($s: [String!]!){ anyCards(slugs: $s){ slug cardEditionName anyPlayer { slug } cardSet { slug } } }"""

Q_GIOC = """query($s: [String!]!){ players(slugs: $s){ slug displayName anyPositions activeClub { slug name }
  stars: gameplayTierStars(gameMode: SET) l10: averageScore(type: LAST_TEN_PLAYED_SO5_AVERAGE_SCORE)
  l15: averageScore(type: LAST_FIFTEEN_SO5_AVERAGE_SCORE) s: rawPlayerGameScores(last: 15)
  activeInjuries { kind status expectedEndDate } activeSuspensions { id } } }"""

Q_STELLE = """query($s: [String!]!){ players(slugs: $s){ slug stars: gameplayTierStars(gameMode: SET) } }"""

Q_CASA = """query($sp: Sport!, $d: ISO8601Date!){ cardSet { currentSet(sport: $sp) {
  competitionGames(matchday: $d) { games { id date homeTeam { slug } } } } } }"""
Q_FUORI = """query($sp: Sport!, $d: ISO8601Date!){ cardSet { currentSet(sport: $sp) {
  competitionGames(matchday: $d) { competition { name } games { id awayTeam { slug } } } } } }"""


def log(*a):
    print(*a, flush=True)


def leggi_json(percorso, predef):
    try:
        with open(percorso, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return predef


def scrivi_json(percorso, dati, **kw):
    os.makedirs(os.path.dirname(percorso), exist_ok=True)
    tmp = percorso + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(dati, f, ensure_ascii=False, **kw)
    os.replace(tmp, percorso)


def regole_tappa(passo):
    """Capitano, tetto di stelle e competizioni ammesse, lette dalle regole della tappa."""
    eng = passo.get("engineConfiguration") or {}
    regole = {"capitano": eng.get("captain"), "tettoStelle": None, "competizioni": [], "testi": []}
    for r in passo.get("displayedTypedRules") or []:
        for d in r.get("descriptions") or []:
            voci = [i["title"] for i in d.get("items") or []]
            regole["testi"].append({"titolo": d["title"], "voci": voci})
            if r["key"] == "AverageScores":
                m = re.search(r"(\d+)\s*stars?", d["title"], re.I)
                if m:
                    regole["tettoStelle"] = int(m.group(1))
            if r["key"] == "Competitions":
                regole["competizioni"] = voci
    bonus = {}
    for e in (eng.get("specialEditionCards") or {}).get("editions", []):
        for nome in e.get("edition_names", []):
            bonus[nome] = e["bonus"]
    return regole, bonus


def scarica_carte(utente, sport):
    slugs, cur = [], None
    while True:
        d = sorare.query(Q_SLUG, {"u": utente, "sp": sport, "c": cur})["user"]["cards"]
        slugs += [n["slug"] for n in d["nodes"]]
        if not d["pageInfo"]["hasNextPage"]:
            break
        cur = d["pageInfo"]["endCursor"]
    percorso = os.path.join(CACHE, f"carte_{sport}.json")
    cache = leggi_json(percorso, {})
    nuove = [s for s in slugs if s not in cache]
    log(f"  {len(slugs)} carte, {len(nuove)} nuove da scaricare")
    for gruppo in sorare.a_gruppi(nuove, 50):
        for c in sorare.query(Q_CARTE, {"s": gruppo})["anyCards"]:
            cache[c["slug"]] = {"ed": c["cardEditionName"], "g": (c["anyPlayer"] or {}).get("slug"),
                                "set": (c["cardSet"] or {}).get("slug")}
    scrivi_json(percorso, cache)
    return [dict(slug=s, **cache[s]) for s in slugs if s in cache]


def scarica_giocatori(slug_giocatori, sport, rapido=False):
    """Forma, stelle, club e infortuni dei giocatori. Restano in cache/giocatori_<SPORT>.json:
    l'aggiornamento rapido scarica solo i giocatori nuovi (carte appena trovate nei pacchetti)."""
    percorso = os.path.join(CACHE, f"giocatori_{sport}.json")
    cache = leggi_json(percorso, {})
    da_scaricare = sorted(s for s in slug_giocatori if not rapido or s not in cache)
    log(f"  giocatori: {len(slug_giocatori)}, da scaricare {len(da_scaricare)}")
    adesso = datetime.now(timezone.utc).isoformat(timespec="seconds")
    try:
        for gruppo in sorare.a_gruppi(da_scaricare, 28):
            for g in sorare.query(Q_GIOC, {"s": gruppo})["players"]:
                cache[g["slug"]] = {"d": g, "t": adesso}
        # Le stelle cambiano dopo ogni partita (dipendono dall'L10): nell'aggiornamento rapido si
        # riscaricano comunque per tutti i giocatori, 100 per richiesta (query leggera).
        if rapido:
            vecchi = sorted(s for s in slug_giocatori if s in cache and s not in da_scaricare)
            cambiate = 0
            for gruppo in sorare.a_gruppi(vecchi, 100):
                for g in sorare.query(Q_STELLE, {"s": gruppo})["players"]:
                    if g["slug"] in cache and cache[g["slug"]]["d"].get("stars") != g["stars"]:
                        cache[g["slug"]]["d"]["stars"] = g["stars"]
                        cambiate += 1
            log(f"  stelle aggiornate: {len(vecchi)} giocatori, {cambiate} cambiate")
    finally:
        scrivi_json(percorso, cache)  # anche se si interrompe, i giocatori già scaricati restano
    return {s: cache[s]["d"] for s in slug_giocatori if s in cache}


def scarica_giornata(sport, data):
    casa = sorare.query(Q_CASA, {"sp": sport, "d": data})["cardSet"]["currentSet"]["competitionGames"]
    fuori = sorare.query(Q_FUORI, {"sp": sport, "d": data})["cardSet"]["currentSet"]["competitionGames"]
    trasf = {}
    for cg in fuori:
        for g in cg["games"]:
            trasf[g["id"]] = (g["awayTeam"]["slug"], cg["competition"]["name"])
    squadre = {}
    for cg in casa:
        for g in cg["games"]:
            if g["id"] not in trasf:
                continue
            ospite, comp = trasf[g["id"]]
            h = g["homeTeam"]["slug"]
            squadre[h] = {"ora": g["date"], "avv": ospite, "casa": True, "comp": comp}
            squadre[ospite] = {"ora": g["date"], "avv": h, "casa": False, "comp": comp}
    return squadre


Q_DECISIVI = """query($s: [String!]!){ players(slugs: $s){ slug playerGameScores(last: 15){
  ... on PlayerGameScore { score positiveDecisiveStats { statValue } } } } }"""
PRIOR_DECISIVI = {"Forward": 0.45, "Midfielder": 0.22, "Defender": 0.08, "Goalkeeper": 0.03}


def azioni_decisive(giocatori, slug_oggi, n_max=48):
    """Calcio, Picker giocatore decisivo: azioni decisive positive (gol, assist, rigore procurato,
    salvataggio sulla linea, ultimo uomo, rigore parato) per partita giocata nelle ultime 15.
    Costa ~1/4 di richiesta a giocatore: solo i più forti tra attaccanti e centrocampisti in campo
    nella giornata del club, con cache di 20 ore in cache/decisivi.json."""
    percorso = os.path.join(CACHE, "decisivi.json")
    cache = leggi_json(percorso, {})
    adesso = datetime.now(timezone.utc)
    scelti = sorted((s for s in slug_oggi if s in giocatori and
                     set(giocatori[s].get("anyPositions") or []) & {"Forward", "Midfielder"}),
                    key=lambda s: -(giocatori[s].get("l15") or 0))[:n_max]
    da_fare = [s for s in scelti if s not in cache or
               adesso - datetime.fromisoformat(cache[s]["t"]) > timedelta(hours=20)]
    log(f"  azioni decisive: {len(scelti)} giocatori, da scaricare {len(da_fare)}")
    try:
        for gruppo in sorare.a_gruppi(da_fare, 4):
            for g in sorare.query(Q_DECISIVI, {"s": gruppo})["players"]:
                giocate = [x for x in g["playerGameScores"] if x and (x.get("score") or 0) > 0]
                azioni = sum(sum(st["statValue"] for st in x["positiveDecisiveStats"]) for x in giocate)
                cache[g["slug"]] = {"t": adesso.isoformat(timespec="seconds"), "azioni": azioni, "giocate": len(giocate)}
    finally:
        scrivi_json(percorso, cache)
    out = {}
    for s in scelti:
        if s in cache:
            pos = (giocatori[s].get("anyPositions") or ["Midfielder"])[0]
            c = cache[s]
            # media per partita giocata, avvicinata a quella tipica del ruolo quando le partite sono poche
            out[s] = [round((c["azioni"] + 3 * PRIOR_DECISIVI.get(pos, 0.2)) / (c["giocate"] + 3), 3),
                      c["azioni"], c["giocate"]]
    return out


def partite_giorni(sport, date):
    """Partite dei giorni richiesti. Restano in cache/partite_<SPORT>.json: i giorni oltre domani
    si riscaricano solo se il dato ha più di 12 ore (i calendari cambiano di rado)."""
    percorso = os.path.join(CACHE, f"partite_{sport}.json")
    cache = leggi_json(percorso, {})
    adesso = datetime.now(timezone.utc)
    domani = (adesso + timedelta(days=1)).date().isoformat()
    out = {}
    try:
        for d in date:
            c = cache.get(d)
            vecchio = not c or d <= domani or adesso - datetime.fromisoformat(c["t"]) > timedelta(hours=12)
            if vecchio:
                c = {"t": adesso.isoformat(timespec="seconds"), "squadre": scarica_giornata(sport, d)}
                cache[d] = c
            out[d] = c["squadre"]
    finally:
        oggi = adesso.date().isoformat()
        scrivi_json(percorso, {d: v for d, v in cache.items() if d >= oggi})
    return out


NOMI_FATTORI = {"avv": "avversario", "casa": "casa", "trasf": "trasferta", "h2h": "precedenti",
                "riposo": "riposo", "compagni": "compagni assenti"}


def fattori_partita(sport, cs, giornate, partite, giocatori, out_g):
    """Aggiunge a ogni giornata i fattori della partita per ogni giocatore (pipeline/fattori.py):
    giornata["fx"][giocatore] = [moltiplicatore punti, moltiplicatore prob. di giocare, [[motivo, %], ...]].
    Restituisce il resoconto della prova sulle partite passate (per la schermata Info)."""
    comp = set(cs["competizioni"]) if sport == "FOOTBALL" else None
    arch = storico.aggiorna(sport, CACHE, leggi_json, scrivi_json, log, budget=60, competizioni=comp)
    st = fattori.Storico(sport, arch["partite"])
    attivi, rapporto = fattori.prova(st)
    oggi = datetime.now(timezone.utc).date()
    T = fattori.stima(st.prest, oggi, st.gioca)
    rapporto.update({"attivi": sorted(attivi), "partite": len(arch["partite"]),
                     "dal": min((p[0] for p in arch["partite"].values()), default=None)})
    log(f"  fattori partita: {rapporto}")
    # punti attesi: un po' di forma recente e molto della media lunga (dall'archivio), che nella prova
    # sulle partite passate sbaglia meno della sola forma recente
    for slug, g in out_g.items():
        lunghe = st.storia.get(slug, [])[-fattori.LUNGO:]
        if len(lunghe) >= 10 and g["mu"]:
            g["forma"] = g["mu"]
            g["mu"] = round(fattori.PESO_FORMA * g["mu"] + (1 - fattori.PESO_FORMA) * sum(lunghe) / len(lunghe), 1)
    titolari = st.titolari()
    date_future = defaultdict(list)
    for d, squadre in partite.items():
        for sq in squadre:
            date_future[sq].append(d)
    for gd in giornate:
        fx = {}
        squadre = gd["squadre"]
        # compagni titolari (dall'archivio: giocano spesso) che oggi sono fuori per infortunio o squalifica,
        # tra i giocatori di cui conosciamo lo stato (quelli delle tue carte); peso = loro quota di punti
        fuori = defaultdict(float)
        for slug, (f, _) in gd["disp"].items():
            g = out_g.get(slug)
            if g and f == 0 and slug in titolari.get(g["club"], {}):
                fuori[g["club"]] += titolari[g["club"]][slug]
        for slug, g in out_g.items():
            part = squadre.get(g["club"])
            if not part:
                continue
            pos = (giocatori[slug].get("anyPositions") or [None])[0]
            if sport == "NBA":
                pos = {"PG": "basketball_guard", "SG": "basketball_guard", "G": "basketball_guard",
                       "SF": "basketball_forward", "PF": "basketball_forward", "F": "basketball_forward",
                       "C": "basketball_center"}.get(pos, pos)
            giorni = st.giorni_riposo(g["club"], gd["data"], date_future[g["club"]])
            riposo = fattori.classe_riposo(sport, giorni)
            manca = 0.0
            if g["club"] in fuori and slug not in gd["disp"]:
                manca = fuori[g["club"]] / sum(titolari[g["club"]].values())
            f = fattori.fattori(T, attivi, slug, part["avv"], fattori.gruppo(sport, pos), part["casa"], riposo, manca)
            m = 1.0
            for v in f.values():
                m *= v
            pm = 1.0
            if (g["mu"] or 0) >= fattori.STELLA[sport]:
                pm = T["p_riposo"].get(riposo, 1.0)
            motivi = []
            for k, v in sorted(f.items(), key=lambda kv: -abs(kv[1] - 1)):
                if abs(v - 1) >= 0.01:
                    nome = ("casa" if part["casa"] else "trasf") if k == "casa" else k
                    motivi.append([nome, round(100 * (v - 1))])
            if pm < 0.99:
                motivi.append(["gioca", round(100 * (pm - 1))])
            if abs(m - 1) >= 0.005 or pm < 0.99:
                fx[slug] = [round(m, 3), round(pm, 3), motivi[:4]]
        gd["fx"] = fx
    return rapporto


def aggiorna_sport(utente, sport, n_giornate, rapido=False):
    log(f"== {sport}")
    cs = sorare.query(Q_SET, {"sp": sport})["cardSet"]["currentSet"]
    u = sorare.query(Q_BOARD, {"u": utente, "sp": sport})["user"]
    if not u:
        raise sorare.ErroreAPI(f"utente {utente!r} non trovato")
    board = u["setBoard"] or {"title": "", "steps": []}
    passi = board["steps"]
    attuale = next((p for p in passi if p["state"] not in ("CLAIMED", "LOCKED")), None) \
        or next((p for p in passi if p["state"] == "LOCKED"), None) or (passi[-1] if passi else {})
    regole, bonus = regole_tappa(attuale)

    carte = scarica_carte(utente, sport)
    carte = [c for c in carte if c["g"] and c["set"] == cs["slug"]]  # solo carte del Set in corso
    giocatori = scarica_giocatori({c["g"] for c in carte}, sport, rapido)

    t = sorare.query(Q_TAPPA, {"u": utente, "sp": sport, "tz": "Europe/Rome"})["user"]
    tappa = t.get("setLiveTasksTrackStep") or {}
    squad = t.get("squad")
    # Tappa già superata (es. obiettivo raggiunto prima che giocassero tutti): Sorare passa subito alla tappa
    # dopo, ma l'API (e a volte il tabellone) danno ancora quella vecchia finché la formazione non è chiusa.
    # Si passa alla tappa che segue quella superata; i suoi tentativi non si leggono, quindi non si mostrano.
    if tappa and (tappa.get("aasmState") in ("CLAIMED", "COMPLETED") or tappa.get("completedAt")):
        i = next((k for k, p in enumerate(passi) if p["target"] == tappa.get("target")), None)
        if i is not None and i + 1 < len(passi):
            nuova = passi[i + 1]
            log(f"  tappa {tappa.get('target')} superata: ora obiettivo {nuova['target']}")
            tappa = dict(tappa, target=nuova["target"], remainingLineupsCount=None, maxLineupsCount=None)
    # Il tabellone segue la tappa in corso della scalata: quelle prima sono superate
    if tappa.get("target") is not None:
        k = next((k for k, p in enumerate(passi) if p["target"] == tappa["target"]), None)
        if k is not None:
            passi = [dict(p, state="CLAIMED") if j < k else p for j, p in enumerate(passi)]
            if passi[k].get("level") != attuale.get("level"):
                attuale = passi[k]
                regole, bonus = regole_tappa(attuale)
    oggi = cs["currentMatchday"]
    tutte = sorted(m["date"] for m in cs["matchdays"] if m["date"] >= oggi)
    # Club: la giornata in corso e la successiva (se oggi le partite sono già iniziate)
    giorni_club = tutte[:2]
    # Scalata: i giorni che Sorare permette per la tappa in corso (i primi 7)
    giorni_scalata = [n["date"] for n in (tappa.get("pickableDays") or {}).get("nodes", [])][:7]
    if not giorni_scalata:
        giorni_scalata = tutte[:n_giornate]
    date = sorted(set(giorni_club) | set(giorni_scalata))
    partite = partite_giorni(sport, date)
    giornate = []
    for d in date:
        squadre = partite[d]
        disp = {}
        for slug, g in giocatori.items():
            c = (g.get("activeClub") or {}).get("slug")
            if c in squadre:
                f, nota = modello.disponibilita(g.get("activeInjuries"), g.get("activeSuspensions"),
                                                squadre[c]["ora"])
                if f < 1:
                    disp[slug] = [f, nota]
        giornate.append({"data": d, "squadre": squadre, "disp": disp,
                         "club": d in giorni_club, "scalata": d in giorni_scalata})
        log(f"  giornata {d}: {len(squadre) // 2} partite")

    decisivi = {}
    if sport == "FOOTBALL":
        club_oggi = {c for d in giorni_club for c in partite[d]}
        in_campo = [s for s, g in giocatori.items() if (g.get("activeClub") or {}).get("slug") in club_oggi]
        decisivi = azioni_decisive(giocatori, in_campo)

    out_g = {}
    for slug, g in giocatori.items():
        p, mu, sd = modello.stima(g.get("s"), g.get("l10"), g.get("l15"))
        club = g.get("activeClub") or {}
        out_g[slug] = {"n": g["displayName"], "pos": g["anyPositions"], "club": club.get("slug"),
                       "clubN": club.get("name"), "stelle": g.get("stars"), "l10": g.get("l10"),
                       "l15": g.get("l15"), "ultimi": (g.get("s") or [])[:5], "p": p, "mu": mu, "sd": sd}
        if slug in decisivi:
            out_g[slug]["dec"] = decisivi[slug]  # [azioni per partita stimate, azioni, partite giocate]
    try:
        prova_fattori = fattori_partita(sport, {"competizioni": [c["slug"] for c in cs["availableCompetitions"]]},
                                        giornate, partite, giocatori, out_g)
    except Exception as e:  # i fattori sono un di più: se qualcosa va storto si continua senza
        log(f"  fattori partita non calcolati: {e!r}")
        prova_fattori = None
    return {
        "fattori": prova_fattori,
        "set": {"nome": cs["name"], "fine": cs["endDate"], "oggi": oggi,
                "competizioni": [c["name"] for c in cs["availableCompetitions"]]},
        "tabellone": {"titolo": board["title"],
                      "tappe": [{"livello": p["level"], "obiettivo": p["target"], "stato": p["state"]} for p in passi],
                      "attuale": attuale.get("level")},
        "regole": regole,
        "scalata": {"obiettivo": tappa.get("target"), "tentativi": tappa.get("remainingLineupsCount"),
                    "tentativiMax": tappa.get("maxLineupsCount")},
        "club": squad and {"nome": squad["name"], "membri": squad["membersCount"], "tappa": squad["currentStepLevel"]},
        "formato": FORMATI[sport],
        "bonus": bonus,
        "giornate": giornate,
        "carte": [[c["slug"], c["g"], c["ed"]] for c in carte],
        "giocatori": out_g,
    }


def main():
    t0 = time.time()
    rapido = "--rapido" in sys.argv or os.environ.get("RAPIDO", "").lower() == "true"
    log("Aggiornamento " + ("rapido (solo carte e giocatori nuovi)" if rapido else "completo"))
    cfg = leggi_json(os.path.join(ROOT, "pipeline", "config.json"), {})
    utente = os.environ.get("SORARE_UTENTE") or cfg["utente"]
    percorso = os.path.join(ROOT, "app", "data.json")
    vecchio = leggi_json(percorso, {}).get("sport", {})
    dati = {"aggiornato": datetime.now(timezone.utc).isoformat(timespec="seconds"), "utente": utente,
            "modo": "rapido" if rapido else "completo", "repo": cfg.get("repo"), "sport": {}, "errori": {}}
    if rapido:  # data dell'ultimo aggiornamento completo (forma e infortuni)
        dati["completo"] = leggi_json(percorso, {}).get("completo")
    else:
        dati["completo"] = dati["aggiornato"]
    for sport in cfg.get("sport", ["FOOTBALL", "NBA"]):
        try:
            dati["sport"][sport] = aggiorna_sport(utente, sport, cfg.get("giornate", 3), rapido)
        except sorare.ErroreAPI as e:
            log(f"  ERRORE {sport}: {e}")
            dati["errori"][sport] = str(e)[:300]
            if sport in vecchio:  # tieni i dati dell'ultimo aggiornamento riuscito
                dati["sport"][sport] = vecchio[sport]
    scrivi_json(percorso, dati, separators=(",", ":"))
    log(f"Fatto in {time.time() - t0:.0f}s con {sorare.chiamate} richieste a Sorare")
    if not dati["sport"]:
        sys.exit(1)


if __name__ == "__main__":
    main()
